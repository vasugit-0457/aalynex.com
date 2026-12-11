-- Audit 02b: restore legitimate participant updates without weakening field guards.
SET LOCAL lock_timeout = '3s';
ALTER POLICY projects_open_market_creator_update ON public.projects TO authenticated
USING (
  creator_id = (SELECT auth.uid())
  OR (
    EXISTS (SELECT 1 FROM public.profiles pf WHERE pf.id = (SELECT auth.uid()) AND pf.role = 'freelancer')
    AND (
      freelancer_id = (SELECT auth.uid())
      OR (status = 'open' AND freelancer_id IS NULL AND open_market IS NOT TRUE
          AND ((SELECT auth.uid())::text = ANY(invited_freelancers)))
    )
  )
)
WITH CHECK (
  (creator_id = (SELECT auth.uid()) AND
    (open_market IS FALSE OR EXISTS (
      SELECT 1 FROM public.profiles pf WHERE pf.id = (SELECT auth.uid()) AND pf.role = 'creator'
    )))
  OR (freelancer_id = (SELECT auth.uid()) AND EXISTS (
      SELECT 1 FROM public.profiles pf WHERE pf.id = (SELECT auth.uid()) AND pf.role = 'freelancer'
    ))
);

-- Isolated regression: copy exact SELECT/UPDATE policies and enabled BEFORE UPDATE guards.
-- No production project data is written and no notification triggers run.
CREATE TEMP TABLE projects (LIKE public.projects INCLUDING DEFAULTS) ON COMMIT DROP;
ALTER TABLE pg_temp.projects ENABLE ROW LEVEL SECURITY;
GRANT SELECT, UPDATE ON pg_temp.projects TO authenticated;
DO $copy$
DECLARE policy_row record; trigger_row record;
BEGIN
  FOR policy_row IN SELECT policyname,permissive,cmd,qual,with_check
    FROM pg_policies WHERE schemaname='public' AND tablename='projects'
      AND cmd IN ('SELECT','UPDATE')
      AND ('authenticated'=ANY(roles) OR 'public'=ANY(roles))
  LOOP
    EXECUTE format('CREATE POLICY %I ON pg_temp.projects AS %s FOR %s TO authenticated%s%s',
      policy_row.policyname,policy_row.permissive,policy_row.cmd,
      CASE WHEN policy_row.qual IS NULL THEN '' ELSE ' USING ('||policy_row.qual||')' END,
      CASE WHEN policy_row.with_check IS NULL THEN '' ELSE ' WITH CHECK ('||policy_row.with_check||')' END);
  END LOOP;
  FOR trigger_row IN SELECT g.tgname, n.nspname AS fn_schema, fn.proname AS fn_name
    FROM pg_trigger g JOIN pg_proc fn ON fn.oid=g.tgfoid JOIN pg_namespace n ON n.oid=fn.pronamespace
    WHERE g.tgrelid='public.projects'::regclass AND NOT g.tgisinternal
      AND g.tgenabled IN ('O','A') AND (g.tgtype::int & 2)=2 AND (g.tgtype::int & 16)=16
  LOOP
    EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE ON pg_temp.projects FOR EACH ROW EXECUTE FUNCTION %I.%I()',
      trigger_row.tgname,trigger_row.fn_schema,trigger_row.fn_name);
  END LOOP;
END;
$copy$;

DO $test$
DECLARE
  c uuid; f uuid; outsider uuid := '00000000-0000-4000-8000-000000000092';
  old_claims text := current_setting('request.jwt.claims',true);
  old_sub text := current_setting('request.jwt.claim.sub',true);
  old_role text := current_setting('request.jwt.claim.role',true);
  test_id text := 'audit02b-'||gen_random_uuid()::text;
  t record; affected integer; outcome text;
BEGIN
  SELECT id INTO c FROM public.profiles p WHERE role='creator'
    AND NOT EXISTS(SELECT 1 FROM public.admin_users a WHERE a.auth_id=p.id) LIMIT 1;
  SELECT id INTO f FROM public.profiles p WHERE role='freelancer'
    AND NOT EXISTS(SELECT 1 FROM public.admin_users a WHERE a.auth_id=p.id) LIMIT 1;
  IF c IS NULL OR f IS NULL THEN RAISE EXCEPTION 'Audit 02b requires creator and freelancer profiles'; END IF;
  IF EXISTS(SELECT 1 FROM public.profiles WHERE id=outsider) THEN RAISE EXCEPTION 'Synthetic outsider collision'; END IF;
  FOR t IN SELECT * FROM (VALUES
    ('creator brief edit',c,'open',false,false,false,false,'title = ''updated''','allowed'),
    ('creator review',c,'completed',true,false,false,true,'rating = 5, review = ''ok''','allowed'),
    ('creator market publish',c,'open',false,true,false,false,'market_ready = true','allowed'),
    ('private invite accept',f,'open',false,false,true,false,format('freelancer_id = %L, status = ''ongoing''',f),'allowed'),
    ('negotiation',f,'ongoing',true,false,true,false,'budget = 1800, deadline = current_date + 7','allowed'),
    ('delivery',f,'ongoing',true,false,true,false,'edited_uploaded = true','allowed'),
    ('assigned market editor',f,'ongoing',true,true,false,false,'edited_uploaded = true','allowed'),
    ('uninvited acceptance',f,'open',false,false,false,false,format('freelancer_id = %L, status = ''ongoing''',f),'zero'),
    ('outsider update',outsider,'ongoing',true,false,true,false,'title = ''bad''','zero'),
    ('invited acceptance with fake budget',f,'open',false,false,true,false,format('freelancer_id = %L, status = ''ongoing'', budget = 9999',f),'denied'),
    ('editor fake rating',f,'ongoing',true,false,true,false,'rating = 5','denied'),
    ('editor edit title',f,'ongoing',true,false,true,false,'title = ''bad''','denied'),
    ('editor reassignment',f,'ongoing',true,false,true,false,format('freelancer_id = %L',outsider),'denied'),
    ('editor fake payment',f,'ongoing',true,false,true,false,'paid = true','denied'),
    ('paid budget locked',f,'completed',true,false,true,true,'budget = 9999','payment_lock'),
    ('direct Open Market claim not allowed',f,'open',false,true,false,false,format('freelancer_id = %L, status = ''ongoing''',f),'zero'),
    ('creator forged assignment',c,'open',false,false,true,false,format('freelancer_id = %L',f),'denied')
  ) AS cases(label,actor_id,state,assigned,market,invited,paid_state,assignment,expected)
  LOOP
    DELETE FROM pg_temp.projects;
    INSERT INTO pg_temp.projects(id,creator_id,freelancer_id,status,invited_freelancers,title,budget,open_market,market_ready,paid,edited_uploaded)
    VALUES(test_id,c,CASE WHEN t.assigned THEN f ELSE NULL END,t.state,
      CASE WHEN t.invited THEN ARRAY[f::text] ELSE ARRAY[]::text[] END,
      'original',1000,t.market,false,t.paid_state,t.paid_state);
    PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',t.actor_id,'role','authenticated')::text,true);
    PERFORM set_config('request.jwt.claim.sub',t.actor_id::text,true);
    PERFORM set_config('request.jwt.claim.role','authenticated',true);
    EXECUTE 'SET LOCAL ROLE authenticated';
    IF current_user <> 'authenticated' OR auth.uid() IS DISTINCT FROM t.actor_id THEN
      RAISE EXCEPTION 'Audit 02b identity setup failed';
    END IF;
    BEGIN
      EXECUTE 'UPDATE pg_temp.projects SET '||t.assignment||' WHERE id = $1' USING test_id;
      GET DIAGNOSTICS affected = ROW_COUNT;
      outcome := CASE WHEN affected=1 THEN 'allowed' WHEN affected=0 THEN 'zero' ELSE 'unexpected' END;
    EXCEPTION
      WHEN insufficient_privilege THEN
        IF SQLERRM <> 'Project update is not permitted for this participant' AND SQLERRM NOT LIKE '%row-level security policy%' THEN RAISE; END IF;
        outcome := 'denied';
      WHEN raise_exception THEN
        IF SQLERRM <> 'Historical paid project settlement is locked' THEN RAISE; END IF;
        outcome := 'payment_lock';
    END;
    EXECUTE 'RESET ROLE';
    IF outcome IS DISTINCT FROM t.expected THEN
      RAISE EXCEPTION 'Audit 02b test failed: %, expected %, got %',t.label,t.expected,outcome;
    END IF;
  END LOOP;
  PERFORM set_config('request.jwt.claims',coalesce(old_claims,''),true);
  PERFORM set_config('request.jwt.claim.sub',coalesce(old_sub,''),true);
  PERFORM set_config('request.jwt.claim.role',coalesce(old_role,''),true);
END;
$test$;
DROP TABLE pg_temp.projects;
