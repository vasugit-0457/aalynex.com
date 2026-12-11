-- Stage 2B: compare the caller's reviewed revision to the immutable intent
-- within the same transaction as existing order preparation. No provider call here.
SET LOCAL lock_timeout='3s';
CREATE FUNCTION public.ax_prepare_reviewed_project_order(p_project_id text,p_caller uuid,p_revision jsonb DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $fn$
DECLARE i jsonb; expected jsonb;
BEGIN
 IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'Server only' USING ERRCODE='42501'; END IF;
 IF p_revision IS NOT NULL AND (jsonb_typeof(p_revision) IS DISTINCT FROM 'object' OR
    NOT (p_revision ?& ARRAY['previewId','finalId','previewKey','finalKey']) OR
    jsonb_typeof(p_revision->'previewId') IS DISTINCT FROM 'string' OR
    jsonb_typeof(p_revision->'finalId') IS DISTINCT FROM 'string' OR
    jsonb_typeof(p_revision->'previewKey') IS DISTINCT FROM 'string' OR
    jsonb_typeof(p_revision->'finalKey') IS DISTINCT FROM 'string')
 THEN RAISE EXCEPTION 'Invalid reviewed revision' USING ERRCODE='22023'; END IF;
 i:=public.ax_prepare_project_order(p_project_id,p_caller);
 IF i IS NULL OR i->>'project_id' IS DISTINCT FROM p_project_id OR i->>'creator_id' IS DISTINCT FROM p_caller::text THEN
  RAISE EXCEPTION 'Order identity mismatch' USING ERRCODE='22023';
 END IF;
 IF i->>'ax_final_message_id' IS NULL THEN
   -- Legacy-only clients/orders retain their previous behavior, but cannot
   -- present an unbound order as a verified reviewed revision.
   IF p_revision IS NOT NULL THEN RAISE EXCEPTION 'Payment revision mismatch' USING ERRCODE='22023'; END IF;
 ELSE
   expected:=jsonb_build_object('previewId',i->>'ax_preview_message_id','finalId',i->>'ax_final_message_id',
     'previewKey',i->>'ax_preview_file_key','finalKey',i->>'ax_final_file_key');
   IF p_revision IS DISTINCT FROM expected THEN RAISE EXCEPTION 'Payment revision mismatch' USING ERRCODE='22023'; END IF;
 END IF;
 RETURN i;
END;
$fn$;
REVOKE ALL ON FUNCTION public.ax_prepare_reviewed_project_order(text,uuid,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.ax_prepare_reviewed_project_order(text,uuid,jsonb) TO service_role;
-- Test the actual wrapper body on a synthetic prepare routine. The synthetic
-- insert models transaction rollback when a newly created intent mismatches.
CREATE TEMP TABLE ax_review_test_intents(project_id text primary key, payload jsonb) ON COMMIT DROP;
DO $test$
DECLARE def text; c uuid:=gen_random_uuid(); rev jsonb:=jsonb_build_object('previewId',gen_random_uuid()::text,'finalId',gen_random_uuid()::text,'previewKey','preview/a','finalKey','final/a');
 result jsonb; t record; denied boolean;
 old_claims text:=current_setting('request.jwt.claims',true); old_role text:=current_setting('request.jwt.claim.role',true);
BEGIN
 EXECUTE $mock$
 CREATE FUNCTION pg_temp.ax_prepare_project_order(pid text,caller uuid) RETURNS jsonb LANGUAGE plpgsql AS $body$
 DECLARE i jsonb;
 BEGIN
  SELECT payload INTO i FROM pg_temp.ax_review_test_intents WHERE project_id=pid;
  IF FOUND THEN RETURN i||jsonb_build_object('is_new',false); END IF;
  i:=jsonb_build_object('project_id',pid,'creator_id',caller,'ax_preview_message_id',CASE WHEN pid='legacy' THEN NULL ELSE current_setting('ax.test.preview') END,
   'ax_final_message_id',CASE WHEN pid='legacy' THEN NULL ELSE current_setting('ax.test.final') END,
   'ax_preview_file_key','preview/a','ax_final_file_key','final/a');
  INSERT INTO pg_temp.ax_review_test_intents VALUES(pid,i);
  RETURN i||jsonb_build_object('is_new',true);
 END $body$
 $mock$;
 SELECT pg_get_functiondef('public.ax_prepare_reviewed_project_order(text,uuid,jsonb)'::regprocedure) INTO def;
 def:=replace(def,'public.ax_prepare_reviewed_project_order','pg_temp.ax_prepare_reviewed_project_order');
 def:=replace(def,'public.ax_prepare_project_order','pg_temp.ax_prepare_project_order');
 EXECUTE def;
 PERFORM set_config('ax.test.preview',rev->>'previewId',true);
 PERFORM set_config('ax.test.final',rev->>'finalId',true);
 PERFORM set_config('request.jwt.claims','{"role":"service_role"}',true);
 PERFORM set_config('request.jwt.claim.role','service_role',true);
 FOR t IN SELECT * FROM (VALUES
  ('missing',NULL::jsonb),('wrong_id',rev||jsonb_build_object('finalId',gen_random_uuid()::text)),
  ('wrong_key',rev||jsonb_build_object('previewKey','bad')),
  ('malformed','[]'::jsonb),('missing_field',rev-'finalKey'),('extra_field',rev||'{"extra":true}'::jsonb),
  ('legacy',rev)
 ) AS cases(pid,revision)
 LOOP
  denied:=false;
  BEGIN PERFORM pg_temp.ax_prepare_reviewed_project_order(t.pid,c,t.revision);
  EXCEPTION WHEN invalid_parameter_value THEN denied:=true; END;
  IF NOT denied OR EXISTS(SELECT 1 FROM pg_temp.ax_review_test_intents WHERE project_id=t.pid) THEN RAISE EXCEPTION 'Invalid revision or rollback regression: %',t.pid; END IF;
 END LOOP;
 result:=pg_temp.ax_prepare_reviewed_project_order('valid',c,rev);
 IF result->>'is_new' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'Valid creation failed'; END IF;
 result:=pg_temp.ax_prepare_reviewed_project_order('valid',c,rev);
 IF result->>'is_new' IS DISTINCT FROM 'false' THEN RAISE EXCEPTION 'Valid reuse failed'; END IF;
 denied:=false;
 BEGIN PERFORM pg_temp.ax_prepare_reviewed_project_order('valid',c,rev||'{"finalKey":"other"}'::jsonb);
 EXCEPTION WHEN invalid_parameter_value THEN denied:=true; END;
 IF NOT denied THEN RAISE EXCEPTION 'Mismatched reuse allowed'; END IF;
 result:=pg_temp.ax_prepare_reviewed_project_order('legacy',c,NULL);
 IF result->>'is_new' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'Legacy compatibility failed'; END IF;
 PERFORM set_config('request.jwt.claims','{"role":"authenticated"}',true);
 PERFORM set_config('request.jwt.claim.role','authenticated',true);
 denied:=false;
 BEGIN PERFORM pg_temp.ax_prepare_reviewed_project_order('valid',c,rev);
 EXCEPTION WHEN insufficient_privilege THEN denied:=true; END;
 IF NOT denied THEN RAISE EXCEPTION 'Nonserver call allowed'; END IF;
 IF has_function_privilege('anon','public.ax_prepare_reviewed_project_order(text,uuid,jsonb)','EXECUTE') OR has_function_privilege('authenticated','public.ax_prepare_reviewed_project_order(text,uuid,jsonb)','EXECUTE') OR NOT has_function_privilege('service_role','public.ax_prepare_reviewed_project_order(text,uuid,jsonb)','EXECUTE') THEN RAISE EXCEPTION 'RPC grants regression'; END IF;
 PERFORM set_config('request.jwt.claims',coalesce(old_claims,''),true);
 PERFORM set_config('request.jwt.claim.role',coalesce(old_role,''),true);
 DROP FUNCTION pg_temp.ax_prepare_reviewed_project_order(text,uuid,jsonb);
 DROP FUNCTION pg_temp.ax_prepare_project_order(text,uuid);
END $test$;
