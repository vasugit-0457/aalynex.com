-- Audit 16: internal entitlement check for managed Open Market eligibility.
-- Public self-only Premium RPC and its grants are unchanged.
SET LOCAL lock_timeout = '3s';
CREATE FUNCTION aalynex_private.ax_creator_has_verified_premium(p_user_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path = '' AS $fn$
  SELECT p_user_id IS NOT NULL AND (
    EXISTS (SELECT 1 FROM public.subscriptions s WHERE s.user_id=p_user_id
      AND s.verified_at IS NOT NULL AND s.verification_source='razorpay_server_v2'
      AND s.status IN ('active','trialing') AND s.current_period_end>pg_catalog.now())
    OR EXISTS (SELECT 1 FROM public.ax_manual_premium_grants g WHERE g.user_id=p_user_id
      AND g.status='active' AND g.expires_at>pg_catalog.now())
  );
$fn$;
REVOKE ALL ON FUNCTION aalynex_private.ax_creator_has_verified_premium(uuid) FROM PUBLIC, anon, authenticated, service_role;

-- Only disclose whether the caller may see an existing available market project.
-- This is not a general-purpose cross-account entitlement API.
CREATE FUNCTION aalynex_private.ax_market_project_visible(p_project_id text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $fn$
  SELECT EXISTS (
    SELECT 1 FROM public.projects p
    JOIN public.profiles actor ON actor.id=(SELECT auth.uid()) AND actor.role='freelancer'
    WHERE p.id=p_project_id AND p.open_market IS TRUE AND p.market_ready IS TRUE
      AND p.status='open' AND p.freelancer_id IS NULL AND p.creator_id IS DISTINCT FROM actor.id
      AND (NOT EXISTS (SELECT 1 FROM public.managed_editors me WHERE me.freelancer_id=actor.id)
        OR aalynex_private.ax_creator_has_verified_premium(p.creator_id))
  );
$fn$;
REVOKE ALL ON FUNCTION aalynex_private.ax_market_project_visible(text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION aalynex_private.ax_market_project_visible(text) TO authenticated;

ALTER POLICY projects_open_market_freelancers_read ON public.projects TO authenticated
USING (open_market IS TRUE AND market_ready IS TRUE AND status='open'
  AND freelancer_id IS NULL AND creator_id IS DISTINCT FROM (SELECT auth.uid())
  AND aalynex_private.ax_market_project_visible(id));

CREATE OR REPLACE FUNCTION public.ax_claim_open_market_project(p_project_id text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE v_actor uuid := (SELECT auth.uid()); v_claimed_id text;
BEGIN
 IF v_actor IS NULL THEN
   RAISE EXCEPTION 'Sign in required' USING ERRCODE = '42501';
 END IF;
 IF NOT EXISTS (SELECT 1 FROM public.profiles pf
    WHERE pf.id = v_actor AND pf.role = 'freelancer') THEN
   RAISE EXCEPTION 'Only freelancer accounts can accept Open Market projects' USING ERRCODE = '42501';
 END IF;
 UPDATE public.projects p SET freelancer_id = v_actor, status = 'ongoing'
  WHERE p.id = p_project_id AND p.open_market IS TRUE AND p.market_ready IS TRUE
    AND p.status = 'open' AND p.freelancer_id IS NULL
    AND p.creator_id IS DISTINCT FROM v_actor
    AND (NOT EXISTS (SELECT 1 FROM public.managed_editors me
         WHERE me.freelancer_id = v_actor)
         OR aalynex_private.ax_creator_has_verified_premium(p.creator_id))
  RETURNING p.id INTO v_claimed_id;
 RETURN v_claimed_id IS NOT NULL;
END;
$function$;

CREATE OR REPLACE FUNCTION public.premium_guard_managed_assignment()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE before_row jsonb; after_row jsonb; before_ids jsonb; after_ids jsonb; editor_id text; owner_id uuid;
BEGIN
  IF coalesce(auth.role(),'')='service_role' OR
     (coalesce(auth.role(),'')='' AND session_user IN ('postgres','supabase_admin')) THEN RETURN NEW; END IF;
  after_row:=to_jsonb(NEW);
  IF TG_OP='UPDATE' THEN before_row:=to_jsonb(OLD); ELSE before_row:='{}'::jsonb; END IF;
  before_ids:=CASE WHEN jsonb_typeof(before_row->'invited_freelancers')='array' THEN before_row->'invited_freelancers' ELSE '[]'::jsonb END;
  after_ids:=CASE WHEN jsonb_typeof(after_row->'invited_freelancers')='array' THEN after_row->'invited_freelancers' ELSE '[]'::jsonb END;
  IF before_row->>'freelancer_id' IS NOT NULL THEN before_ids:=before_ids || jsonb_build_array(before_row->>'freelancer_id'); END IF;
  IF after_row->>'freelancer_id' IS NOT NULL THEN after_ids:=after_ids || jsonb_build_array(after_row->>'freelancer_id'); END IF;
  FOR editor_id IN SELECT DISTINCT value FROM jsonb_array_elements_text(after_ids) LOOP
    IF NOT (before_ids ? editor_id) AND EXISTS (
      SELECT 1 FROM public.managed_editors m WHERE m.freelancer_id::text=editor_id
    ) THEN
      owner_id:=(after_row->>'creator_id')::uuid;
      IF NOT coalesce(aalynex_private.ax_creator_has_verified_premium(owner_id),false) THEN
        RAISE EXCEPTION 'Verified Premium is required for a new managed-editor request' USING ERRCODE='42501';
      END IF;
    END IF;
  END LOOP;
  RETURN NEW;
END $function$;

CREATE OR REPLACE FUNCTION axv8_private.open_market_project_event()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_editor record;
  v_is_publish boolean := false;
BEGIN
  IF TG_OP = 'INSERT' THEN
    v_is_publish := true;
  ELSIF TG_OP = 'UPDATE' THEN
    v_is_publish := (OLD.open_market IS DISTINCT FROM TRUE OR OLD.market_ready IS DISTINCT FROM TRUE);
  END IF;

  IF v_is_publish AND NEW.open_market IS TRUE AND NEW.market_ready IS TRUE
     AND NEW.status = 'open' AND NEW.freelancer_id IS NULL THEN
    FOR v_editor IN
      SELECT pf.id
      FROM public.profiles pf
      WHERE pf.role = 'freelancer'
        AND pf.id IS DISTINCT FROM NEW.creator_id
        AND (NOT EXISTS (SELECT 1 FROM public.managed_editors me WHERE me.freelancer_id = pf.id)
          OR aalynex_private.ax_creator_has_verified_premium(NEW.creator_id))
    LOOP
      PERFORM axv8_private.emit(v_editor.id,
        'project_request', 'New Open Market project',
        'A new project is available. First eligible freelancer to accept gets it.',
        'market:' || NEW.id || ':' || v_editor.id::text, NEW.creator_id, NEW.id);
    END LOOP;
  END IF;
  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  -- Notification errors must never prevent creator project publishing.
  RAISE LOG 'ax open market notification failed: %', SQLSTATE;
  RETURN NEW;
END;
$function$;

-- Read-only entitlement/ACL checks and synthetic assignment-trigger tests.
-- No production project or entitlement row is inserted/updated; no notifications emitted.
CREATE TEMP TABLE ax_audit16_assignment_check (creator_id uuid, freelancer_id uuid, invited_freelancers text[]) ON COMMIT DROP;
CREATE TRIGGER ax_audit16_assignment BEFORE INSERT OR UPDATE ON pg_temp.ax_audit16_assignment_check
FOR EACH ROW EXECUTE FUNCTION public.premium_guard_managed_assignment();
DO $test$
DECLARE
  premium_owner uuid; free_owner uuid; managed uuid; regular_editor uuid;
  old_claims text:=current_setting('request.jwt.claims',true);
  old_sub text:=current_setting('request.jwt.claim.sub',true);
  old_role text:=current_setting('request.jwt.claim.role',true);
  missing_id text:='audit16-nonexistent-'||gen_random_uuid()::text;
  t record; denied boolean;
BEGIN
  SELECT id INTO premium_owner FROM public.profiles WHERE role='creator' AND aalynex_private.ax_creator_has_verified_premium(id) LIMIT 1;
  SELECT id INTO free_owner FROM public.profiles WHERE role='creator' AND NOT aalynex_private.ax_creator_has_verified_premium(id) LIMIT 1;
  SELECT pf.id INTO managed FROM public.profiles pf JOIN public.managed_editors m ON m.freelancer_id=pf.id WHERE pf.role='freelancer' LIMIT 1;
  SELECT pf.id INTO regular_editor FROM public.profiles pf WHERE pf.role='freelancer' AND NOT EXISTS(SELECT 1 FROM public.managed_editors m WHERE m.freelancer_id=pf.id) LIMIT 1;
  IF premium_owner IS NULL OR free_owner IS NULL OR managed IS NULL OR regular_editor IS NULL THEN RAISE EXCEPTION 'Missing read-only audit fixtures'; END IF;
  IF has_function_privilege('authenticated','aalynex_private.ax_creator_has_verified_premium(uuid)','EXECUTE')
     OR has_function_privilege('anon','aalynex_private.ax_creator_has_verified_premium(uuid)','EXECUTE')
     OR has_function_privilege('anon','aalynex_private.ax_market_project_visible(text)','EXECUTE')
     OR NOT has_function_privilege('authenticated','aalynex_private.ax_market_project_visible(text)','EXECUTE') THEN
     RAISE EXCEPTION 'Unexpected helper ACL';
  END IF;
  FOR t IN SELECT * FROM (VALUES
    (premium_owner,managed,managed,true),
    (free_owner,managed,managed,false),
    (free_owner,regular_editor,regular_editor,true),
    (premium_owner,premium_owner,managed,true),
    (free_owner,free_owner,managed,false)
  ) AS cases(owner_id,actor,editor,allowed)
  LOOP
    DELETE FROM pg_temp.ax_audit16_assignment_check;
    PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',t.actor,'role','authenticated')::text,true);
    PERFORM set_config('request.jwt.claim.sub',t.actor::text,true);
    PERFORM set_config('request.jwt.claim.role','authenticated',true);
    denied:=false;
    BEGIN
      INSERT INTO pg_temp.ax_audit16_assignment_check VALUES(t.owner_id,t.editor,ARRAY[]::text[]);
    EXCEPTION WHEN insufficient_privilege THEN
      IF SQLERRM <> 'Verified Premium is required for a new managed-editor request' THEN RAISE; END IF;
      denied:=true;
    END;
    IF denied=t.allowed THEN RAISE EXCEPTION 'Managed assignment eligibility regression'; END IF;
  END LOOP;
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',managed,'role','authenticated')::text,true);
  PERFORM set_config('request.jwt.claim.sub',managed::text,true);
  EXECUTE 'SET LOCAL ROLE authenticated';
  IF public.has_verified_premium(premium_owner) IS DISTINCT FROM false THEN RAISE EXCEPTION 'Public Premium privacy regression'; END IF;
  IF aalynex_private.ax_market_project_visible(missing_id) IS DISTINCT FROM false OR public.ax_claim_open_market_project(missing_id) IS DISTINCT FROM false THEN RAISE EXCEPTION 'Missing project eligibility regression'; END IF;
  EXECUTE 'RESET ROLE';
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',premium_owner,'role','authenticated')::text,true);
  PERFORM set_config('request.jwt.claim.sub',premium_owner::text,true);
  EXECUTE 'SET LOCAL ROLE authenticated';
  IF public.has_verified_premium(premium_owner) IS DISTINCT FROM true OR aalynex_private.ax_market_project_visible(missing_id) IS DISTINCT FROM false THEN RAISE EXCEPTION 'Creator Premium regression'; END IF;
  denied:=false;
  BEGIN PERFORM public.ax_claim_open_market_project(missing_id);
  EXCEPTION WHEN insufficient_privilege THEN denied:=true; END;
  IF NOT denied THEN RAISE EXCEPTION 'Creator claim allowed'; END IF;
  EXECUTE 'RESET ROLE';
  PERFORM set_config('request.jwt.claims',coalesce(old_claims,''),true);
  PERFORM set_config('request.jwt.claim.sub',coalesce(old_sub,''),true);
  PERFORM set_config('request.jwt.claim.role',coalesce(old_role,''),true);
END;
$test$;
DROP TABLE pg_temp.ax_audit16_assignment_check;
