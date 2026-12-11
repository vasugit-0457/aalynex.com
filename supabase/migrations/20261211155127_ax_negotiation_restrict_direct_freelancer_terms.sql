-- Negotiation Stage 2: remove direct freelancer term updates; retain creator and delivery paths.
SET LOCAL lock_timeout = '3s';
CREATE OR REPLACE FUNCTION public.ax_guard_project_actor_update()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
DECLARE
  actor uuid := auth.uid();
  old_row jsonb := to_jsonb(OLD);
  new_row jsonb := to_jsonb(NEW);
BEGIN
  -- Preserve verified backend settlement and trusted maintenance.
  IF auth.role() = 'service_role'
     OR (actor IS NULL AND current_user IN ('postgres','supabase_admin')) THEN
    RETURN NEW;
  END IF;
  IF actor IS NULL THEN
    RAISE EXCEPTION 'Project update requires sign-in' USING ERRCODE = '42501';
  END IF;
  -- Preserve existing authorized admin operations and existing settlement guards.
  IF public.is_admin() THEN RETURN NEW; END IF;

  IF OLD.creator_id = actor THEN
    -- Creator controls project brief, agreed terms, invites, publishing and reviews.
    -- Assignment must come from acceptance; retain cancellation and revision reset.
    IF (new_row - ARRAY['title','description','budget','content_type','deadline','priority',
          'raw_shared','invited_freelancers','open_market','market_ready','rating','review',
          'status','edited_uploaded']::text[])
       = (old_row - ARRAY['title','description','budget','content_type','deadline','priority',
          'raw_shared','invited_freelancers','open_market','market_ready','rating','review',
          'status','edited_uploaded']::text[])
       AND (NEW.status IS NOT DISTINCT FROM OLD.status
            OR (OLD.status IN ('open','ongoing') AND NEW.status = 'cancelled'))
       AND (NEW.edited_uploaded IS NOT DISTINCT FROM OLD.edited_uploaded
            OR NEW.edited_uploaded IS FALSE) THEN
      RETURN NEW;
    END IF;
  ELSIF OLD.freelancer_id = actor THEN
    -- Only delivery/revision flag changes are permitted directly.
    -- Negotiated terms must be accepted by the creator via the verified offer RPC.
    IF (new_row - 'edited_uploaded') = (old_row - 'edited_uploaded') THEN
      RETURN NEW;
    END IF;
  ELSIF OLD.status = 'open' AND OLD.freelancer_id IS NULL THEN
    -- Private invitation and atomic Open Market claim: only self-assignment and status.
    IF NEW.freelancer_id = actor AND NEW.status = 'ongoing'
       AND ((OLD.open_market IS TRUE AND OLD.market_ready IS TRUE)
            OR (OLD.open_market IS NOT TRUE AND actor::text = ANY(OLD.invited_freelancers)))
       AND (new_row - ARRAY['freelancer_id','status']::text[])
           = (old_row - ARRAY['freelancer_id','status']::text[]) THEN
      RETURN NEW;
    END IF;
    -- Existing decline RPC can remove only the caller's own invitation.
    IF actor::text = ANY(OLD.invited_freelancers)
       AND NEW.invited_freelancers IS NOT DISTINCT FROM array_remove(OLD.invited_freelancers, actor::text)
       AND (new_row - 'invited_freelancers') = (old_row - 'invited_freelancers') THEN
      RETURN NEW;
    END IF;
  END IF;
  RAISE EXCEPTION 'Project update is not permitted for this participant' USING ERRCODE = '42501';
END;
$function$;

-- Test exact deployed guard on isolated temporary rows under authenticated SQL role.
CREATE TEMP TABLE ax_terms_actor_test ON COMMIT DROP AS SELECT * FROM public.projects WITH NO DATA;
GRANT SELECT,UPDATE ON pg_temp.ax_terms_actor_test TO authenticated;
CREATE TRIGGER ax_terms_actor_test_trg BEFORE UPDATE ON pg_temp.ax_terms_actor_test
FOR EACH ROW EXECUTE FUNCTION public.ax_guard_project_actor_update();
DO $test$
DECLARE
 c uuid:=gen_random_uuid(); f uuid:=gen_random_uuid(); outsider uuid:=gen_random_uuid();
 t record; denied boolean; affected integer;
 old_claims text:=current_setting('request.jwt.claims',true);
 old_sub text:=current_setting('request.jwt.claim.sub',true);
 old_role text:=current_setting('request.jwt.claim.role',true);
BEGIN
 FOR t IN SELECT * FROM (VALUES
  ('freelancer budget',f,'ongoing',f,false,false,'budget=200',false),
  ('freelancer deadline',f,'ongoing',f,false,false,'deadline=DATE ''2099-02-01''',false),
  ('freelancer both terms',f,'ongoing',f,false,false,'budget=200,deadline=DATE ''2099-02-01''',false),
  ('freelancer mixed delivery and budget',f,'ongoing',f,false,false,'edited_uploaded=true,budget=200',false),
  ('freelancer delivery',f,'ongoing',f,false,false,'edited_uploaded=true',true),
  ('freelancer unchanged terms and delivery',f,'ongoing',f,false,false,'edited_uploaded=true,budget=budget,deadline=deadline',true),
  ('freelancer no-op',f,'ongoing',f,false,false,'budget=budget,deadline=deadline',true),
  ('freelancer creator reassignment',f,'ongoing',f,false,false,'creator_id=freelancer_id',false),
  ('creator edit',c,'ongoing',f,false,false,'budget=200,deadline=DATE ''2099-02-01'',title=''updated''',true),
  ('creator verified offer update shape',c,'ongoing',f,false,false,'budget=200,deadline=DATE ''2099-02-01''',true),
  ('creator revision reset',c,'ongoing',f,false,false,'edited_uploaded=false',true),
  ('creator cancellation',c,'ongoing',f,false,false,'status=''cancelled''',true),
  ('outsider edit',outsider,'ongoing',f,false,false,'budget=200',false),
  ('private invitation claim',f,'open',NULL::uuid,false,false,'freelancer_id=auth.uid(),status=''ongoing''',true),
  ('private invitation claim with terms',f,'open',NULL::uuid,false,false,'freelancer_id=auth.uid(),status=''ongoing'',budget=200',false),
  ('market claim',f,'open',NULL::uuid,true,true,'freelancer_id=auth.uid(),status=''ongoing''',true),
  ('private invitation decline',f,'open',NULL::uuid,false,false,'invited_freelancers=array_remove(invited_freelancers,auth.uid()::text)',true)
 ) AS cases(label,actor,project_status,assigned,market,ready,changes,allowed)
 LOOP
  DELETE FROM pg_temp.ax_terms_actor_test;
  INSERT INTO pg_temp.ax_terms_actor_test(id,creator_id,freelancer_id,status,open_market,market_ready,invited_freelancers,budget,deadline,title,edited_uploaded)
  VALUES('audit-stage2',c,t.assigned,t.project_status,t.market,t.ready,ARRAY[f::text],100,DATE '2099-01-01','old',false);
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',t.actor,'role','authenticated')::text,true);
  PERFORM set_config('request.jwt.claim.sub',t.actor::text,true);
  PERFORM set_config('request.jwt.claim.role','authenticated',true);
  EXECUTE 'SET LOCAL ROLE authenticated';
  IF current_user <> 'authenticated' OR auth.uid() IS DISTINCT FROM t.actor THEN RAISE EXCEPTION 'Incorrect test identity'; END IF;
  denied:=false; affected:=0;
  BEGIN
    EXECUTE 'UPDATE pg_temp.ax_terms_actor_test SET '||t.changes||' WHERE id=''audit-stage2''';
    GET DIAGNOSTICS affected=ROW_COUNT;
  EXCEPTION WHEN insufficient_privilege THEN
    IF SQLERRM <> 'Project update is not permitted for this participant' THEN RAISE; END IF;
    denied:=true;
  END;
  EXECUTE 'RESET ROLE';
  IF denied=t.allowed OR (t.allowed AND affected<>1) THEN RAISE EXCEPTION 'Actor guard regression: %',t.label; END IF;
 END LOOP;
 PERFORM set_config('request.jwt.claims',coalesce(old_claims,''),true);
 PERFORM set_config('request.jwt.claim.sub',coalesce(old_sub,''),true);
 PERFORM set_config('request.jwt.claim.role',coalesce(old_role,''),true);
END;
$test$;
DROP TABLE pg_temp.ax_terms_actor_test;
