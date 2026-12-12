SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='30s';
CREATE UNIQUE INDEX ax_manual_payout_one_paid_per_project ON public.manual_payouts(project_id) WHERE status='paid' AND project_id IS NOT NULL;

CREATE FUNCTION aalynex_private.ax_payout_evidence_valid(p_project text,p_payment uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $fn$
 SELECT EXISTS(
 SELECT 1 FROM public.projects p JOIN public.payments v ON v.project_id=p.id
 WHERE p.id=p_project AND v.id=p_payment
 AND p.status='completed' AND p.paid IS TRUE AND p.freelancer_id IS NOT NULL
 AND v.status IN ('paid','captured','succeeded') AND v.release_status='pending'
 AND v.creator_id=p.creator_id AND v.freelancer_id=p.freelancer_id
 AND v.currency='INR' AND v.amount>0 AND v.amount=p.budget
 AND v.freelancer_amount>0 AND v.platform_fee>=0
 AND v.freelancer_amount::bigint+v.platform_fee::bigint=v.amount
 AND NOT EXISTS(SELECT 1 FROM public.ax_project_order_intents i JOIN public.ax_project_payment_holds h ON h.intent_id=i.id WHERE i.project_id=p.id AND h.active IS TRUE)
 AND (
  NOT EXISTS(SELECT 1 FROM public.ax_project_order_intents i WHERE i.project_id=p.id)
  OR (
   (SELECT count(*) FROM public.ax_project_order_intents i WHERE i.project_id=p.id)=1
   AND EXISTS(SELECT 1 FROM public.ax_project_order_intents i JOIN public.ax_project_payment_proofs z ON z.intent_id=i.id
    WHERE i.project_id=p.id AND i.state='verified' AND i.creator_id=p.creator_id AND i.freelancer_id=p.freelancer_id
    AND i.budget_rupees=v.amount AND i.freelancer_rupees=v.freelancer_amount AND i.platform_rupees=v.platform_fee
    AND i.currency=v.currency AND z.project_id=p.id AND z.payment_row_id=v.id AND z.verified_at IS NOT NULL
    AND z.provider_order_id=i.provider_order_id AND z.provider_order_id=v.razorpay_order_id
    AND z.provider_payment_id=v.razorpay_payment_id AND z.amount_paise=i.amount_paise AND z.currency=i.currency)
  )
 )
 );
$fn$;
REVOKE ALL ON FUNCTION aalynex_private.ax_payout_evidence_valid(text,uuid) FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION public.ax_record_manual_payout(p_project text, p_amount numeric, p_method text, p_reference text, p_proof_path text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE pr public.projects; pay public.payments; net0 numeric; fee0 numeric; rate0 numeric; result0 jsonb; BEGIN
 IF coalesce(public.ax_console_role(),'') NOT IN ('super_admin','finance_admin') THEN RAISE EXCEPTION 'Finance access required'; END IF;
 IF p_method IS NULL OR p_method NOT IN ('upi','bank') OR length(trim(coalesce(p_reference,'')))<3 THEN RAISE EXCEPTION 'Transfer method and transaction reference required'; END IF;
 SELECT * INTO pr FROM public.projects WHERE id=p_project FOR UPDATE;
 IF NOT FOUND OR pr.status<>'completed' OR pr.paid IS NOT TRUE OR pr.freelancer_id IS NULL THEN RAISE EXCEPTION 'Completed, client-paid project with an assigned editor required'; END IF;
 IF EXISTS(SELECT 1 FROM public.manual_payouts WHERE project_id=p_project AND status='paid') THEN RAISE EXCEPTION 'A paid payout already exists for this project'; END IF;
 IF (SELECT count(*) FROM public.payments WHERE project_id=p_project AND status IN ('paid','captured','succeeded'))<>1 THEN RAISE EXCEPTION 'Exactly one successful payment record required; reconcile this project first'; END IF;
 SELECT * INTO pay FROM public.payments WHERE project_id=p_project AND status IN ('paid','captured','succeeded') FOR UPDATE;
 IF pay.release_status IS DISTINCT FROM 'pending' THEN RAISE EXCEPTION 'Payment release status requires reconciliation'; END IF;
 IF NOT aalynex_private.ax_payout_evidence_valid(pr.id,pay.id) THEN RAISE EXCEPTION 'Payment evidence, stored commission split or hold requires reconciliation before payout'; END IF;
 fee0:=pay.platform_fee; net0:=pay.freelancer_amount;
 IF p_amount IS NULL OR p_amount<>net0 OR p_amount<=0 THEN RAISE EXCEPTION 'Amount must equal the reconciled editor entitlement (%)',net0; END IF;
 IF p_proof_path IS NOT NULL AND (NOT starts_with(p_proof_path,p_project||'/') OR p_proof_path LIKE '%..%' OR p_proof_path LIKE '%://%') THEN RAISE EXCEPTION 'Invalid proof path'; END IF;
 IF coalesce(public.ax_console_role(),'') NOT IN ('super_admin','finance_admin') THEN RAISE EXCEPTION 'Finance access required'; END IF;
 INSERT INTO public.manual_payouts(freelancer_id,project_id,amount,method,proof_url,status,notes,paid_by,paid_at) VALUES(pr.freelancer_id,pr.id,net0,p_method,p_proof_path,'paid',trim(p_reference),auth.uid(),now()) RETURNING to_jsonb(manual_payouts.*) INTO result0;
 UPDATE public.payments SET platform_fee=fee0,freelancer_amount=net0,release_status='released',released_by=(SELECT id FROM public.admin_users WHERE auth_id=auth.uid()),released_at=now() WHERE id=pay.id;
 INSERT INTO public.ax_admin_audit(actor_user_id,resource,operation,record_id,details) VALUES(auth.uid(),'manual_payouts','record_external_transfer',result0->>'id',jsonb_build_object('project_id',p_project,'amount',net0,'method',p_method));
 RETURN result0;
END $function$
;

-- Verify exact helper logic in isolated temporary relations; no real transfers.
CREATE TEMP TABLE ax_ps_p(id text, status text,paid boolean,budget integer,creator_id uuid,freelancer_id uuid) ON COMMIT DROP;
CREATE TEMP TABLE ax_ps_v(id uuid,project_id text,status text,release_status text,amount integer,freelancer_amount integer,platform_fee integer,currency text,creator_id uuid,freelancer_id uuid,razorpay_order_id text,razorpay_payment_id text) ON COMMIT DROP;
CREATE TEMP TABLE ax_ps_i(id uuid,project_id text,state text,creator_id uuid,freelancer_id uuid,budget_rupees integer,freelancer_rupees integer,platform_rupees integer,currency text,provider_order_id text,amount_paise bigint) ON COMMIT DROP;
CREATE TEMP TABLE ax_ps_z(intent_id uuid,project_id text,payment_row_id uuid,verified_at timestamptz,provider_order_id text,provider_payment_id text,amount_paise bigint,currency text) ON COMMIT DROP;
CREATE TEMP TABLE ax_ps_h(intent_id uuid,active boolean) ON COMMIT DROP;
CREATE TEMP TABLE ax_ps_m(project_id text,status text) ON COMMIT DROP;
DO $test$
DECLARE c uuid:=gen_random_uuid(); f uuid:=gen_random_uuid(); x uuid:=gen_random_uuid(); v uuid:=gen_random_uuid(); i uuid:=gen_random_uuid(); def text; denied boolean;
BEGIN
 SELECT pg_get_functiondef('aalynex_private.ax_payout_evidence_valid(text,uuid)'::regprocedure) INTO def;
 def:=replace(def,'aalynex_private.ax_payout_evidence_valid','pg_temp.ax_payout_evidence_valid');
 def:=replace(def,'public.projects','pg_temp.ax_ps_p');
 def:=replace(def,'public.payments','pg_temp.ax_ps_v');
 def:=replace(def,'public.ax_project_order_intents','pg_temp.ax_ps_i');
 def:=replace(def,'public.ax_project_payment_proofs','pg_temp.ax_ps_z');
 def:=replace(def,'public.ax_project_payment_holds','pg_temp.ax_ps_h');
 EXECUTE def;
 INSERT INTO pg_temp.ax_ps_p VALUES('p','completed',true,100,c,f);
 INSERT INTO pg_temp.ax_ps_v VALUES(v,'p','paid','pending',100,85,15,'INR',c,f,'order','payment');
 IF NOT pg_temp.ax_payout_evidence_valid('p',v) THEN RAISE EXCEPTION 'Valid legacy split regression'; END IF;
 UPDATE pg_temp.ax_ps_v SET freelancer_amount=100;
 IF pg_temp.ax_payout_evidence_valid('p',v) THEN RAISE EXCEPTION 'Invalid split accepted'; END IF;
 UPDATE pg_temp.ax_ps_v SET freelancer_amount=85,creator_id=x;
 IF pg_temp.ax_payout_evidence_valid('p',v) THEN RAISE EXCEPTION 'Wrong creator accepted'; END IF;
 UPDATE pg_temp.ax_ps_v SET creator_id=c,freelancer_id=NULL;
 IF pg_temp.ax_payout_evidence_valid('p',v) THEN RAISE EXCEPTION 'Null freelancer accepted'; END IF;
 UPDATE pg_temp.ax_ps_v SET freelancer_id=f,currency=NULL;
 IF pg_temp.ax_payout_evidence_valid('p',v) THEN RAISE EXCEPTION 'Null currency accepted'; END IF;
 UPDATE pg_temp.ax_ps_v SET currency='INR',release_status='released';
 IF pg_temp.ax_payout_evidence_valid('p',v) THEN RAISE EXCEPTION 'Released payment accepted'; END IF;
 UPDATE pg_temp.ax_ps_v SET release_status='pending';
 UPDATE pg_temp.ax_ps_p SET paid=false;
 IF pg_temp.ax_payout_evidence_valid('p',v) THEN RAISE EXCEPTION 'Unpaid project accepted'; END IF;
 UPDATE pg_temp.ax_ps_p SET paid=true,budget=200;
 IF pg_temp.ax_payout_evidence_valid('p',v) THEN RAISE EXCEPTION 'Wrong amount accepted'; END IF;
 UPDATE pg_temp.ax_ps_p SET budget=100;
 INSERT INTO pg_temp.ax_ps_i VALUES(i,'p','verified',c,f,100,85,15,'INR','order',10300);
 IF pg_temp.ax_payout_evidence_valid('p',v) THEN RAISE EXCEPTION 'Missing modern proof accepted'; END IF;
 INSERT INTO pg_temp.ax_ps_z VALUES(i,'p',v,now(),'order','payment',10300,'INR');
 IF NOT pg_temp.ax_payout_evidence_valid('p',v) THEN RAISE EXCEPTION 'Matching modern proof rejected'; END IF;
 UPDATE pg_temp.ax_ps_z SET provider_payment_id='wrong';
 IF pg_temp.ax_payout_evidence_valid('p',v) THEN RAISE EXCEPTION 'Wrong payment proof accepted'; END IF;
 UPDATE pg_temp.ax_ps_z SET provider_payment_id='payment',payment_row_id=x;
 IF pg_temp.ax_payout_evidence_valid('p',v) THEN RAISE EXCEPTION 'Wrong payment row accepted'; END IF;
 UPDATE pg_temp.ax_ps_z SET payment_row_id=v;
 INSERT INTO pg_temp.ax_ps_h VALUES(i,true);
 IF pg_temp.ax_payout_evidence_valid('p',v) THEN RAISE EXCEPTION 'Active hold accepted'; END IF;
 UPDATE pg_temp.ax_ps_h SET active=false;
 IF NOT pg_temp.ax_payout_evidence_valid('p',v) THEN RAISE EXCEPTION 'Cleared hold regression'; END IF;
 INSERT INTO pg_temp.ax_ps_i SELECT gen_random_uuid(),project_id,state,creator_id,freelancer_id,budget_rupees,freelancer_rupees,platform_rupees,currency,provider_order_id,amount_paise FROM pg_temp.ax_ps_i;
 IF pg_temp.ax_payout_evidence_valid('p',v) THEN RAISE EXCEPTION 'Duplicate intent accepted'; END IF;
 SELECT pg_get_indexdef('public.ax_manual_payout_one_paid_per_project'::regclass) INTO def;
 def:=replace(def,'public.manual_payouts','pg_temp.ax_ps_m');
 def:=replace(def,'ax_manual_payout_one_paid_per_project','ax_ps_test_unique');
 EXECUTE def;
 INSERT INTO pg_temp.ax_ps_m VALUES('p','pending'),('p','paid'),('q','paid');
 denied:=false;
 BEGIN INSERT INTO pg_temp.ax_ps_m VALUES('p','paid'); EXCEPTION WHEN unique_violation THEN denied:=true; END;
 IF NOT denied THEN RAISE EXCEPTION 'Duplicate payout accepted'; END IF;
 IF has_function_privilege('authenticated','aalynex_private.ax_payout_evidence_valid(text,uuid)','EXECUTE') OR has_function_privilege('anon','aalynex_private.ax_payout_evidence_valid(text,uuid)','EXECUTE') THEN RAISE EXCEPTION 'Helper ACL regression'; END IF;
 DROP FUNCTION pg_temp.ax_payout_evidence_valid(text,uuid);
END $test$;
