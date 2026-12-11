-- Preserve financial/dispute history when a project is removed.
-- Normal unpaid projects without protected references still delete atomically.
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='30s';
ALTER TABLE public.payments DROP CONSTRAINT payments_project_id_fkey,
 ADD CONSTRAINT payments_project_id_fkey FOREIGN KEY(project_id) REFERENCES public.projects(id) ON DELETE RESTRICT;
ALTER TABLE public.disputes DROP CONSTRAINT disputes_project_id_fkey,
 ADD CONSTRAINT disputes_project_id_fkey FOREIGN KEY(project_id) REFERENCES public.projects(id) ON DELETE RESTRICT;
ALTER TABLE public.manual_payouts DROP CONSTRAINT manual_payouts_project_id_fkey,
 ADD CONSTRAINT manual_payouts_project_id_fkey FOREIGN KEY(project_id) REFERENCES public.projects(id) ON DELETE RESTRICT;
ALTER TABLE public.ax_project_billing_review_requests DROP CONSTRAINT ax_project_billing_review_requests_project_id_fkey,
 ADD CONSTRAINT ax_project_billing_review_requests_project_id_fkey FOREIGN KEY(project_id) REFERENCES public.projects(id) ON DELETE RESTRICT;

CREATE FUNCTION aalynex_private.ax_guard_project_history_delete()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $fn$
BEGIN
 IF OLD.paid IS TRUE OR OLD.status='completed' THEN
   RAISE EXCEPTION 'Paid or completed project history must be retained' USING ERRCODE='23514';
 END IF;
 RETURN OLD;
END;
$fn$;
REVOKE ALL ON FUNCTION aalynex_private.ax_guard_project_history_delete() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER ax_guard_project_history_delete_trg BEFORE DELETE ON public.projects
 FOR EACH ROW EXECUTE FUNCTION aalynex_private.ax_guard_project_history_delete();

-- No production DML. Exercise actual installed trigger and all live project
-- foreign-key delete actions on isolated synthetic parent/child relations.
CREATE TEMP TABLE ax_history_p(id text PRIMARY KEY,creator_id uuid,paid boolean,status text) ON COMMIT DROP;
ALTER TABLE pg_temp.ax_history_p ENABLE ROW LEVEL SECURITY;
CREATE POLICY ax_test_select ON pg_temp.ax_history_p FOR SELECT TO authenticated USING(true);
CREATE POLICY ax_test_delete ON pg_temp.ax_history_p FOR DELETE TO authenticated USING(auth.uid()=creator_id);
GRANT SELECT,DELETE ON pg_temp.ax_history_p TO authenticated;
CREATE TRIGGER ax_test_guard BEFORE DELETE ON pg_temp.ax_history_p
 FOR EACH ROW EXECUTE FUNCTION aalynex_private.ax_guard_project_history_delete();

DO $test$
DECLARE c uuid:=gen_random_uuid(); outsider uuid:=gen_random_uuid(); t record; def text; child text;
 denied boolean; affected int; remaining int; constraint_hit text;
 old_claims text:=current_setting('request.jwt.claims',true);
 old_sub text:=current_setting('request.jwt.claim.sub',true);
BEGIN
 FOR t IN SELECT cl.relname AS tbl,k.conname,k.confdeltype,k.convalidated,pg_get_constraintdef(k.oid) AS definition
 FROM pg_constraint k JOIN pg_class cl ON cl.oid=k.conrelid
 WHERE k.confrelid='public.projects'::regclass AND k.contype='f'
 LOOP
  IF t.tbl NOT IN ('payments','disputes','manual_payouts','ax_project_billing_review_requests','project_attachments','ax_legacy_delivery_links','ax_project_checkout_approvals','ax_project_order_intents','ax_project_payment_proofs') THEN
    RAISE EXCEPTION 'Unreviewed project foreign key: %',t.tbl;
  END IF;
  IF NOT t.convalidated OR (t.tbl='project_attachments' AND t.confdeltype<>'c') OR
      (t.tbl<>'project_attachments' AND t.confdeltype NOT IN ('r','a')) THEN
    RAISE EXCEPTION 'Unexpected constraint action: %',t.tbl;
  END IF;
  child:='ax_history_'||t.tbl;
  def:=regexp_replace(t.definition,'REFERENCES (public\.)?projects\(id\)','REFERENCES pg_temp.ax_history_p(id)');
  IF def=t.definition THEN RAISE EXCEPTION 'Cannot clone %',t.conname; END IF;
  EXECUTE format('CREATE TEMP TABLE %I (project_id text, CONSTRAINT %I %s) ON COMMIT DROP',child,t.conname,def);
  IF t.tbl='project_attachments' THEN CONTINUE; END IF;
  INSERT INTO pg_temp.ax_history_p VALUES(t.tbl,c,false,'ongoing');
  EXECUTE format('INSERT INTO pg_temp.%I VALUES($1)',child) USING t.tbl;
 END LOOP;
 INSERT INTO pg_temp.ax_history_p VALUES('paid',c,true,'ongoing'),('completed',c,false,'completed'),('normal',c,false,'open'),('other',outsider,false,'open'),('nullable',c,NULL,'cancelled');
 INSERT INTO pg_temp.ax_history_project_attachments SELECT id FROM pg_temp.ax_history_p;
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',c,'role','authenticated')::text,true);
 PERFORM set_config('request.jwt.claim.sub',c::text,true);
 FOR t IN SELECT id FROM pg_temp.ax_history_p WHERE id NOT IN ('normal','other','nullable') LOOP
  denied:=false; constraint_hit:=NULL;
  EXECUTE 'SET LOCAL ROLE authenticated';
  IF current_user<>'authenticated' OR auth.uid() IS DISTINCT FROM c THEN RAISE EXCEPTION 'Incorrect test identity'; END IF;
  BEGIN
    DELETE FROM pg_temp.ax_history_p WHERE id=t.id;
  EXCEPTION WHEN foreign_key_violation OR check_violation THEN
    GET STACKED DIAGNOSTICS constraint_hit=CONSTRAINT_NAME;
    IF t.id IN ('paid','completed') AND SQLERRM<>'Paid or completed project history must be retained' THEN RAISE; END IF;
    IF t.id NOT IN ('paid','completed') AND constraint_hit IS DISTINCT FROM t.id||'_project_id_fkey' THEN RAISE; END IF;
    denied:=true;
  END;
  EXECUTE 'RESET ROLE';
  IF NOT denied OR NOT EXISTS(SELECT 1 FROM pg_temp.ax_history_p WHERE id=t.id) OR NOT EXISTS(SELECT 1 FROM pg_temp.ax_history_project_attachments WHERE project_id=t.id) THEN
    RAISE EXCEPTION 'Protected deletion regression: %',t.id;
  END IF;
  IF t.id NOT IN ('paid','completed') THEN
    EXECUTE format('SELECT count(*) FROM pg_temp.%I WHERE project_id=$1','ax_history_'||t.id) INTO remaining USING t.id;
    IF remaining<>1 THEN RAISE EXCEPTION 'Financial reference lost: %',t.id; END IF;
  END IF;
 END LOOP;
 EXECUTE 'SET LOCAL ROLE authenticated';
 DELETE FROM pg_temp.ax_history_p WHERE id='other'; GET DIAGNOSTICS affected=ROW_COUNT;
 IF affected<>0 THEN RAISE EXCEPTION 'Outsider deletion allowed'; END IF;
 DELETE FROM pg_temp.ax_history_p WHERE id IN ('normal','nullable'); GET DIAGNOSTICS affected=ROW_COUNT;
 IF affected<>2 THEN RAISE EXCEPTION 'Normal unpaid deletion failed'; END IF;
 EXECUTE 'RESET ROLE';
 IF EXISTS(SELECT 1 FROM pg_temp.ax_history_project_attachments WHERE project_id IN ('normal','nullable')) THEN RAISE EXCEPTION 'Attachment cascade regression'; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_temp.ax_history_p WHERE id='other') THEN RAISE EXCEPTION 'Other owner row removed'; END IF;
 IF has_function_privilege('authenticated','aalynex_private.ax_guard_project_history_delete()','EXECUTE') OR has_function_privilege('anon','aalynex_private.ax_guard_project_history_delete()','EXECUTE') THEN RAISE EXCEPTION 'Trigger ACL regression'; END IF;
 PERFORM set_config('request.jwt.claims',coalesce(old_claims,''),true);
 PERFORM set_config('request.jwt.claim.sub',coalesce(old_sub,''),true);
END $test$;
