-- Audit 02: role-scoped updates, layered on top of existing RLS and payment guards.
-- No INSERT/DELETE changes and no existing project rows are modified.
SET LOCAL lock_timeout = '3s';

CREATE FUNCTION public.ax_guard_project_actor_update()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $guard$
DECLARE
  actor uuid := auth.uid();
  old_row jsonb := to_jsonb(OLD);
  new_row jsonb := to_jsonb(NEW);
BEGIN
  -- Preserve verified backend settlement and trusted maintenance.
  IF auth.role() = 'service_role'
     OR (actor IS NULL AND current_user IN ('postgres','supabase_admin')) THEN
    RETURN NEW;
  END IF;
  IF actor IS NULL THEN
    RAISE EXCEPTION 'Project update requires sign-in' USING ERRCODE = '42501';
  END IF;
  -- Preserve existing authorized admin operations and existing settlement guards.
  IF public.is_admin() THEN RETURN NEW; END IF;

  IF OLD.creator_id = actor THEN
    -- Creator controls project brief, agreed terms, invites, publishing and reviews.
    -- Assignment must come from acceptance; retain cancellation and revision reset.
    IF (new_row - ARRAY['title','description','budget','content_type','deadline','priority',
          'raw_shared','invited_freelancers','open_market','market_ready','rating','review',
          'status','edited_uploaded']::text[])
       = (old_row - ARRAY['title','description','budget','content_type','deadline','priority',
          'raw_shared','invited_freelancers','open_market','market_ready','rating','review',
          'status','edited_uploaded']::text[])
       AND (NEW.status IS NOT DISTINCT FROM OLD.status
            OR (OLD.status IN ('open','ongoing') AND NEW.status = 'cancelled'))
       AND (NEW.edited_uploaded IS NOT DISTINCT FROM OLD.edited_uploaded
            OR NEW.edited_uploaded IS FALSE) THEN
      RETURN NEW;
    END IF;
  ELSIF OLD.freelancer_id = actor THEN
    -- Keep existing negotiation and delivery/revision flows.
    IF (new_row - ARRAY['budget','deadline','edited_uploaded']::text[])
       = (old_row - ARRAY['budget','deadline','edited_uploaded']::text[]) THEN
      RETURN NEW;
    END IF;
  ELSIF OLD.status = 'open' AND OLD.freelancer_id IS NULL THEN
    -- Private invitation and atomic Open Market claim: only self-assignment and status.
    IF NEW.freelancer_id = actor AND NEW.status = 'ongoing'
       AND ((OLD.open_market IS TRUE AND OLD.market_ready IS TRUE)
            OR (OLD.open_market IS NOT TRUE AND actor::text = ANY(OLD.invited_freelancers)))
       AND (new_row - ARRAY['freelancer_id','status']::text[])
           = (old_row - ARRAY['freelancer_id','status']::text[]) THEN
      RETURN NEW;
    END IF;
    -- Existing decline RPC can remove only the caller's own invitation.
    IF actor::text = ANY(OLD.invited_freelancers)
       AND NEW.invited_freelancers IS NOT DISTINCT FROM array_remove(OLD.invited_freelancers, actor::text)
       AND (new_row - 'invited_freelancers') = (old_row - 'invited_freelancers') THEN
      RETURN NEW;
    END IF;
  END IF;
  RAISE EXCEPTION 'Project update is not permitted for this participant' USING ERRCODE = '42501';
END;
$guard$;

-- Synthetic regression assertions use the exact production guard, not real user data.
CREATE TEMP TABLE ax_audit02_guard_check (LIKE public.projects INCLUDING DEFAULTS) ON COMMIT DROP;
CREATE TRIGGER ax_audit02_test_guard BEFORE UPDATE ON ax_audit02_guard_check
FOR EACH ROW EXECUTE FUNCTION public.ax_guard_project_actor_update();
DO $test$
DECLARE
  owner_id uuid := '00000000-0000-4000-8000-000000000011';
  editor_id uuid := '00000000-0000-4000-8000-000000000012';
  other_id uuid := '00000000-0000-4000-8000-000000000013';
  old_claims text := current_setting('request.jwt.claims',true);
  old_sub text := current_setting('request.jwt.claim.sub',true);
  old_role text := current_setting('request.jwt.claim.role',true);
  t record;
  affected integer;
BEGIN
  FOR t IN SELECT * FROM (VALUES
    ('creator edit',owner_id,'open',false,false,false,'title = ''new'', budget = 1200, deadline = current_date + 5',true),
    ('creator review',owner_id,'ongoing',true,false,false,'rating = 5, review = ''great''',true),
    ('creator publish',owner_id,'open',false,true,false,'market_ready = true',true),
    ('creator cancel',owner_id,'ongoing',true,false,false,'status = ''cancelled''',true),
    ('creator forged assignment',owner_id,'open',false,false,false,format('freelancer_id = %L',editor_id),false),
    ('creator forged delivery',owner_id,'ongoing',true,false,false,'edited_uploaded = true',false),
    ('creator revision reset',owner_id,'ongoing',true,false,false,'edited_uploaded = false',true),
    ('creator reopen assigned',owner_id,'ongoing',true,false,false,'status = ''open''',false),
    ('editor negotiation',editor_id,'ongoing',true,false,false,'budget = 1800, deadline = current_date + 10',true),
    ('editor delivery',editor_id,'ongoing',true,false,false,'edited_uploaded = true',true),
    ('editor rating',editor_id,'ongoing',true,false,false,'rating = 5',false),
    ('editor review',editor_id,'ongoing',true,false,false,'review = ''fake''',false),
    ('editor title',editor_id,'ongoing',true,false,false,'title = ''changed''',false),
    ('editor description',editor_id,'ongoing',true,false,false,'description = ''changed''',false),
    ('editor reassign',editor_id,'ongoing',true,false,false,format('freelancer_id = %L',other_id),false),
    ('editor status',editor_id,'ongoing',true,false,false,'status = ''cancelled''',false),
    ('editor mixed update',editor_id,'ongoing',true,false,false,'budget = 1800, rating = 5',false),
    ('editor owner change',editor_id,'ongoing',true,false,false,format('creator_id = %L',other_id),false),
    ('invited accept',editor_id,'open',false,false,false,format('freelancer_id = %L, status = ''ongoing''',editor_id),true),
    ('invited accept and alter budget',editor_id,'open',false,false,false,format('freelancer_id = %L, status = ''ongoing'', budget = 9999',editor_id),false),
    ('invited decline',editor_id,'open',false,false,false,format('invited_freelancers = ARRAY[%L]::text[]',other_id),true),
    ('invited remove other',editor_id,'open',false,false,false,'invited_freelancers = ARRAY[]::text[]',false),
    ('market accept',other_id,'open',false,true,true,format('freelancer_id = %L, status = ''ongoing''',other_id),true),
    ('market not ready',other_id,'open',false,true,false,format('freelancer_id = %L, status = ''ongoing''',other_id),false),
    ('outsider edit assigned',other_id,'ongoing',true,false,false,'title = ''changed''',false),
    ('creator timestamp',owner_id,'open',false,false,false,'created_at = now() - interval ''1 day''',false)
  ) AS cases(label,actor_id,initial_status,assigned,is_market,is_ready,assignment,allowed)
  LOOP
    DELETE FROM pg_temp.ax_audit02_guard_check;
    INSERT INTO pg_temp.ax_audit02_guard_check(id,creator_id,freelancer_id,status,invited_freelancers,title,budget,open_market,market_ready,edited_uploaded)
    VALUES ('audit02-synthetic',owner_id,CASE WHEN t.assigned THEN editor_id ELSE NULL END,t.initial_status,
            CASE WHEN t.is_market THEN ARRAY[]::text[] ELSE ARRAY[editor_id::text,other_id::text] END,
            'original',1000,t.is_market,t.is_ready,t.label = 'creator revision reset');
    PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',t.actor_id,'role','authenticated')::text,true);
    PERFORM set_config('request.jwt.claim.sub',t.actor_id::text,true);
    PERFORM set_config('request.jwt.claim.role','authenticated',true);
    IF auth.uid() IS DISTINCT FROM t.actor_id THEN RAISE EXCEPTION 'Test identity setup failed'; END IF;
    BEGIN
      EXECUTE 'UPDATE pg_temp.ax_audit02_guard_check SET ' || t.assignment;
      GET DIAGNOSTICS affected = ROW_COUNT;
      IF affected <> 1 OR NOT t.allowed THEN RAISE EXCEPTION 'Unexpected success: %',t.label; END IF;
    EXCEPTION WHEN insufficient_privilege THEN
      IF t.allowed OR SQLERRM <> 'Project update is not permitted for this participant' THEN RAISE; END IF;
    END;
  END LOOP;
  PERFORM set_config('request.jwt.claims',coalesce(old_claims,''),true);
  PERFORM set_config('request.jwt.claim.sub',coalesce(old_sub,''),true);
  PERFORM set_config('request.jwt.claim.role',coalesce(old_role,''),true);
END;
$test$;
DROP TABLE pg_temp.ax_audit02_guard_check;

CREATE TRIGGER ax_project_actor_update_guard_trg BEFORE UPDATE ON public.projects
FOR EACH ROW EXECUTE FUNCTION public.ax_guard_project_actor_update();
REVOKE EXECUTE ON FUNCTION public.ax_guard_project_actor_update() FROM PUBLIC, anon, authenticated;
