-- Restrict ordinary creator cancellation when financial/dispute history requires review.
-- The existing actor, terms and settlement guards remain unchanged.
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='30s';
CREATE FUNCTION aalynex_private.ax_guard_project_cancellation()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $fn$
DECLARE actor uuid:=auth.uid();
BEGIN
 IF NEW.status IS NOT DISTINCT FROM OLD.status OR NEW.status IS DISTINCT FROM 'cancelled' THEN RETURN NEW; END IF;
 -- Preserve established trusted settlement/support/maintenance paths.
 IF auth.role()='service_role' OR public.is_admin() IS TRUE OR
    (actor IS NULL AND session_user IN ('postgres','supabase_admin') AND current_setting('role',true) IN ('none','postgres','supabase_admin')) THEN RETURN NEW; END IF;
 IF actor IS NULL OR OLD.creator_id IS DISTINCT FROM actor OR OLD.status IS NULL OR OLD.status NOT IN ('open','ongoing') THEN
  RAISE EXCEPTION 'Project cancellation is not permitted' USING ERRCODE='42501';
 END IF;
 IF OLD.paid IS TRUE OR
    EXISTS(SELECT 1 FROM public.ax_project_order_intents i WHERE i.project_id=OLD.id) OR
    EXISTS(SELECT 1 FROM public.ax_project_payment_proofs v WHERE v.project_id=OLD.id) OR
    EXISTS(SELECT 1 FROM public.payments v WHERE v.project_id=OLD.id) OR
    EXISTS(SELECT 1 FROM public.manual_payouts v WHERE v.project_id=OLD.id) THEN
  RAISE EXCEPTION 'Project payment history requires support before cancellation' USING ERRCODE='23514';
 END IF;
 IF EXISTS(SELECT 1 FROM public.disputes d WHERE d.project_id=OLD.id AND
       (d.status IS NULL OR d.status NOT IN ('resolved','dismissed'))) THEN
  RAISE EXCEPTION 'Resolve the project dispute before cancellation' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $fn$;
REVOKE ALL ON FUNCTION aalynex_private.ax_guard_project_cancellation() FROM PUBLIC,anon,authenticated,service_role;

-- A project-linked dispute must be between its two actual participants.
-- General support reports (NULL project_id) keep their existing policy.
CREATE FUNCTION aalynex_private.ax_guard_project_dispute_insert()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $fn$
DECLARE actor uuid:=auth.uid(); p record;
BEGIN
 IF NEW.project_id IS NULL THEN RETURN NEW; END IF;
 IF auth.role()='service_role' OR public.is_admin() IS TRUE OR
    (actor IS NULL AND session_user IN ('postgres','supabase_admin') AND current_setting('role',true) IN ('none','postgres','supabase_admin')) THEN RETURN NEW; END IF;
 IF actor IS NULL OR NEW.reported_by IS DISTINCT FROM actor OR NEW.against_user_id IS NULL OR NEW.against_user_id=actor OR
    NEW.status IS DISTINCT FROM 'open' OR NEW.resolved_by IS NOT NULL OR NEW.resolved_at IS NOT NULL THEN
  RAISE EXCEPTION 'Invalid project dispute' USING ERRCODE='42501';
 END IF;
 -- Serialize ordinary dispute creation with project cancellation; do not
 -- forbid a participant from reporting an already cancelled project.
 SELECT creator_id,freelancer_id INTO p FROM public.projects WHERE id=NEW.project_id FOR UPDATE;
 IF NOT FOUND OR p.freelancer_id IS NULL OR NOT coalesce(
   (p.creator_id=actor AND p.freelancer_id=NEW.against_user_id) OR
   (p.freelancer_id=actor AND p.creator_id=NEW.against_user_id),false) THEN
  RAISE EXCEPTION 'Project dispute requires actual participants' USING ERRCODE='42501';
 END IF;
 RETURN NEW;
END $fn$;
REVOKE ALL ON FUNCTION aalynex_private.ax_guard_project_dispute_insert() FROM PUBLIC,anon,authenticated,service_role;

-- Test exact installed function bodies on disposable relations, with synthetic
-- JWTs and actual authenticated SQL role. No production project/report writes.
CREATE TEMP TABLE ax_cancel_p(id text PRIMARY KEY,creator_id uuid,freelancer_id uuid,status text,paid boolean) ON COMMIT DROP;
CREATE TEMP TABLE ax_cancel_d(project_id text,reported_by uuid,against_user_id uuid,status text,resolved_by uuid,resolved_at timestamptz) ON COMMIT DROP;
CREATE TEMP TABLE ax_cancel_i(project_id text) ON COMMIT DROP;
CREATE TEMP TABLE ax_cancel_v(project_id text) ON COMMIT DROP;
CREATE TEMP TABLE ax_cancel_pay(project_id text) ON COMMIT DROP;
CREATE TEMP TABLE ax_cancel_mp(project_id text) ON COMMIT DROP;
GRANT SELECT,UPDATE ON pg_temp.ax_cancel_p TO authenticated;
GRANT INSERT ON pg_temp.ax_cancel_d TO authenticated;
DO $test$
DECLARE c uuid:=gen_random_uuid(); f uuid:=gen_random_uuid(); x uuid:=gen_random_uuid(); n text; def text; t record; denied boolean; affected int;
 old_claims text:=current_setting('request.jwt.claims',true); old_sub text:=current_setting('request.jwt.claim.sub',true); old_role text:=current_setting('request.jwt.claim.role',true);
BEGIN
 FOREACH n IN ARRAY ARRAY['ax_guard_project_cancellation','ax_guard_project_dispute_insert'] LOOP
  SELECT pg_get_functiondef(p.oid) INTO def FROM pg_proc p JOIN pg_namespace ns ON ns.oid=p.pronamespace WHERE ns.nspname='aalynex_private' AND p.proname=n;
  def:=replace(def,'aalynex_private.'||n,'pg_temp.'||n);
  def:=replace(def,'public.projects','pg_temp.ax_cancel_p');
  def:=replace(def,'public.disputes','pg_temp.ax_cancel_d');
  def:=replace(def,'public.ax_project_order_intents','pg_temp.ax_cancel_i');
  def:=replace(def,'public.ax_project_payment_proofs','pg_temp.ax_cancel_v');
  def:=replace(def,'public.payments','pg_temp.ax_cancel_pay');
  def:=replace(def,'public.manual_payouts','pg_temp.ax_cancel_mp');
  EXECUTE def;
 END LOOP;
 CREATE TRIGGER ax_cancel_test BEFORE UPDATE OF status ON pg_temp.ax_cancel_p FOR EACH ROW EXECUTE FUNCTION pg_temp.ax_guard_project_cancellation();
 CREATE TRIGGER ax_dispute_test BEFORE INSERT ON pg_temp.ax_cancel_d FOR EACH ROW EXECUTE FUNCTION pg_temp.ax_guard_project_dispute_insert();
 INSERT INTO pg_temp.ax_cancel_p SELECT id,c,f,'ongoing',false FROM unnest(ARRAY['normal','open_dispute','null_dispute','resolved','dismissed','intent','proof','payment','payout','paid','completed','report','cancelled_report','service','accept']) AS id;
 UPDATE pg_temp.ax_cancel_p SET paid=true WHERE id='paid';
 UPDATE pg_temp.ax_cancel_p SET status='completed' WHERE id='completed';
 UPDATE pg_temp.ax_cancel_p SET status='cancelled' WHERE id='cancelled_report';
 UPDATE pg_temp.ax_cancel_p SET status='open',freelancer_id=NULL WHERE id='accept';
 INSERT INTO pg_temp.ax_cancel_i VALUES('intent');
 INSERT INTO pg_temp.ax_cancel_v VALUES('proof');
 INSERT INTO pg_temp.ax_cancel_pay VALUES('payment');
 INSERT INTO pg_temp.ax_cancel_mp VALUES('payout');
 -- Seed synthetic history before switching to an ordinary client.
 ALTER TABLE pg_temp.ax_cancel_d DISABLE TRIGGER ax_dispute_test;
 INSERT INTO pg_temp.ax_cancel_d VALUES ('open_dispute',f,c,'open',NULL,NULL),('null_dispute',f,c,NULL,NULL,NULL),('resolved',f,c,'resolved',c,now()),('dismissed',f,c,'dismissed',c,now());
 ALTER TABLE pg_temp.ax_cancel_d ENABLE TRIGGER ax_dispute_test;
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',c,'role','authenticated')::text,true);
 PERFORM set_config('request.jwt.claim.sub',c::text,true);
 PERFORM set_config('request.jwt.claim.role','authenticated',true);
 FOR t IN SELECT * FROM (VALUES ('open_dispute'),('null_dispute'),('intent'),('proof'),('payment'),('payout'),('paid'),('completed')) a(pid) LOOP
  denied:=false; EXECUTE 'SET LOCAL ROLE authenticated';
  BEGIN UPDATE pg_temp.ax_cancel_p SET status='cancelled' WHERE id=t.pid;
  EXCEPTION WHEN check_violation OR insufficient_privilege THEN denied:=true; END;
  EXECUTE 'RESET ROLE';
  IF NOT denied OR EXISTS(SELECT 1 FROM pg_temp.ax_cancel_p WHERE id=t.pid AND status='cancelled') THEN RAISE EXCEPTION 'Cancellation bypass: %',t.pid; END IF;
 END LOOP;
 EXECUTE 'SET LOCAL ROLE authenticated';
 UPDATE pg_temp.ax_cancel_p SET status='cancelled' WHERE id IN ('normal','resolved','dismissed');
 GET DIAGNOSTICS affected=ROW_COUNT;
 IF affected<>3 THEN RAISE EXCEPTION 'Eligible cancellation failed'; END IF;
 UPDATE pg_temp.ax_cancel_p SET status='ongoing',freelancer_id=f WHERE id='accept';
 INSERT INTO pg_temp.ax_cancel_d VALUES('report',c,f,'open',NULL,NULL),('cancelled_report',c,f,'open',NULL,NULL),(NULL,c,x,'open',NULL,NULL);
 EXECUTE 'RESET ROLE';
 FOR t IN SELECT * FROM (VALUES
  ('wrong target','report',c,x,'open',NULL::uuid,NULL::timestamptz),
  ('self report','report',c,c,'open',NULL,NULL),
  ('fake reporter','report',f,c,'open',NULL,NULL),
  ('nonexistent','missing',c,f,'open',NULL,NULL),
  ('pre-resolved','report',c,f,'resolved',NULL,NULL),
  ('fake resolution','report',c,f,'open',c,now())
 ) a(label,pid,reporter,target,state,resolver,resolved_at) LOOP
  denied:=false; EXECUTE 'SET LOCAL ROLE authenticated';
  BEGIN INSERT INTO pg_temp.ax_cancel_d VALUES(t.pid,t.reporter,t.target,t.state,t.resolver,t.resolved_at);
  EXCEPTION WHEN insufficient_privilege THEN denied:=true; END;
  EXECUTE 'RESET ROLE';
  IF NOT denied THEN RAISE EXCEPTION 'Dispute bypass: %',t.label; END IF;
 END LOOP;
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',x,'role','authenticated')::text,true);
 PERFORM set_config('request.jwt.claim.sub',x::text,true);
 denied:=false; EXECUTE 'SET LOCAL ROLE authenticated';
 BEGIN INSERT INTO pg_temp.ax_cancel_d VALUES('report',x,c,'open',NULL,NULL);
 EXCEPTION WHEN insufficient_privilege THEN denied:=true; END;
 EXECUTE 'RESET ROLE';
 IF NOT denied THEN RAISE EXCEPTION 'Outsider dispute allowed'; END IF;
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',f,'role','authenticated')::text,true);
 PERFORM set_config('request.jwt.claim.sub',f::text,true);
 denied:=false; EXECUTE 'SET LOCAL ROLE authenticated';
 BEGIN UPDATE pg_temp.ax_cancel_p SET status='cancelled' WHERE id='report';
 EXCEPTION WHEN insufficient_privilege THEN denied:=true; END;
 INSERT INTO pg_temp.ax_cancel_d VALUES('report',f,c,'open',NULL,NULL);
 EXECUTE 'RESET ROLE';
 IF NOT denied THEN RAISE EXCEPTION 'Freelancer direct cancellation allowed'; END IF;
 PERFORM set_config('request.jwt.claims','{"role":"service_role"}',true);
 PERFORM set_config('request.jwt.claim.role','service_role',true);
 UPDATE pg_temp.ax_cancel_p SET status='completed',paid=true WHERE id='service';
 IF NOT EXISTS(SELECT 1 FROM pg_temp.ax_cancel_p WHERE id='service' AND status='completed' AND paid) THEN RAISE EXCEPTION 'Settlement regression'; END IF;
 IF has_function_privilege('authenticated','aalynex_private.ax_guard_project_cancellation()','EXECUTE') OR has_function_privilege('anon','aalynex_private.ax_guard_project_dispute_insert()','EXECUTE') THEN RAISE EXCEPTION 'Trigger ACL regression'; END IF;
 PERFORM set_config('request.jwt.claims',coalesce(old_claims,''),true);
 PERFORM set_config('request.jwt.claim.sub',coalesce(old_sub,''),true);
 PERFORM set_config('request.jwt.claim.role',coalesce(old_role,''),true);
 DROP TRIGGER ax_cancel_test ON pg_temp.ax_cancel_p;
 DROP TRIGGER ax_dispute_test ON pg_temp.ax_cancel_d;
 DROP FUNCTION pg_temp.ax_guard_project_cancellation();
 DROP FUNCTION pg_temp.ax_guard_project_dispute_insert();
END $test$;
CREATE TRIGGER ax_guard_project_cancellation_trg BEFORE UPDATE OF status ON public.projects
 FOR EACH ROW EXECUTE FUNCTION aalynex_private.ax_guard_project_cancellation();
CREATE TRIGGER ax_guard_project_dispute_insert_trg BEFORE INSERT ON public.disputes
 FOR EACH ROW EXECUTE FUNCTION aalynex_private.ax_guard_project_dispute_insert();
