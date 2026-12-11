-- Audit 03: require creator ownership and a legitimate initial project state.
-- Preserve existing restrictive policy and all SELECT/UPDATE/DELETE rules.
SET LOCAL lock_timeout = '3s';
ALTER POLICY projects_open_market_creator_insert ON public.projects
TO authenticated
WITH CHECK (
  creator_id = (SELECT auth.uid())
  AND EXISTS (
    SELECT 1 FROM public.profiles pf
    WHERE pf.id = (SELECT auth.uid()) AND pf.role = 'creator'
  )
  AND status = 'open'
  AND freelancer_id IS NULL
  AND paid IS NOT TRUE
  AND edited_uploaded IS NOT TRUE
  AND coalesce(rating, 0) = 0
  AND coalesce(review, '') = ''
);

-- Test the exact installed INSERT policies on a temporary copy, under authenticated role.
-- No inserts into real projects, no messages/notifications, no actual profile identifiers returned.
CREATE TEMP TABLE ax_audit03_project_check (LIKE public.projects INCLUDING DEFAULTS) ON COMMIT DROP;
ALTER TABLE pg_temp.ax_audit03_project_check ENABLE ROW LEVEL SECURITY;
GRANT INSERT ON pg_temp.ax_audit03_project_check TO authenticated;
DO $copy$
DECLARE p record;
BEGIN
  FOR p IN SELECT policyname,permissive,with_check FROM pg_policies
    WHERE schemaname='public' AND tablename='projects' AND cmd='INSERT'
  LOOP
    EXECUTE format('CREATE POLICY %I ON pg_temp.ax_audit03_project_check AS %s FOR INSERT TO authenticated WITH CHECK (%s)',
      p.policyname,p.permissive,p.with_check);
  END LOOP;
END;
$copy$;

DO $test$
DECLARE
  c uuid;
  f uuid;
  old_claims text := current_setting('request.jwt.claims',true);
  old_sub text := current_setting('request.jwt.claim.sub',true);
  old_role text := current_setting('request.jwt.claim.role',true);
  t record;
  denied boolean;
  affected integer;
BEGIN
  SELECT id INTO c FROM public.profiles WHERE role='creator' LIMIT 1;
  SELECT id INTO f FROM public.profiles WHERE role='freelancer' LIMIT 1;
  IF c IS NULL OR f IS NULL THEN RAISE EXCEPTION 'Audit 03 requires existing creator and freelancer roles for isolated policy test'; END IF;

  FOR t IN SELECT * FROM (VALUES
    ('private project',c,c,NULL::uuid,'open',false,false,false,false,0,'',true),
    ('direct invitation',c,c,NULL::uuid,'open',false,false,false,false,0,'',true),
    ('market ready',c,c,NULL::uuid,'open',true,true,false,false,0,'',true),
    ('market preparing uploads',c,c,NULL::uuid,'open',true,false,false,false,0,'',true),
    ('freelancer private project',f,f,NULL::uuid,'open',false,false,false,false,0,'',false),
    ('freelancer market project',f,f,NULL::uuid,'open',true,true,false,false,0,'',false),
    ('creator impersonation',c,f,NULL::uuid,'open',false,false,false,false,0,'',false),
    ('freelancer impersonation',f,c,NULL::uuid,'open',true,true,false,false,0,'',false),
    ('preassigned editor',c,c,f,'open',false,false,false,false,0,'',false),
    ('forged ongoing',c,c,NULL::uuid,'ongoing',false,false,false,false,0,'',false),
    ('forged paid',c,c,NULL::uuid,'open',false,false,true,false,0,'',false),
    ('forged delivery',c,c,NULL::uuid,'open',false,false,false,true,0,'',false),
    ('forged rating',c,c,NULL::uuid,'open',false,false,false,false,5,'',false),
    ('forged review',c,c,NULL::uuid,'open',false,false,false,false,0,'fake',false)
  ) AS cases(label,actor,owner,editor,state,is_market,is_ready,is_paid,is_delivered,stars,review,allowed)
  LOOP
    PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',t.actor,'role','authenticated')::text,true);
    PERFORM set_config('request.jwt.claim.sub',t.actor::text,true);
    PERFORM set_config('request.jwt.claim.role','authenticated',true);
    EXECUTE 'SET LOCAL ROLE authenticated';
    IF auth.uid() IS DISTINCT FROM t.actor OR current_user <> 'authenticated' THEN
      RAISE EXCEPTION 'Policy test identity setup failed';
    END IF;
    denied := false;
    BEGIN
      INSERT INTO pg_temp.ax_audit03_project_check(id,creator_id,freelancer_id,status,open_market,market_ready,paid,edited_uploaded,rating,review,invited_freelancers)
      VALUES ('audit03-'||t.label,t.owner,t.editor,t.state,t.is_market,t.is_ready,t.is_paid,t.is_delivered,t.stars,t.review,
        CASE WHEN t.label='direct invitation' THEN ARRAY[f::text] ELSE ARRAY[]::text[] END);
      GET DIAGNOSTICS affected = ROW_COUNT;
      IF affected <> 1 THEN RAISE EXCEPTION 'Unexpected affected row count'; END IF;
    EXCEPTION WHEN insufficient_privilege THEN
      IF SQLERRM NOT LIKE '%row-level security policy%' THEN RAISE; END IF;
      denied := true;
    END;
    EXECUTE 'RESET ROLE';
    IF denied = t.allowed THEN RAISE EXCEPTION 'Audit 03 policy test failed: %',t.label; END IF;
  END LOOP;
  PERFORM set_config('request.jwt.claims',coalesce(old_claims,''),true);
  PERFORM set_config('request.jwt.claim.sub',coalesce(old_sub,''),true);
  PERFORM set_config('request.jwt.claim.role',coalesce(old_role,''),true);
END;
$test$;
DROP TABLE pg_temp.ax_audit03_project_check;
