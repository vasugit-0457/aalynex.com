SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='30s';
-- Only new client-created profiles require confirmed email. Existing
-- profiles are not rewritten and trusted server imports remain possible.
CREATE FUNCTION aalynex_private.ax_require_verified_profile_email()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $fn$
BEGIN
 IF current_setting('role',true) IN ('service_role','postgres','supabase_admin')
    OR (current_setting('role',true)='none' AND session_user IN ('postgres','supabase_admin')) THEN
   RETURN NEW;
 END IF;
 IF auth.uid() IS NULL OR NEW.id IS DISTINCT FROM auth.uid() OR NOT EXISTS(
  SELECT 1 FROM auth.users u WHERE u.id=NEW.id AND u.email_confirmed_at IS NOT NULL
   AND coalesce(u.is_anonymous,false)=false AND coalesce(u.email,'')<>''
 ) THEN
  RAISE EXCEPTION 'Verified email required before creating a profile' USING ERRCODE='42501';
 END IF;
 RETURN NEW;
END $fn$;
REVOKE ALL ON FUNCTION aalynex_private.ax_require_verified_profile_email() FROM PUBLIC,anon,authenticated,service_role;
CREATE TEMP TABLE ax_verified_test_users(id uuid PRIMARY KEY,email_confirmed_at timestamptz,is_anonymous boolean,email text) ON COMMIT DROP;
CREATE TEMP TABLE ax_verified_test_profiles(id uuid PRIMARY KEY) ON COMMIT DROP;
GRANT INSERT,SELECT ON pg_temp.ax_verified_test_profiles TO authenticated;
DO $test$
DECLARE ok uuid:=gen_random_uuid(); bad uuid:=gen_random_uuid(); anon_id uuid:=gen_random_uuid(); empty_email uuid:=gen_random_uuid(); missing uuid:=gen_random_uuid(); target uuid; def text; denied boolean;
 old_claims text:=current_setting('request.jwt.claims',true); old_sub text:=current_setting('request.jwt.claim.sub',true);
BEGIN
 SELECT pg_get_functiondef('aalynex_private.ax_require_verified_profile_email()'::regprocedure) INTO def;
 def:=replace(def,'aalynex_private.ax_require_verified_profile_email','pg_temp.ax_require_verified_profile_email');
 def:=replace(def,'auth.users','pg_temp.ax_verified_test_users');
 EXECUTE def;
 CREATE TRIGGER ax_verified_test BEFORE INSERT ON pg_temp.ax_verified_test_profiles FOR EACH ROW EXECUTE FUNCTION pg_temp.ax_require_verified_profile_email();
 INSERT INTO pg_temp.ax_verified_test_users VALUES(ok,now(),false,'example@example.com'),(bad,NULL,false,'example@example.com'),(anon_id,now(),true,'example@example.com'),(empty_email,now(),false,'');
 FOREACH target IN ARRAY ARRAY[bad,anon_id,empty_email,missing] LOOP
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',target,'role','authenticated')::text,true);
  PERFORM set_config('request.jwt.claim.sub',target::text,true);
  denied:=false;
  EXECUTE 'SET LOCAL ROLE authenticated';
  BEGIN INSERT INTO pg_temp.ax_verified_test_profiles VALUES(target); EXCEPTION WHEN insufficient_privilege THEN denied:=true; END;
  EXECUTE 'RESET ROLE';
  IF NOT denied THEN RAISE EXCEPTION 'Unverified profile insert accepted'; END IF;
 END LOOP;
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',ok,'role','authenticated')::text,true);
 PERFORM set_config('request.jwt.claim.sub',ok::text,true);
 EXECUTE 'SET LOCAL ROLE authenticated';
 INSERT INTO pg_temp.ax_verified_test_profiles VALUES(ok);
 denied:=false;
 BEGIN INSERT INTO pg_temp.ax_verified_test_profiles VALUES(bad); EXCEPTION WHEN insufficient_privilege THEN denied:=true; END;
 EXECUTE 'RESET ROLE';
 IF NOT denied OR (SELECT count(*) FROM pg_temp.ax_verified_test_profiles)<>1 THEN RAISE EXCEPTION 'Profile owner verification regression'; END IF;
 IF has_function_privilege('authenticated','aalynex_private.ax_require_verified_profile_email()','EXECUTE') OR has_function_privilege('anon','aalynex_private.ax_require_verified_profile_email()','EXECUTE') THEN RAISE EXCEPTION 'Trigger ACL regression'; END IF;
 PERFORM set_config('request.jwt.claims',coalesce(old_claims,''),true);
 PERFORM set_config('request.jwt.claim.sub',coalesce(old_sub,''),true);
 DROP TRIGGER ax_verified_test ON pg_temp.ax_verified_test_profiles;
 DROP FUNCTION pg_temp.ax_require_verified_profile_email();
END $test$;
CREATE TRIGGER ax_require_verified_profile_email_trg BEFORE INSERT ON public.profiles
 FOR EACH ROW EXECUTE FUNCTION aalynex_private.ax_require_verified_profile_email();
