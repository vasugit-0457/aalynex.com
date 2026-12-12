-- Validate new reviews at the database boundary; preserve historical reviews.
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='30s';
CREATE FUNCTION aalynex_private.ax_guard_project_review()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $fn$
DECLARE actor uuid:=auth.uid();
 trusted boolean:=coalesce(auth.role()='service_role',false) OR
   (actor IS NULL AND session_user IN ('postgres','supabase_admin') AND current_setting('role',true) IN ('none','postgres','supabase_admin'));
BEGIN
 IF TG_OP='UPDATE' THEN
  IF ROW(NEW.rating,NEW.review) IS NOT DISTINCT FROM ROW(OLD.rating,OLD.review) THEN RETURN NEW; END IF;
 END IF;
 IF NEW.rating IS NOT NULL AND NEW.rating NOT BETWEEN 0 AND 5 THEN
  RAISE EXCEPTION 'Rating must be between zero and five' USING ERRCODE='23514';
 END IF;
 IF trusted OR public.is_admin() IS TRUE THEN RETURN NEW; END IF;
 IF TG_OP='INSERT' THEN
  IF coalesce(NEW.rating,0)<>0 OR coalesce(NEW.review,'')<>'' THEN
   RAISE EXCEPTION 'New projects cannot have reviews' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END IF;
 IF actor IS NULL OR actor IS DISTINCT FROM OLD.creator_id OR NEW.creator_id IS DISTINCT FROM OLD.creator_id OR
    OLD.freelancer_id IS NULL OR OLD.freelancer_id=actor OR NEW.freelancer_id IS DISTINCT FROM OLD.freelancer_id THEN
  RAISE EXCEPTION 'Only the project creator can rate the assigned freelancer' USING ERRCODE='42501';
 END IF;
 IF coalesce(OLD.rating,0)<>0 OR coalesce(OLD.review,'')<>'' THEN
  RAISE EXCEPTION 'Existing review changes require support' USING ERRCODE='23514';
 END IF;
 IF NEW.rating IS NULL OR NEW.rating NOT BETWEEN 1 AND 5 THEN
  RAISE EXCEPTION 'Choose one to five stars' USING ERRCODE='23514';
 END IF;
 IF OLD.status IS DISTINCT FROM 'completed' OR NEW.status IS DISTINCT FROM 'completed' OR
    OLD.paid IS DISTINCT FROM true OR NEW.paid IS DISTINCT FROM true OR
    NOT EXISTS(SELECT 1 FROM public.ax_project_payment_proofs v WHERE v.project_id=OLD.id AND v.verified_at IS NOT NULL) OR
    EXISTS(SELECT 1 FROM public.ax_project_payment_holds h JOIN public.ax_project_order_intents i ON i.id=h.intent_id WHERE i.project_id=OLD.id AND h.active IS TRUE) THEN
  RAISE EXCEPTION 'Verified completed payment without an active hold is required for rating' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $fn$;
REVOKE ALL ON FUNCTION aalynex_private.ax_guard_project_review() FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION aalynex_private.freelancer_public_rollup()
RETURNS TABLE(freelancer_id uuid, completed_projects bigint, avg_rating numeric, total_reviews bigint, recent_completed_7d bigint, recent_rated_7d bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $fn$
 SELECT p.freelancer_id,
  COUNT(*) FILTER (WHERE p.status='completed'),
  COALESCE(AVG(p.rating) FILTER (WHERE p.status='completed' AND p.paid IS TRUE AND p.rating BETWEEN 1 AND 5),0::numeric),
  COUNT(*) FILTER (WHERE p.status='completed' AND p.paid IS TRUE AND p.rating BETWEEN 1 AND 5),
  COUNT(*) FILTER (WHERE p.status='completed' AND p.created_at >= NOW()-INTERVAL '7 days'),
  COUNT(*) FILTER (WHERE p.status='completed' AND p.paid IS TRUE AND p.rating BETWEEN 1 AND 5 AND p.created_at >= NOW()-INTERVAL '7 days')
 FROM public.projects p WHERE p.freelancer_id IS NOT NULL GROUP BY p.freelancer_id
$fn$;

-- Test exact installed function bodies using disposable data, not production rows.
CREATE TEMP TABLE ax_rating_p(id text PRIMARY KEY,creator_id uuid,freelancer_id uuid,status text,paid boolean,rating integer,review text,created_at timestamptz DEFAULT now()) ON COMMIT DROP;
CREATE TEMP TABLE ax_rating_v(project_id text,verified_at timestamptz) ON COMMIT DROP;
CREATE TEMP TABLE ax_rating_i(id uuid,project_id text) ON COMMIT DROP;
CREATE TEMP TABLE ax_rating_h(intent_id uuid,active boolean) ON COMMIT DROP;
GRANT SELECT,INSERT,UPDATE ON pg_temp.ax_rating_p TO authenticated;
DO $test$
DECLARE c uuid:=gen_random_uuid(); f uuid:=gen_random_uuid(); x uuid:=gen_random_uuid(); intent uuid:=gen_random_uuid(); def text; t record; denied boolean; stats record;
 old_claims text:=current_setting('request.jwt.claims',true); old_sub text:=current_setting('request.jwt.claim.sub',true); old_role text:=current_setting('request.jwt.claim.role',true);
BEGIN
 SELECT pg_get_functiondef('aalynex_private.ax_guard_project_review()'::regprocedure) INTO def;
 def:=replace(def,'aalynex_private.ax_guard_project_review','pg_temp.ax_guard_project_review');
 def:=replace(def,'public.ax_project_payment_proofs','pg_temp.ax_rating_v');
 def:=replace(def,'public.ax_project_order_intents','pg_temp.ax_rating_i');
 def:=replace(def,'public.ax_project_payment_holds','pg_temp.ax_rating_h');
 EXECUTE def;
 SELECT pg_get_functiondef('aalynex_private.freelancer_public_rollup()'::regprocedure) INTO def;
 def:=replace(def,'aalynex_private.freelancer_public_rollup','pg_temp.freelancer_public_rollup');
 def:=replace(def,'public.projects','pg_temp.ax_rating_p');
 EXECUTE def;
 INSERT INTO pg_temp.ax_rating_p(id,creator_id,freelancer_id,status,paid,rating,review) VALUES
 ('ok',c,f,'completed',true,0,''),('no_proof',c,f,'completed',true,0,''),
 ('unpaid',c,f,'ongoing',false,0,''),('held',c,f,'completed',true,0,''),
 ('historical',c,f,'completed',true,4,'original'),('invalid',c,f,'completed',true,9,'historical invalid'),
 ('fake_unpaid',c,f,'ongoing',false,5,'historical invalid'),('unassigned',c,NULL,'completed',true,0,''),
 ('ongoing_paid',c,f,'ongoing',true,0,''),('self',c,c,'completed',true,0,'');
 INSERT INTO pg_temp.ax_rating_v VALUES('ok',now()),('unpaid',now()),('held',now()),('unassigned',now()),('ongoing_paid',now()),('self',now());
 INSERT INTO pg_temp.ax_rating_i VALUES(intent,'held');
 INSERT INTO pg_temp.ax_rating_h VALUES(intent,true);
 CREATE TRIGGER review_guard BEFORE INSERT OR UPDATE ON pg_temp.ax_rating_p FOR EACH ROW EXECUTE FUNCTION pg_temp.ax_guard_project_review();
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',c,'role','authenticated')::text,true);
 PERFORM set_config('request.jwt.claim.sub',c::text,true);
 PERFORM set_config('request.jwt.claim.role','authenticated',true);
 FOR t IN SELECT * FROM (VALUES ('no_proof',5),('unpaid',5),('held',5),('historical',1),('historical',0),('ok',-1),('ok',6),('ok',0),('ok',NULL::integer),('unassigned',4),('ongoing_paid',4),('self',4)) a(pid,stars) LOOP
  denied:=false;
  EXECUTE 'SET LOCAL ROLE authenticated';
  BEGIN UPDATE pg_temp.ax_rating_p SET rating=t.stars,review='new' WHERE id=t.pid;
  EXCEPTION WHEN check_violation OR insufficient_privilege THEN denied:=true; END;
  EXECUTE 'RESET ROLE';
  IF NOT denied THEN RAISE EXCEPTION 'Review bypass: % %',t.pid,t.stars; END IF;
 END LOOP;
 EXECUTE 'SET LOCAL ROLE authenticated';
 UPDATE pg_temp.ax_rating_p SET rating=5,review='good' WHERE id='ok';
 UPDATE pg_temp.ax_rating_p SET rating=5,review='good' WHERE id='ok';
 UPDATE pg_temp.ax_rating_p SET rating=rating WHERE id='historical';
 INSERT INTO pg_temp.ax_rating_p(id,creator_id,status,paid,rating,review) VALUES('new',c,'open',false,0,'');
 denied:=false;
 BEGIN INSERT INTO pg_temp.ax_rating_p(id,creator_id,status,paid,rating,review) VALUES('fake',c,'open',false,5,'fake');
 EXCEPTION WHEN check_violation THEN denied:=true; END;
 IF NOT denied THEN RAISE EXCEPTION 'New fake review allowed'; END IF;
 denied:=false;
 BEGIN UPDATE pg_temp.ax_rating_p SET review='changed' WHERE id='ok';
 EXCEPTION WHEN check_violation THEN denied:=true; END;
 IF NOT denied THEN RAISE EXCEPTION 'Review overwrite allowed'; END IF;
 EXECUTE 'RESET ROLE';
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',f,'role','authenticated')::text,true);
 PERFORM set_config('request.jwt.claim.sub',f::text,true);
 denied:=false; EXECUTE 'SET LOCAL ROLE authenticated';
 BEGIN UPDATE pg_temp.ax_rating_p SET rating=4,review='self rate' WHERE id='no_proof';
 EXCEPTION WHEN insufficient_privilege THEN denied:=true; END;
 EXECUTE 'RESET ROLE';
 IF NOT denied THEN RAISE EXCEPTION 'Freelancer review allowed'; END IF;
 SELECT * INTO stats FROM pg_temp.freelancer_public_rollup() WHERE freelancer_id=f;
 IF stats.total_reviews<>2 OR stats.avg_rating<>4.5 OR stats.recent_rated_7d<>2 THEN RAISE EXCEPTION 'Public review rollup regression'; END IF;
 IF has_function_privilege('authenticated','aalynex_private.ax_guard_project_review()','EXECUTE') OR has_function_privilege('anon','aalynex_private.ax_guard_project_review()','EXECUTE') THEN RAISE EXCEPTION 'Trigger ACL regression'; END IF;
 PERFORM set_config('request.jwt.claims',coalesce(old_claims,''),true);
 PERFORM set_config('request.jwt.claim.sub',coalesce(old_sub,''),true);
 PERFORM set_config('request.jwt.claim.role',coalesce(old_role,''),true);
 DROP TRIGGER review_guard ON pg_temp.ax_rating_p;
 DROP FUNCTION pg_temp.ax_guard_project_review();
 DROP FUNCTION pg_temp.freelancer_public_rollup();
END $test$;
CREATE TRIGGER ax_guard_project_review_trg BEFORE INSERT OR UPDATE OF rating,review ON public.projects
 FOR EACH ROW EXECUTE FUNCTION aalynex_private.ax_guard_project_review();
