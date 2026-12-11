-- Stage 2C: one read-only snapshot for protected creator downloads.
-- Called only by authenticated server-side media handlers after their existing file checks.
CREATE FUNCTION public.ax_authorize_paid_revision_download(p_project_id text,p_creator uuid,p_message_id uuid,p_file_key text)
RETURNS text LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $fn$
 SELECT coalesce((
  SELECT CASE
   WHEN p_creator IS NULL OR p_message_id IS NULL OR p_file_key IS NULL OR
        p.creator_id IS DISTINCT FROM p_creator OR p.freelancer_id IS NULL OR p.status='open'
     THEN 'not_a_project_participant'
   WHEN EXISTS(SELECT 1 FROM public.ax_project_payment_holds h
      JOIN public.ax_project_order_intents hi ON hi.id=h.intent_id
      WHERE hi.project_id=p.id AND h.active IS TRUE) THEN 'payment_held'
   WHEN p.paid IS DISTINCT FROM true OR NOT EXISTS(
      SELECT 1 FROM public.ax_project_payment_proofs v WHERE v.project_id=p.id AND v.verified_at IS NOT NULL)
     THEN 'payment_required'
   WHEN i.ax_final_message_id IS NULL THEN 'allowed'
   WHEN i.creator_id IS DISTINCT FROM p.creator_id OR i.freelancer_id IS DISTINCT FROM p.freelancer_id OR
        i.state IS DISTINCT FROM 'verified' OR NOT EXISTS(
          SELECT 1 FROM public.ax_project_payment_proofs v
          WHERE v.project_id=p.id AND v.intent_id=i.id AND v.verified_at IS NOT NULL
            AND v.provider_order_id=i.provider_order_id AND v.amount_paise=i.amount_paise AND v.currency=i.currency)
     THEN 'payment_required'
   WHEN i.ax_final_message_id IS DISTINCT FROM p_message_id OR i.ax_final_file_key IS DISTINCT FROM p_file_key OR
        NOT EXISTS(SELECT 1 FROM public.messages m
           WHERE m.id=p_message_id AND m.file_url=p_file_key AND m.sender_id=p.freelancer_id AND m.receiver_id=p.creator_id)
     THEN 'paid_revision_mismatch'
   ELSE 'allowed' END
  FROM public.projects p LEFT JOIN public.ax_project_order_intents i ON i.project_id=p.id
  WHERE p.id=p_project_id
 ),'not_a_project_participant');
$fn$;
REVOKE ALL ON FUNCTION public.ax_authorize_paid_revision_download(text,uuid,uuid,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.ax_authorize_paid_revision_download(text,uuid,uuid,text) TO service_role;

-- Exercise exact SQL on isolated temporary tables. No real payments or messages are changed.
CREATE TEMP TABLE ax_dl_p(id text,creator_id uuid,freelancer_id uuid,status text,paid boolean) ON COMMIT DROP;
CREATE TEMP TABLE ax_dl_i(id uuid,project_id text,creator_id uuid,freelancer_id uuid,state text,provider_order_id text,amount_paise bigint,currency text,ax_final_message_id uuid,ax_final_file_key text) ON COMMIT DROP;
CREATE TEMP TABLE ax_dl_v(project_id text,intent_id uuid,verified_at timestamptz,provider_order_id text,amount_paise bigint,currency text) ON COMMIT DROP;
CREATE TEMP TABLE ax_dl_h(intent_id uuid,active boolean) ON COMMIT DROP;
CREATE TEMP TABLE ax_dl_m(id uuid,file_url text,sender_id uuid,receiver_id uuid) ON COMMIT DROP;
DO $test$
DECLARE c uuid:=gen_random_uuid(); f uuid:=gen_random_uuid(); i uuid:=gen_random_uuid(); m uuid:=gen_random_uuid(); other uuid:=gen_random_uuid(); def text; t record; got text;
BEGIN
 SELECT pg_get_functiondef('public.ax_authorize_paid_revision_download(text,uuid,uuid,text)'::regprocedure) INTO def;
 def:=replace(def,'public.ax_authorize_paid_revision_download','pg_temp.ax_authorize_paid_revision_download');
 def:=replace(def,'public.projects','pg_temp.ax_dl_p');
 def:=replace(def,'public.ax_project_order_intents','pg_temp.ax_dl_i');
 def:=replace(def,'public.ax_project_payment_proofs','pg_temp.ax_dl_v');
 def:=replace(def,'public.ax_project_payment_holds','pg_temp.ax_dl_h');
 def:=replace(def,'public.messages','pg_temp.ax_dl_m');
 EXECUTE def;
 INSERT INTO pg_temp.ax_dl_p VALUES('p',c,f,'ongoing',true);
 INSERT INTO pg_temp.ax_dl_i VALUES(i,'p',c,f,'verified','order_test',100,'INR',m,'final/a');
 INSERT INTO pg_temp.ax_dl_v VALUES('p',i,now(),'order_test',100,'INR');
 INSERT INTO pg_temp.ax_dl_m VALUES(m,'final/a',f,c);
 FOR t IN SELECT * FROM (VALUES
 ('matching','p',c,m,'final/a','allowed'),
 ('wrong message','p',c,other,'final/a','paid_revision_mismatch'),
 ('wrong key','p',c,m,'final/b','paid_revision_mismatch'),
 ('outsider','p',other,m,'final/a','not_a_project_participant'),
 ('editor','p',f,m,'final/a','not_a_project_participant'),
 ('missing project','other',c,m,'final/a','not_a_project_participant'),
 ('null key','p',c,m,NULL::text,'not_a_project_participant')
 ) AS cases(label,pid,actor,mid,key,want)
 LOOP
  got:=pg_temp.ax_authorize_paid_revision_download(t.pid,t.actor,t.mid,t.key);
  IF got IS DISTINCT FROM t.want THEN RAISE EXCEPTION 'Download regression: % (%)',t.label,got; END IF;
 END LOOP;
 INSERT INTO pg_temp.ax_dl_h VALUES(i,true);
 IF pg_temp.ax_authorize_paid_revision_download('p',c,m,'final/a')<>'payment_held' THEN RAISE EXCEPTION 'Hold bypass'; END IF;
 UPDATE pg_temp.ax_dl_h SET active=false;
 UPDATE pg_temp.ax_dl_p SET paid=false;
 IF pg_temp.ax_authorize_paid_revision_download('p',c,m,'final/a')<>'payment_required' THEN RAISE EXCEPTION 'Unpaid bypass'; END IF;
 UPDATE pg_temp.ax_dl_p SET paid=true;
 UPDATE pg_temp.ax_dl_i SET state='ready';
 IF pg_temp.ax_authorize_paid_revision_download('p',c,m,'final/a')<>'payment_required' THEN RAISE EXCEPTION 'Unverified intent bypass'; END IF;
 UPDATE pg_temp.ax_dl_i SET state='verified';
 UPDATE pg_temp.ax_dl_v SET amount_paise=200;
 IF pg_temp.ax_authorize_paid_revision_download('p',c,m,'final/a')<>'payment_required' THEN RAISE EXCEPTION 'Mismatched proof bypass'; END IF;
 UPDATE pg_temp.ax_dl_v SET amount_paise=100,verified_at=NULL;
 IF pg_temp.ax_authorize_paid_revision_download('p',c,m,'final/a')<>'payment_required' THEN RAISE EXCEPTION 'Missing verified timestamp bypass'; END IF;
 UPDATE pg_temp.ax_dl_v SET verified_at=now();
 UPDATE pg_temp.ax_dl_m SET sender_id=other;
 IF pg_temp.ax_authorize_paid_revision_download('p',c,m,'final/a')<>'paid_revision_mismatch' THEN RAISE EXCEPTION 'Changed message bypass'; END IF;
 UPDATE pg_temp.ax_dl_i SET ax_final_message_id=NULL,ax_final_file_key=NULL;
 IF pg_temp.ax_authorize_paid_revision_download('p',c,other,'legacy/old')<>'allowed' THEN RAISE EXCEPTION 'Legacy compatibility regression'; END IF;
 DELETE FROM pg_temp.ax_dl_v;
 IF pg_temp.ax_authorize_paid_revision_download('p',c,other,'legacy/old')<>'payment_required' THEN RAISE EXCEPTION 'Legacy no proof bypass'; END IF;
 IF has_function_privilege('anon','public.ax_authorize_paid_revision_download(text,uuid,uuid,text)','EXECUTE') OR
 has_function_privilege('authenticated','public.ax_authorize_paid_revision_download(text,uuid,uuid,text)','EXECUTE') OR
 NOT has_function_privilege('service_role','public.ax_authorize_paid_revision_download(text,uuid,uuid,text)','EXECUTE')
 THEN RAISE EXCEPTION 'Download RPC grant regression'; END IF;
 DROP FUNCTION pg_temp.ax_authorize_paid_revision_download(text,uuid,uuid,text);
END $test$;
