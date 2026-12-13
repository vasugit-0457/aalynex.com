SET LOCAL lock_timeout='3s';
-- All ordinary admin configuration writes must go through the existing audited RPC.
REVOKE INSERT, UPDATE, DELETE ON public.platform_settings, public.service_commissions, public.subscription_plans, public.managed_editors FROM PUBLIC, anon, authenticated;

-- Protect the final linked super admin even when removal comes through an auth cascade.
CREATE FUNCTION aalynex_private.ax_guard_last_super_admin()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF TG_OP='UPDATE' THEN
  IF NEW.auth_id IS DISTINCT FROM OLD.auth_id THEN
   RAISE EXCEPTION 'Admin account identity is immutable' USING ERRCODE='23514';
  END IF;
  IF NEW.role IS NULL THEN RAISE EXCEPTION 'Admin role required' USING ERRCODE='23514'; END IF;
 END IF;
 IF OLD.role='super_admin' AND OLD.auth_id IS NOT NULL THEN
  IF TG_OP='DELETE' OR NEW.role IS DISTINCT FROM 'super_admin' THEN
   PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('ax-admin-role-change',0));
   IF NOT EXISTS(SELECT 1 FROM public.admin_users a WHERE a.id<>OLD.id AND a.auth_id IS NOT NULL AND a.role='super_admin') THEN
    RAISE EXCEPTION 'Cannot remove the last linked super admin' USING ERRCODE='23514';
   END IF;
  END IF;
 END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION aalynex_private.ax_guard_last_super_admin() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER ax_guard_last_super_admin_trg BEFORE DELETE OR UPDATE OF role,auth_id ON public.admin_users FOR EACH ROW EXECUTE FUNCTION aalynex_private.ax_guard_last_super_admin();

-- Serialize permission lookup with the existing role-change lock so a waiting
-- administrative mutation rechecks its actor's current role after the lock.
CREATE OR REPLACE FUNCTION public.ax_admin_write(p_resource text, p_operation text, p_match text DEFAULT NULL::text, p_field text DEFAULT 'id'::text, p jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE a public.admin_users; r jsonb; mid uuid; rate0 numeric; plan0 uuid; token text; n integer; managed_code text; BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('ax-admin-role-change',0));
 SELECT * INTO a FROM public.admin_users WHERE auth_id=auth.uid(); IF NOT FOUND OR coalesce(a.role,'') NOT IN ('super_admin','finance_admin','marketing_admin','support_admin') THEN RAISE EXCEPTION 'Admin access required'; END IF;
 IF p_resource='admin_users' AND p_operation='update' THEN
  IF p_match<>a.id::text AND a.role<>'super_admin' THEN RAISE EXCEPTION 'Not allowed'; END IF;
  IF p ? 'role' THEN
   IF a.role<>'super_admin' OR coalesce(p->>'role','') NOT IN ('super_admin','finance_admin','marketing_admin','support_admin') THEN RAISE EXCEPTION 'Super admin required'; END IF;
   PERFORM pg_advisory_xact_lock(hashtextextended('ax-admin-role-change',0));
   IF NOT EXISTS (SELECT 1 FROM public.admin_users WHERE auth_id=auth.uid() AND role='super_admin') THEN RAISE EXCEPTION 'Super admin required'; END IF;
   IF p->>'role'<>'super_admin' AND EXISTS (SELECT 1 FROM public.admin_users WHERE id::text=p_match AND role='super_admin') AND (SELECT count(*) FROM public.admin_users WHERE role='super_admin')<=1 THEN RAISE EXCEPTION 'Cannot remove the last super admin'; END IF;
   UPDATE public.admin_users SET role=p->>'role',position=initcap(replace(p->>'role','_',' ')) WHERE id=p_match::uuid RETURNING to_jsonb(admin_users.*) INTO r;
  ELSE UPDATE public.admin_users SET name=coalesce(nullif(trim(p->>'name'),''),name),phone=coalesce(p->>'phone',phone) WHERE id=p_match::uuid RETURNING to_jsonb(admin_users.*) INTO r; END IF;
 ELSIF p_resource='marketing_notes' THEN
  IF a.role NOT IN ('super_admin','marketing_admin') THEN RAISE EXCEPTION 'Marketing access required'; END IF;
  IF p_operation='insert' THEN
   IF length(trim(coalesce(p->>'title','')))=0 THEN RAISE EXCEPTION 'Title required'; END IF;
   INSERT INTO public.marketing_notes(title,body,created_by,created_by_name) VALUES(p->>'title',p->>'body',auth.uid(),a.name) RETURNING to_jsonb(marketing_notes.*) INTO r;
  ELSIF p_operation='update' AND a.role='super_admin' THEN UPDATE public.marketing_notes SET seen_by_super=true WHERE id=p_match::uuid RETURNING to_jsonb(marketing_notes.*) INTO r;
  ELSE RAISE EXCEPTION 'Not allowed'; END IF;
 ELSIF p_resource='disputes' THEN
  IF a.role NOT IN ('super_admin','support_admin') OR p_operation IS DISTINCT FROM 'update' OR coalesce(p->>'status','') NOT IN ('resolved','dismissed') THEN RAISE EXCEPTION 'Not allowed'; END IF;
  UPDATE public.disputes SET status=p->>'status',resolved_at=now(),resolved_by=a.id WHERE id=p_match::uuid RETURNING to_jsonb(disputes.*) INTO r;
 ELSE
  IF a.role<>'super_admin' THEN RAISE EXCEPTION 'Super admin required'; END IF;
  CASE p_resource
  WHEN 'platform_settings' THEN
   IF p_operation IS DISTINCT FROM 'update' OR p_field IS DISTINCT FROM 'key' OR p_match IS DISTINCT FROM 'commission_rate' THEN RAISE EXCEPTION 'Unsupported setting'; END IF;
   rate0:=(p->>'value')::numeric; IF rate0<0 OR rate0>100 OR rate0 IS NULL THEN RAISE EXCEPTION 'Rate must be 0–100'; END IF;
   INSERT INTO public.platform_settings(key,value,updated_by,updated_at) VALUES('commission_rate',rate0::text,a.id,now()) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_by=a.id,updated_at=now() RETURNING to_jsonb(platform_settings.*) INTO r;
  WHEN 'service_commissions' THEN
   IF p ? 'commission_rate' AND ((p->>'commission_rate')::numeric<0 OR (p->>'commission_rate')::numeric>100) THEN RAISE EXCEPTION 'Rate must be 0–100'; END IF;
   IF p_operation='insert' THEN INSERT INTO public.service_commissions(service_key,service_label,commission_rate,updated_by,updated_at) VALUES(p->>'service_key',p->>'service_label',(p->>'commission_rate')::numeric,a.id,now()) RETURNING to_jsonb(service_commissions.*) INTO r;
   ELSIF p_operation='update' THEN UPDATE public.service_commissions SET commission_rate=coalesce((p->>'commission_rate')::numeric,commission_rate),is_active=coalesce((p->>'is_active')::boolean,is_active),updated_by=a.id,updated_at=now() WHERE id=p_match::uuid RETURNING to_jsonb(service_commissions.*) INTO r;
   ELSE RAISE EXCEPTION 'Not allowed'; END IF;
  WHEN 'subscription_plans' THEN
   IF (p ? 'price' AND (p->>'price')::numeric<0) OR (p ? 'trial_days' AND (p->>'trial_days')::int<0) THEN RAISE EXCEPTION 'Nonnegative price/trial required'; END IF;
   IF p_operation='insert' THEN
    IF p->>'interval' NOT IN ('month','year','one_time') THEN RAISE EXCEPTION 'Invalid interval'; END IF;
    INSERT INTO public.subscription_plans(plan_key,name,description,price,interval,trial_days) VALUES(p->>'plan_key',p->>'name',p->>'description',(p->>'price')::numeric,p->>'interval',coalesce((p->>'trial_days')::int,0)) RETURNING to_jsonb(subscription_plans.*) INTO r;
   ELSIF p_operation='update' THEN UPDATE public.subscription_plans SET price=coalesce((p->>'price')::numeric,price),trial_days=coalesce((p->>'trial_days')::int,trial_days),is_active=coalesce((p->>'is_active')::boolean,is_active),updated_at=now() WHERE id=p_match::uuid RETURNING to_jsonb(subscription_plans.*) INTO r;
   ELSE RAISE EXCEPTION 'Not allowed'; END IF;
  WHEN 'managed_editors' THEN
   IF p_operation='insert' THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('ax-managed-id',0)); SELECT count(*)+1 INTO n FROM public.managed_editors;
    LOOP managed_code:='AX-ME-'||lpad(n::text,greatest(4,length(n::text)),'0'); EXIT WHEN NOT EXISTS(SELECT 1 FROM public.managed_editors WHERE unique_id=managed_code); n:=n+1; END LOOP;
    IF NOT EXISTS(SELECT 1 FROM public.profiles WHERE id=(p->>'freelancer_id')::uuid AND role='freelancer') THEN RAISE EXCEPTION 'Choose a freelancer'; END IF;
    INSERT INTO public.managed_editors(freelancer_id,unique_id,promoted_by,notes) VALUES((p->>'freelancer_id')::uuid,managed_code,a.id,'Promoted by '||a.name) RETURNING to_jsonb(managed_editors.*) INTO r;
   ELSIF p_operation='delete' THEN DELETE FROM public.managed_editors WHERE id=p_match::uuid RETURNING to_jsonb(managed_editors.*) INTO r;
   ELSE RAISE EXCEPTION 'Not allowed'; END IF;
  WHEN 'admin_invite_codes' THEN
   IF p_operation IS DISTINCT FROM 'insert' THEN RAISE EXCEPTION 'Not allowed'; END IF;
   token:='AXA-'||upper(replace(gen_random_uuid()::text,'-',''));
   INSERT INTO public.admin_invite_codes(code,expires_at) VALUES(token,now()+interval '7 days') RETURNING to_jsonb(admin_invite_codes.*) INTO r;
  WHEN 'free_premium' THEN
   IF p_operation='grant' THEN
    n:=(p->>'months')::int; IF n IS NULL OR n NOT IN (1,6,12,120) THEN RAISE EXCEPTION 'Invalid grant duration'; END IF;
    SELECT id INTO plan0 FROM public.subscription_plans WHERE plan_key='aalynex_premium'; IF plan0 IS NULL THEN RAISE EXCEPTION 'Premium plan not found'; END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('ax-premium-'||p_match,0));
    SELECT id INTO mid FROM public.subscriptions WHERE user_id=p_match::uuid AND plan_id=plan0 AND razorpay_subscription_id IS NULL AND autopay=false ORDER BY created_at DESC LIMIT 1 FOR UPDATE;
    IF mid IS NULL THEN INSERT INTO public.subscriptions(user_id,plan_id,status,autopay,current_period_start,current_period_end) VALUES(p_match::uuid,plan0,'active',false,now(),now()+make_interval(months=>n)) RETURNING to_jsonb(subscriptions.*) INTO r;
    ELSE UPDATE public.subscriptions SET status='active',cancelled_at=NULL,current_period_start=now(),current_period_end=now()+make_interval(months=>n),updated_at=now() WHERE id=mid RETURNING to_jsonb(subscriptions.*) INTO r; END IF;
   ELSIF p_operation='revoke' THEN
    WITH changed AS (UPDATE public.subscriptions SET status='cancelled',cancelled_at=now(),updated_at=now() WHERE user_id=p_match::uuid AND razorpay_subscription_id IS NULL AND autopay=false AND plan_id IN(SELECT id FROM public.subscription_plans WHERE plan_key='aalynex_premium') RETURNING *) SELECT coalesce(jsonb_agg(to_jsonb(changed)),'[]') INTO r FROM changed;
   ELSE RAISE EXCEPTION 'Not allowed'; END IF;
  ELSE RAISE EXCEPTION 'Unsupported admin mutation'; END CASE;
 END IF;
 IF r IS NULL THEN RAISE EXCEPTION 'Record not found or no changes applied'; END IF;
 INSERT INTO public.ax_admin_audit(actor_user_id,resource,operation,record_id,details) VALUES(auth.uid(),p_resource,p_operation,p_match,p-'phone'); RETURN r;
END $function$
;
