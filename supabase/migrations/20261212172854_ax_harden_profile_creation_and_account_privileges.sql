SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='30s';
-- Defense in depth: these direct operations already have no permissive
-- client path, or are explicitly blocked by existing restrictive RLS.
REVOKE INSERT, UPDATE, DELETE ON public.profiles FROM anon;
REVOKE DELETE ON public.profiles FROM authenticated;
REVOKE ALL ON public.admin_users FROM anon;
REVOKE INSERT, UPDATE, DELETE ON public.admin_users FROM authenticated;
REVOKE ALL ON public.admin_invite_codes FROM anon, authenticated;
REVOKE INSERT, UPDATE, DELETE ON public.managed_editors FROM anon;

CREATE POLICY ax_profile_own_insert_guard ON public.profiles AS RESTRICTIVE
 FOR INSERT TO authenticated WITH CHECK (id=(select auth.uid()));
CREATE POLICY ax_profile_own_update_guard ON public.profiles AS RESTRICTIVE
 FOR UPDATE TO authenticated USING (id=(select auth.uid())) WITH CHECK (id=(select auth.uid()));

-- Initial role choice remains available during signup. Client-supplied
-- creation dates must not affect account-age or directory ordering.
CREATE FUNCTION aalynex_private.ax_stamp_profile_creation()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $fn$
BEGIN
 IF current_user IN ('anon','authenticated') THEN
   IF NEW.id IS DISTINCT FROM auth.uid() OR auth.uid() IS NULL THEN
     RAISE EXCEPTION 'Profile must belong to the authenticated account' USING ERRCODE='42501';
   END IF;
   IF NEW.role IS NULL OR NEW.role NOT IN ('creator','freelancer') THEN
     RAISE EXCEPTION 'Invalid account role' USING ERRCODE='23514';
   END IF;
   NEW.created_at:=now();
 END IF;
 RETURN NEW;
END $fn$;
REVOKE ALL ON FUNCTION aalynex_private.ax_stamp_profile_creation() FROM PUBLIC,anon,authenticated,service_role;

-- The existing managed-editor admin RPC validates the target role.
-- Apply the same invariant to direct admin writes and trusted imports.
CREATE FUNCTION aalynex_private.ax_guard_managed_editor_target()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $fn$
BEGIN
 IF TG_OP='UPDATE' AND NEW.freelancer_id IS NOT DISTINCT FROM OLD.freelancer_id THEN RETURN NEW; END IF;
 IF NEW.freelancer_id IS NULL OR NOT EXISTS(
   SELECT 1 FROM public.profiles p WHERE p.id=NEW.freelancer_id AND p.role='freelancer'
 ) THEN RAISE EXCEPTION 'Managed editor must be a freelancer' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $fn$;
REVOKE ALL ON FUNCTION aalynex_private.ax_guard_managed_editor_target() FROM PUBLIC,anon,authenticated,service_role;

-- Isolated profile/managed target assertions, using the actual new
-- profile trigger and existing identity lock, not production rows.
CREATE TEMP TABLE ax_identity_p(id uuid PRIMARY KEY,role text,created_at timestamptz,name text) ON COMMIT DROP;
CREATE TEMP TABLE ax_identity_m(freelancer_id uuid) ON COMMIT DROP;
GRANT SELECT,INSERT,UPDATE ON pg_temp.ax_identity_p TO authenticated;
CREATE TRIGGER stamp_test BEFORE INSERT ON pg_temp.ax_identity_p FOR EACH ROW EXECUTE FUNCTION aalynex_private.ax_stamp_profile_creation();
CREATE TRIGGER lock_test BEFORE UPDATE ON pg_temp.ax_identity_p FOR EACH ROW EXECUTE FUNCTION public.ax_auth_lock_profile_identity();
DO $test$
DECLARE c uuid:=gen_random_uuid(); f uuid:=gen_random_uuid(); x uuid:=gen_random_uuid(); denied boolean; def text; t record; n int;
 old_claims text:=current_setting('request.jwt.claims',true); old_sub text:=current_setting('request.jwt.claim.sub',true); old_role text:=current_setting('request.jwt.claim.role',true);
BEGIN
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',c,'role','authenticated')::text,true);
 PERFORM set_config('request.jwt.claim.sub',c::text,true);
 PERFORM set_config('request.jwt.claim.role','authenticated',true);
 EXECUTE 'SET LOCAL ROLE authenticated';
 INSERT INTO pg_temp.ax_identity_p VALUES(c,'creator','2000-01-01','Creator');
 IF NOT EXISTS(SELECT 1 FROM pg_temp.ax_identity_p WHERE id=c AND created_at=now()) THEN RAISE EXCEPTION 'Client timestamp not replaced'; END IF;
 UPDATE pg_temp.ax_identity_p SET name='Updated' WHERE id=c;
 IF NOT EXISTS(SELECT 1 FROM pg_temp.ax_identity_p WHERE id=c AND name='Updated') THEN RAISE EXCEPTION 'Normal profile edit failed'; END IF;
 FOR t IN SELECT * FROM (VALUES ('role'),('id'),('created_at')) a(field) LOOP
  denied:=false;
  BEGIN
   IF t.field='role' THEN UPDATE pg_temp.ax_identity_p SET role='freelancer' WHERE id=c;
   ELSIF t.field='id' THEN UPDATE pg_temp.ax_identity_p SET id=x WHERE id=c;
   ELSE UPDATE pg_temp.ax_identity_p SET created_at='2000-01-01' WHERE id=c; END IF;
  EXCEPTION WHEN check_violation OR insufficient_privilege THEN denied:=true; END;
  IF NOT denied THEN RAISE EXCEPTION 'Identity update bypass: %',t.field; END IF;
 END LOOP;
 denied:=false;
 BEGIN INSERT INTO pg_temp.ax_identity_p VALUES(x,'creator',now(),'Other'); EXCEPTION WHEN insufficient_privilege THEN denied:=true; END;
 IF NOT denied THEN RAISE EXCEPTION 'Other owner insert accepted'; END IF;
 EXECUTE 'RESET ROLE';
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',f,'role','authenticated')::text,true);
 PERFORM set_config('request.jwt.claim.sub',f::text,true);
 EXECUTE 'SET LOCAL ROLE authenticated';
 denied:=false;
 BEGIN INSERT INTO pg_temp.ax_identity_p VALUES(f,'super_admin',now(),'Fake'); EXCEPTION WHEN check_violation THEN denied:=true; END;
 IF NOT denied THEN RAISE EXCEPTION 'Invalid role accepted'; END IF;
 INSERT INTO pg_temp.ax_identity_p VALUES(f,'freelancer',NULL,'Freelancer');
 IF NOT EXISTS(SELECT 1 FROM pg_temp.ax_identity_p WHERE id=f AND created_at=now()) THEN RAISE EXCEPTION 'Freelancer signup regression'; END IF;
 EXECUTE 'RESET ROLE';

 SELECT pg_get_functiondef('aalynex_private.ax_guard_managed_editor_target()'::regprocedure) INTO def;
 def:=replace(def,'aalynex_private.ax_guard_managed_editor_target','pg_temp.ax_guard_managed_editor_target');
 def:=replace(def,'public.profiles','pg_temp.ax_identity_p');
 EXECUTE def;
 CREATE TRIGGER managed_test BEFORE INSERT OR UPDATE ON pg_temp.ax_identity_m FOR EACH ROW EXECUTE FUNCTION pg_temp.ax_guard_managed_editor_target();
 INSERT INTO pg_temp.ax_identity_m VALUES(f);
 FOR t IN SELECT * FROM (VALUES (c),(x),(NULL::uuid)) a(target) LOOP
  denied:=false;
  BEGIN INSERT INTO pg_temp.ax_identity_m VALUES(t.target); EXCEPTION WHEN check_violation THEN denied:=true; END;
  IF NOT denied THEN RAISE EXCEPTION 'Invalid managed target accepted'; END IF;
 END LOOP;
 denied:=false;
 BEGIN UPDATE pg_temp.ax_identity_m SET freelancer_id=c; EXCEPTION WHEN check_violation THEN denied:=true; END;
 IF NOT denied THEN RAISE EXCEPTION 'Invalid managed reassignment accepted'; END IF;
 DROP TRIGGER managed_test ON pg_temp.ax_identity_m;
 DROP FUNCTION pg_temp.ax_guard_managed_editor_target();
 PERFORM set_config('request.jwt.claims',coalesce(old_claims,''),true);
 PERFORM set_config('request.jwt.claim.sub',coalesce(old_sub,''),true);
 PERFORM set_config('request.jwt.claim.role',coalesce(old_role,''),true);
 IF has_any_column_privilege('anon','public.profiles','INSERT') OR has_any_column_privilege('anon','public.profiles','UPDATE')
 OR has_table_privilege('authenticated','public.profiles','DELETE')
 OR has_any_column_privilege('authenticated','public.admin_users','UPDATE')
 OR has_any_column_privilege('authenticated','public.admin_users','INSERT')
 OR has_table_privilege('authenticated','public.admin_users','DELETE')
 OR has_any_column_privilege('authenticated','public.admin_invite_codes','SELECT')
 OR has_any_column_privilege('anon','public.admin_invite_codes','SELECT')
 OR has_function_privilege('authenticated','aalynex_private.ax_stamp_profile_creation()','EXECUTE')
 OR has_function_privilege('anon','aalynex_private.ax_guard_managed_editor_target()','EXECUTE')
 THEN RAISE EXCEPTION 'Privilege hardening regression'; END IF;
 IF NOT has_table_privilege('authenticated','public.profiles','INSERT') OR NOT has_table_privilege('authenticated','public.profiles','UPDATE')
 OR NOT has_table_privilege('authenticated','public.managed_editors','SELECT') THEN RAISE EXCEPTION 'Existing profile/client access regression'; END IF;
END $test$;
CREATE TRIGGER ax_stamp_profile_creation_trg BEFORE INSERT ON public.profiles
 FOR EACH ROW EXECUTE FUNCTION aalynex_private.ax_stamp_profile_creation();
CREATE TRIGGER ax_guard_managed_editor_target_trg BEFORE INSERT OR UPDATE OF freelancer_id ON public.managed_editors
 FOR EACH ROW EXECUTE FUNCTION aalynex_private.ax_guard_managed_editor_target();
