-- Verified negotiation offers: new offers get a server-owned identity and state.
-- Historical chat offers have no trustworthy structured response history; resend them.
SET LOCAL lock_timeout = '3s';
CREATE TABLE aalynex_private.ax_negotiation_offers (
  offer_id uuid PRIMARY KEY,
  sequence_no bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
  project_id text NOT NULL,
  creator_id uuid NOT NULL,
  freelancer_id uuid NOT NULL,
  budget integer NOT NULL CHECK (budget > 0),
  deadline date NOT NULL,
  state text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending','accepted','rejected')),
  registered_at timestamptz NOT NULL DEFAULT now(),
  responded_at timestamptz
);
ALTER TABLE aalynex_private.ax_negotiation_offers ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE aalynex_private.ax_negotiation_offers FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON SEQUENCE aalynex_private.ax_negotiation_offers_sequence_no_seq FROM PUBLIC, anon, authenticated, service_role;
CREATE INDEX ax_negotiation_offers_latest_idx ON aalynex_private.ax_negotiation_offers(project_id,sequence_no DESC);

CREATE FUNCTION aalynex_private.ax_parse_negotiation_terms(p_text text)
RETURNS jsonb LANGUAGE plpgsql IMMUTABLE SECURITY INVOKER SET search_path='' AS $fn$
DECLARE parts text[]; amount integer; due date;
BEGIN
  parts:=string_to_array(p_text,'|');
  IF parts[1] IS DISTINCT FROM '[NEGOTIATION_REQ]' OR coalesce(parts[2],'')='' OR
     coalesce(parts[3],'') !~ '^[0-9]{1,10}$' OR coalesce(parts[4],'') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN RETURN NULL; END IF;
  BEGIN amount:=parts[3]::integer; due:=parts[4]::date;
  EXCEPTION WHEN invalid_text_representation OR numeric_value_out_of_range OR datetime_field_overflow OR invalid_datetime_format THEN RETURN NULL; END;
  IF amount<=0 OR NOT isfinite(due) OR to_char(due,'YYYY-MM-DD')<>parts[4] THEN RETURN NULL; END IF;
  RETURN jsonb_build_object('project_id',parts[2],'budget',amount,'deadline',due);
END;
$fn$;
REVOKE ALL ON FUNCTION aalynex_private.ax_parse_negotiation_terms(text) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION aalynex_private.ax_register_negotiation_offer()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $fn$
DECLARE terms jsonb; p public.projects%ROWTYPE;
BEGIN
  IF NEW.sender_id IS DISTINCT FROM auth.uid() OR auth.uid() IS NULL OR NEW.file_url IS NOT NULL THEN RETURN NEW; END IF;
  terms:=aalynex_private.ax_parse_negotiation_terms(NEW.text);
  IF terms IS NULL OR (terms->>'deadline')::date < (now() AT TIME ZONE 'Asia/Kolkata')::date THEN RETURN NEW; END IF;
  SELECT * INTO p FROM public.projects WHERE id=terms->>'project_id' FOR UPDATE;
  IF NOT FOUND OR p.status IS DISTINCT FROM 'ongoing' OR p.paid IS TRUE OR
     p.freelancer_id IS DISTINCT FROM NEW.sender_id OR p.creator_id IS DISTINCT FROM NEW.receiver_id OR
     NOT EXISTS(SELECT 1 FROM public.conversations c WHERE c.id=NEW.conversation_id AND
       ((c.user1_id=p.creator_id AND c.user2_id=p.freelancer_id) OR (c.user2_id=p.creator_id AND c.user1_id=p.freelancer_id))) THEN RETURN NEW; END IF;
  INSERT INTO aalynex_private.ax_negotiation_offers(offer_id,project_id,creator_id,freelancer_id,budget,deadline)
  VALUES(NEW.id,p.id,p.creator_id,p.freelancer_id,(terms->>'budget')::integer,(terms->>'deadline')::date);
  RETURN NEW;
END;
$fn$;
REVOKE ALL ON FUNCTION aalynex_private.ax_register_negotiation_offer() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER ax_register_negotiation_offer_trg AFTER INSERT ON public.messages
FOR EACH ROW WHEN (NEW.text LIKE '[NEGOTIATION_REQ]|%') EXECUTE FUNCTION aalynex_private.ax_register_negotiation_offer();

CREATE FUNCTION aalynex_private.ax_respond_negotiation_offer(p_offer_id uuid,p_project_id text,p_action text,p_budget integer,p_deadline date)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $fn$
DECLARE actor uuid:=auth.uid(); p public.projects%ROWTYPE; offer aalynex_private.ax_negotiation_offers%ROWTYPE;
BEGIN
  IF actor IS NULL OR p_action IS NULL OR p_action NOT IN ('accept','reject') THEN RAISE EXCEPTION 'Invalid offer response' USING ERRCODE='42501'; END IF;
  SELECT * INTO p FROM public.projects WHERE id=p_project_id AND creator_id=actor FOR UPDATE;
  IF NOT FOUND OR p.freelancer_id IS NULL THEN RAISE EXCEPTION 'Offer unavailable' USING ERRCODE='42501'; END IF;
  SELECT * INTO offer FROM aalynex_private.ax_negotiation_offers WHERE offer_id=p_offer_id AND project_id=p.id AND creator_id=actor AND freelancer_id=p.freelancer_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Offer unavailable; request a fresh counter-offer' USING ERRCODE='42501'; END IF;
  IF p_action='accept' AND (p_budget IS DISTINCT FROM offer.budget OR p_deadline IS DISTINCT FROM offer.deadline) THEN RAISE EXCEPTION 'Offer terms do not match' USING ERRCODE='22023'; END IF;
  IF offer.state<>'pending' THEN
    IF (p_action='accept' AND offer.state='accepted' AND p.budget IS NOT DISTINCT FROM offer.budget AND p.deadline IS NOT DISTINCT FROM offer.deadline)
       OR (p_action='reject' AND offer.state='rejected') THEN
      RETURN jsonb_build_object('id',p.id,'budget',p.budget,'deadline',p.deadline,'state',offer.state,'already_responded',true);
    END IF;
    RAISE EXCEPTION 'Offer already responded to' USING ERRCODE='22023';
  END IF;
  IF EXISTS(SELECT 1 FROM aalynex_private.ax_negotiation_offers newer WHERE newer.project_id=p.id AND newer.sequence_no>offer.sequence_no) THEN
    RAISE EXCEPTION 'A newer offer exists; use the latest offer' USING ERRCODE='22023';
  END IF;
  IF p.status IS DISTINCT FROM 'ongoing' OR p.paid IS TRUE THEN RAISE EXCEPTION 'Project is no longer available for negotiation' USING ERRCODE='22023'; END IF;
  IF p_action='accept' THEN
    IF offer.deadline < (now() AT TIME ZONE 'Asia/Kolkata')::date THEN RAISE EXCEPTION 'Offer deadline expired' USING ERRCODE='22023'; END IF;
    IF EXISTS(SELECT 1 FROM public.ax_project_order_intents i WHERE i.project_id=p.id) THEN RAISE EXCEPTION 'Payment intent exists; terms are locked' USING ERRCODE='22023'; END IF;
    UPDATE public.projects SET budget=offer.budget,deadline=offer.deadline WHERE id=p.id RETURNING * INTO p;
  END IF;
  UPDATE aalynex_private.ax_negotiation_offers SET state=CASE WHEN p_action='accept' THEN 'accepted' ELSE 'rejected' END,responded_at=now() WHERE offer_id=offer.offer_id RETURNING * INTO offer;
  RETURN jsonb_build_object('id',p.id,'budget',p.budget,'deadline',p.deadline,'state',offer.state,'already_responded',false);
END;
$fn$;
REVOKE ALL ON FUNCTION aalynex_private.ax_respond_negotiation_offer(uuid,text,text,integer,date) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION aalynex_private.ax_respond_negotiation_offer(uuid,text,text,integer,date) TO authenticated;
CREATE FUNCTION public.ax_respond_negotiation_offer(p_offer_id uuid,p_project_id text,p_action text,p_budget integer DEFAULT NULL,p_deadline date DEFAULT NULL)
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $fn$
 SELECT aalynex_private.ax_respond_negotiation_offer(p_offer_id,p_project_id,p_action,p_budget,p_deadline);
$fn$;
REVOKE ALL ON FUNCTION public.ax_respond_negotiation_offer(uuid,text,text,integer,date) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.ax_respond_negotiation_offer(uuid,text,text,integer,date) TO authenticated;

-- Parser and authorization assertions; no live message/project records are written.
DO $test$
DECLARE item text; denied boolean; actor uuid:=gen_random_uuid(); old_claims text:=current_setting('request.jwt.claims',true); old_sub text:=current_setting('request.jwt.claim.sub',true); old_role text:=current_setting('request.jwt.claim.role',true);
BEGIN
  IF aalynex_private.ax_parse_negotiation_terms('[NEGOTIATION_REQ]|example|150|2099-01-01|note')->>'budget' IS DISTINCT FROM '150' THEN RAISE EXCEPTION 'Valid offer parse failed'; END IF;
  FOREACH item IN ARRAY ARRAY['[NEGOTIATION_REQ]|example|0|2099-01-01','[NEGOTIATION_REQ]|example|-1|2099-01-01','[NEGOTIATION_REQ]|example|2147483648|2099-01-01','[NEGOTIATION_REQ]|example|1.5|2099-01-01','[NEGOTIATION_REQ]|example|100|2099-02-30','[NEGOTIATION_REQ]|example|100|infinity','hello','[NEGOTIATION_REQ]||100|2099-01-01'] LOOP
    IF aalynex_private.ax_parse_negotiation_terms(item) IS NOT NULL THEN RAISE EXCEPTION 'Invalid offer accepted'; END IF;
  END LOOP;
  IF has_table_privilege('authenticated','aalynex_private.ax_negotiation_offers','INSERT') OR has_table_privilege('authenticated','aalynex_private.ax_negotiation_offers','UPDATE') OR has_table_privilege('authenticated','aalynex_private.ax_negotiation_offers','SELECT') OR has_function_privilege('anon','public.ax_respond_negotiation_offer(uuid,text,text,integer,date)','EXECUTE') THEN RAISE EXCEPTION 'Unexpected offer privileges'; END IF;
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',actor,'role','authenticated')::text,true);
  PERFORM set_config('request.jwt.claim.sub',actor::text,true);
  PERFORM set_config('request.jwt.claim.role','authenticated',true);
  EXECUTE 'SET LOCAL ROLE authenticated';
  denied:=false;
  BEGIN PERFORM public.ax_respond_negotiation_offer(gen_random_uuid(),'audit-missing-'||actor::text,'accept',100,'2099-01-01');
  EXCEPTION WHEN insufficient_privilege THEN denied:=true; END;
  IF NOT denied THEN RAISE EXCEPTION 'Missing project accepted'; END IF;
  denied:=false;
  BEGIN PERFORM public.ax_respond_negotiation_offer(gen_random_uuid(),'audit-missing-'||actor::text,NULL,NULL,NULL);
  EXCEPTION WHEN insufficient_privilege THEN denied:=true; END;
  IF NOT denied THEN RAISE EXCEPTION 'Null action accepted'; END IF;
  EXECUTE 'RESET ROLE';
  PERFORM set_config('request.jwt.claims',coalesce(old_claims,''),true);
  PERFORM set_config('request.jwt.claim.sub',coalesce(old_sub,''),true);
  PERFORM set_config('request.jwt.claim.role',coalesce(old_role,''),true);
END;
$test$;
