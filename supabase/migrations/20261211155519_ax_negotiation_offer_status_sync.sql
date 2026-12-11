-- Read only exact registered offers for the caller's own conversation.
SET LOCAL lock_timeout = '3s';
CREATE FUNCTION aalynex_private.ax_negotiation_offer_statuses(p_offer_ids uuid[])
RETURNS TABLE(offer_id uuid,state text,can_respond boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $fn$
 SELECT o.offer_id, s.state, (s.state='pending' AND o.creator_id=auth.uid())
 FROM aalynex_private.ax_negotiation_offers o
 JOIN public.messages m ON m.id=o.offer_id AND m.sender_id=o.freelancer_id AND m.receiver_id=o.creator_id
 JOIN public.conversations c ON c.id=m.conversation_id
   AND ((c.user1_id=o.creator_id AND c.user2_id=o.freelancer_id) OR (c.user2_id=o.creator_id AND c.user1_id=o.freelancer_id))
 LEFT JOIN public.projects p ON p.id=o.project_id AND p.creator_id=o.creator_id AND p.freelancer_id=o.freelancer_id
 CROSS JOIN LATERAL (SELECT CASE
   WHEN o.state IN ('accepted','rejected') THEN o.state
   WHEN EXISTS(SELECT 1 FROM aalynex_private.ax_negotiation_offers newer WHERE newer.project_id=o.project_id AND newer.sequence_no>o.sequence_no) THEN 'outdated'
   WHEN p.id IS NULL OR p.status IS DISTINCT FROM 'ongoing' OR p.paid IS TRUE THEN 'unavailable'
   WHEN o.deadline < (now() AT TIME ZONE 'Asia/Kolkata')::date THEN 'expired'
   WHEN EXISTS(SELECT 1 FROM public.ax_project_order_intents i WHERE i.project_id=p.id) THEN 'payment_locked'
   ELSE 'pending' END AS state) s
 WHERE auth.uid() IS NOT NULL AND auth.uid() IN (o.creator_id,o.freelancer_id)
   AND cardinality(p_offer_ids) BETWEEN 1 AND 100 AND o.offer_id=ANY(p_offer_ids);
$fn$;
REVOKE ALL ON FUNCTION aalynex_private.ax_negotiation_offer_statuses(uuid[]) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION aalynex_private.ax_negotiation_offer_statuses(uuid[]) TO authenticated;
CREATE FUNCTION public.ax_negotiation_offer_statuses(p_offer_ids uuid[])
RETURNS TABLE(offer_id uuid,state text,can_respond boolean)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $fn$
 SELECT * FROM aalynex_private.ax_negotiation_offer_statuses(p_offer_ids);
$fn$;
REVOKE ALL ON FUNCTION public.ax_negotiation_offer_statuses(uuid[]) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.ax_negotiation_offer_statuses(uuid[]) TO authenticated;
-- Exercise exact query against synthetic relations, without modifying real messages.
CREATE TEMP TABLE ax_status_o (offer_id uuid,project_id text,creator_id uuid,freelancer_id uuid,budget int,deadline date,state text,sequence_no bigint) ON COMMIT DROP;
CREATE TEMP TABLE ax_status_m(id uuid,sender_id uuid,receiver_id uuid,conversation_id uuid) ON COMMIT DROP;
CREATE TEMP TABLE ax_status_c(id uuid,user1_id uuid,user2_id uuid) ON COMMIT DROP;
CREATE TEMP TABLE ax_status_p(id text,creator_id uuid,freelancer_id uuid,status text,paid boolean) ON COMMIT DROP;
CREATE TEMP TABLE ax_status_i(project_id text) ON COMMIT DROP;
DO $test$
DECLARE c uuid:=gen_random_uuid(); f uuid:=gen_random_uuid(); x uuid:=gen_random_uuid(); conv uuid:=gen_random_uuid(); ids uuid[]:=ARRAY(SELECT gen_random_uuid() FROM generate_series(1,9)); def text; states text[]; n int; total int;
 old_claims text:=current_setting('request.jwt.claims',true); old_sub text:=current_setting('request.jwt.claim.sub',true);
BEGIN
 SELECT pg_get_functiondef('aalynex_private.ax_negotiation_offer_statuses(uuid[])'::regprocedure) INTO def;
 def:=replace(def,'aalynex_private.ax_negotiation_offer_statuses','pg_temp.ax_negotiation_offer_statuses');
 def:=replace(def,'aalynex_private.ax_negotiation_offers','pg_temp.ax_status_o');
 def:=replace(def,'public.messages','pg_temp.ax_status_m');
 def:=replace(def,'public.conversations','pg_temp.ax_status_c');
 def:=replace(def,'public.projects','pg_temp.ax_status_p');
 def:=replace(def,'public.ax_project_order_intents','pg_temp.ax_status_i');
 EXECUTE def;
 INSERT INTO pg_temp.ax_status_c VALUES(conv,c,f);
 INSERT INTO pg_temp.ax_status_o SELECT ids[i],CASE WHEN i=2 THEN 'p1' ELSE 'p'||i END,c,f,100,CASE WHEN i=5 THEN current_date-10 ELSE current_date+10 END,CASE WHEN i=3 THEN 'accepted' WHEN i=4 THEN 'rejected' ELSE 'pending' END,i FROM generate_series(1,9) i;
 INSERT INTO pg_temp.ax_status_m SELECT ids[i],f,c,conv FROM generate_series(1,8) i;
 INSERT INTO pg_temp.ax_status_p SELECT 'p'||i,c,f,CASE WHEN i=6 THEN 'cancelled' ELSE 'ongoing' END,false FROM generate_series(1,7) i;
 INSERT INTO pg_temp.ax_status_i VALUES('p7');
 PERFORM set_config('request.jwt.claim.sub',c::text,true);
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',c,'role','authenticated')::text,true);
 SELECT array_agg(s.state ORDER BY array_position(ids,s.offer_id)),count(*) FILTER(WHERE s.can_respond) INTO states,n FROM pg_temp.ax_negotiation_offer_statuses(ids) s;
 IF states IS DISTINCT FROM ARRAY['outdated','pending','accepted','rejected','expired','unavailable','payment_locked','unavailable'] OR n<>1 THEN RAISE EXCEPTION 'Creator status regression: %, %',states,n; END IF;
 PERFORM set_config('request.jwt.claim.sub',f::text,true);
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',f,'role','authenticated')::text,true);
 SELECT count(*) FILTER(WHERE can_respond),count(*) INTO n,total FROM pg_temp.ax_negotiation_offer_statuses(ids);
 IF n<>0 OR total<>8 THEN RAISE EXCEPTION 'Freelancer status regression'; END IF;
 PERFORM set_config('request.jwt.claim.sub',x::text,true);
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',x,'role','authenticated')::text,true);
 IF EXISTS(SELECT 1 FROM pg_temp.ax_negotiation_offer_statuses(ids)) THEN RAISE EXCEPTION 'Outsider status leak'; END IF;
 PERFORM set_config('request.jwt.claim.sub',c::text,true);
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',c,'role','authenticated')::text,true);
 IF EXISTS(SELECT 1 FROM pg_temp.ax_negotiation_offer_statuses(array_fill(ids[1],ARRAY[101]))) THEN RAISE EXCEPTION 'Batch limit regression'; END IF;
 IF has_function_privilege('anon','public.ax_negotiation_offer_statuses(uuid[])','EXECUTE') OR NOT has_function_privilege('authenticated','public.ax_negotiation_offer_statuses(uuid[])','EXECUTE') THEN RAISE EXCEPTION 'RPC grant regression'; END IF;
 PERFORM set_config('request.jwt.claims',coalesce(old_claims,''),true); PERFORM set_config('request.jwt.claim.sub',coalesce(old_sub,''),true);
 DROP FUNCTION pg_temp.ax_negotiation_offer_statuses(uuid[]);
END $test$;
