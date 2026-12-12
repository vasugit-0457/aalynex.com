CREATE FUNCTION public.ax_my_project_earnings()
RETURNS TABLE(project_id text, earning_status text, net_rupees integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $fn$
 WITH base AS (
 SELECT p.id,p.status,p.paid,p.budget,
   v.n,v.amount,v.net,v.fee,v.currency,v.release_status,v.participants_ok,
   m.n AS payout_n,m.matches AS payout_matches,
   i.n AS intent_n,i.matches AS intent_matches,i.held
 FROM public.projects p
 CROSS JOIN LATERAL (
  SELECT count(*) n,min(x.amount) amount,min(x.freelancer_amount) net,min(x.platform_fee) fee,
   min(x.currency) currency,min(x.release_status) release_status,
   bool_and(x.creator_id IS NOT DISTINCT FROM p.creator_id AND x.freelancer_id IS NOT DISTINCT FROM p.freelancer_id) participants_ok
  FROM public.payments x WHERE x.project_id=p.id AND x.status IN ('paid','captured','succeeded')
 ) v
 CROSS JOIN LATERAL (
  SELECT count(*) n,count(*) FILTER(WHERE x.freelancer_id=p.freelancer_id AND x.amount=v.net) matches
  FROM public.manual_payouts x WHERE x.project_id=p.id AND x.status='paid'
 ) m
 CROSS JOIN LATERAL (
  SELECT count(*) n,count(*) FILTER(WHERE x.state='verified' AND x.creator_id=p.creator_id AND x.freelancer_id=p.freelancer_id
   AND x.budget_rupees=v.amount AND x.freelancer_rupees=v.net AND x.platform_rupees=v.fee AND x.currency='INR'
   AND EXISTS(SELECT 1 FROM public.ax_project_payment_proofs z WHERE z.intent_id=x.id AND z.project_id=p.id
    AND z.verified_at IS NOT NULL AND z.provider_order_id=x.provider_order_id AND z.amount_paise=x.amount_paise AND z.currency=x.currency)) matches,
   coalesce(bool_or(EXISTS(SELECT 1 FROM public.ax_project_payment_holds h WHERE h.intent_id=x.id AND h.active IS TRUE)),false) held
  FROM public.ax_project_order_intents x WHERE x.project_id=p.id
 ) i
 WHERE auth.uid() IS NOT NULL AND p.freelancer_id=auth.uid()
 AND EXISTS(SELECT 1 FROM public.profiles u WHERE u.id=auth.uid() AND u.role='freelancer')
 ), classified AS (
 SELECT id,net,CASE
  WHEN held THEN 'held'
  WHEN paid IS NOT TRUE AND n=0 AND payout_n=0 THEN CASE WHEN status='cancelled' THEN 'cancelled' ELSE 'awaiting_payment' END
  WHEN paid IS DISTINCT FROM true OR status IS DISTINCT FROM 'completed' OR n<>1 OR participants_ok IS DISTINCT FROM true
   OR amount IS DISTINCT FROM budget OR amount IS NULL OR amount<=0 OR currency IS DISTINCT FROM 'INR'
   OR net IS NULL OR fee IS NULL OR net<0 OR fee<0 OR net::bigint+fee::bigint<>amount
   OR (intent_n<>0 AND (intent_n<>1 OR intent_matches<>1)) THEN 'reconcile'
  WHEN release_status='released' AND payout_n=1 AND payout_matches=1 THEN 'received'
  WHEN release_status='pending' AND payout_n=0 THEN 'pending_payout'
  ELSE 'reconcile' END AS state
 FROM base
 )
 SELECT id,state,CASE WHEN state IN ('received','pending_payout') THEN net ELSE NULL END FROM classified
$fn$;
REVOKE ALL ON FUNCTION public.ax_my_project_earnings() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.ax_my_project_earnings() TO authenticated;
CREATE TEMP TABLE ax_e_p(id text, status text,paid boolean,budget integer,creator_id uuid,freelancer_id uuid) ON COMMIT DROP;
CREATE TEMP TABLE ax_e_v(project_id text,status text,amount integer,freelancer_amount integer,platform_fee integer,currency text,release_status text,creator_id uuid,freelancer_id uuid) ON COMMIT DROP;
CREATE TEMP TABLE ax_e_m(project_id text,status text,amount numeric,freelancer_id uuid) ON COMMIT DROP;
CREATE TEMP TABLE ax_e_i(id uuid,project_id text,state text,creator_id uuid,freelancer_id uuid,budget_rupees integer,freelancer_rupees integer,platform_rupees integer,currency text,provider_order_id text,amount_paise bigint) ON COMMIT DROP;
CREATE TEMP TABLE ax_e_z(intent_id uuid,project_id text,verified_at timestamptz,provider_order_id text,amount_paise bigint,currency text) ON COMMIT DROP;
CREATE TEMP TABLE ax_e_h(intent_id uuid,active boolean) ON COMMIT DROP;
CREATE TEMP TABLE ax_e_u(id uuid,role text) ON COMMIT DROP;
DO $test$
DECLARE c uuid:=gen_random_uuid(); f uuid:=gen_random_uuid(); o uuid:=gen_random_uuid(); i uuid:=gen_random_uuid(); j uuid:=gen_random_uuid(); def text; t record; got record;
 old_claims text:=current_setting('request.jwt.claims',true); old_sub text:=current_setting('request.jwt.claim.sub',true);
BEGIN
 SELECT pg_get_functiondef('public.ax_my_project_earnings()'::regprocedure) INTO def;
 def:=replace(def,'public.ax_my_project_earnings','pg_temp.ax_my_project_earnings');
 def:=replace(def,'public.projects','pg_temp.ax_e_p');
 def:=replace(def,'public.payments','pg_temp.ax_e_v');
 def:=replace(def,'public.manual_payouts','pg_temp.ax_e_m');
 def:=replace(def,'public.ax_project_order_intents','pg_temp.ax_e_i');
 def:=replace(def,'public.ax_project_payment_proofs','pg_temp.ax_e_z');
 def:=replace(def,'public.ax_project_payment_holds','pg_temp.ax_e_h');
 def:=replace(def,'public.profiles','pg_temp.ax_e_u');
 EXECUTE def;
 INSERT INTO pg_temp.ax_e_u VALUES(f,'freelancer'),(o,'freelancer'),(c,'creator');
 INSERT INTO pg_temp.ax_e_p SELECT k,'completed',true,100,c,f FROM unnest(ARRAY['pending','received','bad_split','duplicate','missing','released_no_payout','wrong_payout','verified','held','no_proof','wrong_participant','pending_with_payout']) k;
 INSERT INTO pg_temp.ax_e_p VALUES('unpaid','ongoing',false,100,c,f),('cancelled','cancelled',false,100,c,f),('other','completed',true,100,c,o);
 INSERT INTO pg_temp.ax_e_v SELECT id,'paid',100,85,15,'INR','pending',c,f FROM pg_temp.ax_e_p WHERE id NOT IN ('missing','unpaid','cancelled','other');
 UPDATE pg_temp.ax_e_v SET freelancer_amount=100 WHERE project_id='bad_split';
 INSERT INTO pg_temp.ax_e_v SELECT * FROM pg_temp.ax_e_v WHERE project_id='duplicate';
 UPDATE pg_temp.ax_e_v SET release_status='released' WHERE project_id IN ('received','released_no_payout','wrong_payout');
 UPDATE pg_temp.ax_e_v SET freelancer_id=o WHERE project_id='wrong_participant';
 INSERT INTO pg_temp.ax_e_m VALUES('received','paid',85,f),('wrong_payout','paid',80,f),('pending_with_payout','paid',85,f);
 INSERT INTO pg_temp.ax_e_i VALUES(i,'verified','verified',c,f,100,85,15,'INR','ord',10300),(j,'held','verified',c,f,100,85,15,'INR','ord2',10300),(gen_random_uuid(),'no_proof','verified',c,f,100,85,15,'INR','ord3',10300);
 INSERT INTO pg_temp.ax_e_z VALUES(i,'verified',now(),'ord',10300,'INR');
 INSERT INTO pg_temp.ax_e_h VALUES(j,true);
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',f,'role','authenticated')::text,true);
 PERFORM set_config('request.jwt.claim.sub',f::text,true);
 FOR t IN SELECT * FROM (VALUES ('pending','pending_payout',85),('received','received',85),('bad_split','reconcile',NULL::integer),('duplicate','reconcile',NULL),('missing','reconcile',NULL),('released_no_payout','reconcile',NULL),('wrong_payout','reconcile',NULL),('verified','pending_payout',85),('held','held',NULL),('no_proof','reconcile',NULL),('wrong_participant','reconcile',NULL),('pending_with_payout','reconcile',NULL),('unpaid','awaiting_payment',NULL),('cancelled','cancelled',NULL)) a(pid,want,net) LOOP
  SELECT * INTO got FROM pg_temp.ax_my_project_earnings() WHERE project_id=t.pid;
  IF NOT FOUND OR got.earning_status IS DISTINCT FROM t.want OR got.net_rupees IS DISTINCT FROM t.net THEN RAISE EXCEPTION 'Earnings regression: %',t.pid; END IF;
 END LOOP;
 IF (SELECT count(*) FROM pg_temp.ax_my_project_earnings())<>14 OR EXISTS(SELECT 1 FROM pg_temp.ax_my_project_earnings() WHERE project_id='other') THEN RAISE EXCEPTION 'Earnings privacy regression'; END IF;
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',c,'role','authenticated')::text,true);
 PERFORM set_config('request.jwt.claim.sub',c::text,true);
 IF EXISTS(SELECT 1 FROM pg_temp.ax_my_project_earnings()) THEN RAISE EXCEPTION 'Creator earnings access regression'; END IF;
 IF has_function_privilege('anon','public.ax_my_project_earnings()','EXECUTE') OR NOT has_function_privilege('authenticated','public.ax_my_project_earnings()','EXECUTE') THEN RAISE EXCEPTION 'Earnings ACL regression'; END IF;
 PERFORM set_config('request.jwt.claims',coalesce(old_claims,''),true);
 PERFORM set_config('request.jwt.claim.sub',coalesce(old_sub,''),true);
 DROP FUNCTION pg_temp.ax_my_project_earnings();
END $test$;
