SET LOCAL lock_timeout='3s';
CREATE FUNCTION aalynex_private.ax_guard_team_authority() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
BEGIN
 PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('ax-team-hierarchy-v1',0));
 IF TG_OP='DELETE' THEN
  IF OLD.active AND OLD.reporting_role='owner' AND NOT EXISTS(
    SELECT 1 FROM public.ax_team_members m WHERE m.id<>OLD.id AND m.active AND m.reporting_role='owner'
  ) THEN RAISE EXCEPTION 'Keep at least one active reporting owner' USING ERRCODE='23514'; END IF;
  RETURN OLD;
 END IF;
 IF NEW.user_id IS DISTINCT FROM OLD.user_id THEN RAISE EXCEPTION 'Reporting membership identity cannot change' USING ERRCODE='23514'; END IF;
 IF OLD.active AND OLD.reporting_role='owner' AND (NOT NEW.active OR NEW.reporting_role<>'owner')
    AND NOT EXISTS(SELECT 1 FROM public.ax_team_members m WHERE m.id<>OLD.id AND m.active AND m.reporting_role='owner')
 THEN RAISE EXCEPTION 'Keep at least one active reporting owner' USING ERRCODE='23514'; END IF;
 IF (NEW.active,NEW.reporting_role,NEW.team) IS DISTINCT FROM (OLD.active,OLD.reporting_role,OLD.team)
    AND EXISTS(SELECT 1 FROM public.ax_team_members m WHERE m.manager_id=OLD.id AND m.active
     AND (NOT NEW.active OR NEW.reporting_role NOT IN ('lead','owner') OR (NEW.reporting_role<>'owner' AND m.team<>NEW.team)))
 THEN RAISE EXCEPTION 'Reassign active direct reports before changing manager authority' USING ERRCODE='23514'; END IF;
 IF NEW.active AND NOT OLD.active AND NEW.manager_id IS NOT NULL AND NOT EXISTS(
    SELECT 1 FROM public.ax_team_members m WHERE m.id=NEW.manager_id AND m.active AND m.reporting_role IN ('lead','owner') AND (m.team=NEW.team OR m.reporting_role='owner'))
 THEN RAISE EXCEPTION 'Choose an active lead in the same team, or an owner' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION aalynex_private.ax_guard_team_authority() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER ax_guard_team_authority_trg BEFORE DELETE OR UPDATE OF user_id,active,reporting_role,team ON public.ax_team_members FOR EACH ROW EXECUTE FUNCTION aalynex_private.ax_guard_team_authority();
CREATE OR REPLACE FUNCTION public.ax_work(p_action text, p jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE me public.ax_team_members; target public.ax_team_members; r public.ax_daily_reports; before_r jsonb; cfg public.ax_work_settings;
 d date; from_d date; to_d date; mid uuid; uid uuid; rid uuid; owner boolean; st text; token text; answer jsonb; days integer[]; v integer;
BEGIN
 IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Login required'; END IF;
 IF p_action IS NULL OR p IS NULL OR jsonb_typeof(p) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'Invalid reporting request' USING ERRCODE='22023'; END IF;
 -- Serialize sensitive operations with hierarchy changes and invite claims before reading membership.
 IF p_action IN ('settings','member_save','invite_create','review','leave_review') THEN
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('ax-team-hierarchy-v1',0));
 END IF;
 SELECT * INTO me FROM public.ax_team_members WHERE user_id=auth.uid() AND active;
 owner:=coalesce(public.ax_console_role()='super_admin',false) OR (me.id IS NOT NULL AND me.reporting_role='owner');
 IF me.id IS NULL AND NOT owner THEN RAISE EXCEPTION 'No active reporting membership'; END IF;
 SELECT * INTO cfg FROM public.ax_work_settings WHERE singleton;
 IF p_action='state' THEN
  from_d:=coalesce((p->>'from')::date,(now() AT TIME ZONE cfg.timezone)::date-30); to_d:=coalesce((p->>'to')::date,(now() AT TIME ZONE cfg.timezone)::date);
  IF to_d<from_d OR to_d-from_d>366 THEN RAISE EXCEPTION 'Choose a date range of at most 366 days'; END IF;
  RETURN jsonb_build_object('me',CASE WHEN me.id IS NULL THEN NULL ELSE to_jsonb(me) END,'owner',owner,'settings',to_jsonb(cfg),'server_now',now(),
   'members',(SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY x.display_name),'[]') FROM public.ax_team_members x WHERE x.id=me.id OR public.ax_can_review(x.id)),
   'reports',(SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY x.work_date DESC),'[]') FROM public.ax_daily_reports x WHERE x.work_date BETWEEN from_d AND to_d AND (x.member_id=me.id OR public.ax_can_review(x.member_id))),
   'reviews',(SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY x.created_at),'[]') FROM public.ax_report_reviews x JOIN public.ax_daily_reports r0 ON r0.id=x.report_id WHERE r0.work_date BETWEEN from_d AND to_d AND (r0.member_id=me.id OR public.ax_can_review(r0.member_id))),
   'history',(SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY x.created_at),'[]') FROM public.ax_report_history x JOIN public.ax_daily_reports r0 ON r0.id=x.report_id WHERE r0.work_date BETWEEN from_d AND to_d AND (r0.member_id=me.id OR public.ax_can_review(r0.member_id))),
   'leave',(SELECT coalesce(jsonb_agg(to_jsonb(x)),'[]') FROM public.ax_team_leave x WHERE x.leave_date BETWEEN from_d AND to_d AND (x.member_id=me.id OR public.ax_can_review(x.member_id))),
   'notifications',(SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY x.created_at DESC),'[]') FROM (SELECT * FROM public.ax_work_notifications WHERE user_id=auth.uid() ORDER BY created_at DESC LIMIT 100) x),
   'invites',CASE WHEN owner THEN (SELECT coalesce(jsonb_agg(to_jsonb(x)-'token_hash'),'[]') FROM public.ax_team_invites x) ELSE '[]'::jsonb END);
 ELSIF p_action='save' THEN
  IF me.id IS NULL THEN RAISE EXCEPTION 'Add your reporting membership first'; END IF;
  d:=(p->>'work_date')::date; IF d IS NULL OR d>(now() AT TIME ZONE cfg.timezone)::date THEN RAISE EXCEPTION 'A valid non-future work date is required'; END IF;
  st:=coalesce(p->>'status','draft'); IF st NOT IN ('draft','submitted') THEN RAISE EXCEPTION 'Invalid save status'; END IF;
  IF st='submitted' AND (NOT cfg.configured OR length(trim(coalesce(p->>'completed','')))=0 AND length(trim(coalesce(p->>'pending','')))=0) THEN RAISE EXCEPTION 'Configure reporting first and describe completed or pending work'; END IF;
  IF length(coalesce(p->>'related_work_url',''))>2000 OR (coalesce(p->>'related_work_url','')<>'' AND p->>'related_work_url' !~* '^https?://') THEN RAISE EXCEPTION 'Related work link must use http(s)'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(me.id::text||d::text,0));
  SELECT * INTO r FROM public.ax_daily_reports WHERE member_id=me.id AND work_date=d FOR UPDATE;
  IF FOUND THEN
   IF r.status='reviewed' THEN RAISE EXCEPTION 'Reviewed report is locked. Ask the reviewer to reopen it.'; END IF;
   IF coalesce((p->>'version')::int,0)<>r.version THEN RAISE EXCEPTION 'Report changed. Reload before editing.'; END IF;
   before_r:=to_jsonb(r);
   IF r.status<>'draft' AND st='draft' THEN RAISE EXCEPTION 'A submitted report cannot be changed back to draft'; END IF;
  ELSE
   INSERT INTO public.ax_daily_reports(member_id,work_date) VALUES(me.id,d) RETURNING * INTO r; before_r:=NULL;
  END IF;
  UPDATE public.ax_daily_reports SET completed=coalesce(p->>'completed',''),pending=coalesce(p->>'pending',''),evidence=coalesce(p->>'evidence',''),blockers=coalesce(p->>'blockers',''),next_priority=coalesce(p->>'next_priority',''),related_work_url=coalesce(p->>'related_work_url',''),
   status=st,submitted_at=CASE WHEN st='submitted' THEN coalesce(r.submitted_at,now()) ELSE r.submitted_at END,
   deadline_at=coalesce(r.deadline_at,(d+cfg.deadline) AT TIME ZONE cfg.timezone),
   is_late=CASE WHEN st='submitted' THEN coalesce(r.submitted_at,now())>coalesce(r.deadline_at,(d+cfg.deadline) AT TIME ZONE cfg.timezone) ELSE false END,
   version=r.version+1,updated_at=now() WHERE id=r.id RETURNING * INTO r;
  INSERT INTO public.ax_report_history(report_id,actor_user_id,before_data,after_data) VALUES(r.id,auth.uid(),before_r,to_jsonb(r)); RETURN to_jsonb(r);
 ELSIF p_action='review' THEN
  SELECT * INTO r FROM public.ax_daily_reports WHERE id=(p->>'report_id')::uuid FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Report not found'; END IF;
  st:=p->>'action';
  IF st='reply' THEN IF r.member_id IS DISTINCT FROM me.id THEN RAISE EXCEPTION 'Only the author can reply'; END IF;
  ELSE IF NOT public.ax_can_review(r.member_id) OR r.member_id=me.id THEN RAISE EXCEPTION 'Reviewer access required; self-review is not allowed'; END IF; END IF;
  IF st NOT IN ('comment','clarify','review','reply') OR length(trim(coalesce(p->>'message','')))=0 THEN RAISE EXCEPTION 'Valid action and feedback are required'; END IF;
  IF r.status='draft' THEN RAISE EXCEPTION 'Drafts cannot be reviewed'; END IF;
  before_r:=to_jsonb(r);
  INSERT INTO public.ax_report_reviews(report_id,reviewer_user_id,message,action) VALUES(r.id,auth.uid(),p->>'message',st);
  IF st IN ('clarify','review') THEN
   UPDATE public.ax_daily_reports SET status=CASE st WHEN 'review' THEN 'reviewed' ELSE 'needs_clarification' END,version=version+1,updated_at=now() WHERE id=r.id RETURNING * INTO r;
   INSERT INTO public.ax_report_history(report_id,actor_user_id,before_data,after_data) VALUES(r.id,auth.uid(),before_r,to_jsonb(r));
  END IF;
  SELECT user_id INTO uid FROM public.ax_team_members WHERE id=r.member_id;
  IF uid<>auth.uid() THEN INSERT INTO public.ax_work_notifications(user_id,kind,event_date,subject_key,message) VALUES(uid,'feedback',current_date,gen_random_uuid()::text,'Feedback received for report '||r.work_date) ON CONFLICT DO NOTHING; END IF;
  RETURN to_jsonb(r);
 ELSIF p_action='settings' THEN
  IF NOT owner THEN RAISE EXCEPTION 'Reporting owner required'; END IF;
  IF NOT EXISTS(SELECT 1 FROM pg_timezone_names WHERE name=p->>'timezone') THEN RAISE EXCEPTION 'Invalid timezone'; END IF;
  UPDATE public.ax_work_settings SET timezone=p->>'timezone',deadline=(p->>'deadline')::time,configured=true,reminders_enabled=coalesce((p->>'reminders_enabled')::boolean,false),updated_at=now() WHERE singleton RETURNING to_jsonb(ax_work_settings.*) INTO answer; RETURN answer;
 ELSIF p_action='member_save' THEN
  IF NOT owner THEN RAISE EXCEPTION 'Reporting owner required'; END IF;
  IF nullif(p->>'member_id','') IS NOT NULL THEN SELECT user_id INTO uid FROM public.ax_team_members WHERE id=(p->>'member_id')::uuid; ELSE SELECT id INTO uid FROM auth.users WHERE lower(email)=lower(trim(p->>'email')); END IF;
  IF uid IS NULL THEN RAISE EXCEPTION 'No account with this email. Create a team invite instead.'; END IF;
  mid:=nullif(p->>'manager_id','')::uuid;
  IF mid IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.ax_team_members WHERE id=mid AND active AND reporting_role IN ('lead','owner') AND (team=p->>'team' OR reporting_role='owner')) THEN RAISE EXCEPTION 'Choose an active lead in the same team, or an owner'; END IF;
  SELECT array_agg(value::integer) INTO days FROM jsonb_array_elements_text(coalesce(p->'working_days','[1,2,3,4,5,6]'));
  IF EXISTS(SELECT 1 FROM public.ax_team_members WHERE user_id=uid AND id=mid) THEN RAISE EXCEPTION 'A member cannot manage themselves'; END IF;
  INSERT INTO public.ax_team_members(user_id,display_name,team,reporting_role,manager_id,active,working_days) VALUES(uid,trim(p->>'display_name'),p->>'team',coalesce(p->>'reporting_role','member'),mid,coalesce((p->>'active')::boolean,true),days)
  ON CONFLICT(user_id) DO UPDATE SET display_name=excluded.display_name,team=excluded.team,reporting_role=excluded.reporting_role,manager_id=excluded.manager_id,active=excluded.active,working_days=excluded.working_days RETURNING to_jsonb(ax_team_members.*) INTO answer;
  INSERT INTO public.ax_admin_audit(actor_user_id,resource,operation,record_id,details) VALUES(auth.uid(),'team_members','save',answer->>'id',answer-'user_id'); RETURN answer;
 ELSIF p_action='invite_create' THEN
  IF NOT owner THEN RAISE EXCEPTION 'Reporting owner required'; END IF;
  IF p->>'email' NOT LIKE '%@%' OR length(trim(coalesce(p->>'display_name','')))=0 THEN RAISE EXCEPTION 'Name and email required'; END IF;
  mid:=nullif(p->>'manager_id','')::uuid;
  IF mid IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.ax_team_members WHERE id=mid AND active AND reporting_role IN ('lead','owner') AND (team=p->>'team' OR reporting_role='owner')) THEN RAISE EXCEPTION 'Invalid manager'; END IF;
  token:='AXW-'||upper(replace(gen_random_uuid()::text||gen_random_uuid()::text,'-',''));
  INSERT INTO public.ax_team_invites(token_hash,email,display_name,team,reporting_role,manager_id,created_by) VALUES(encode(sha256(convert_to(token,'UTF8')),'hex'),lower(trim(p->>'email')),trim(p->>'display_name'),p->>'team',coalesce(p->>'reporting_role','member'),mid,auth.uid());
  RETURN jsonb_build_object('code',token,'expires_in_days',7);
 ELSIF p_action='leave_request' THEN
  IF me.id IS NULL THEN RAISE EXCEPTION 'Reporting membership required'; END IF;
  d:=(p->>'date')::date; IF d IS NULL THEN RAISE EXCEPTION 'Date required'; END IF;
  INSERT INTO public.ax_team_leave(member_id,leave_date) VALUES(me.id,d) ON CONFLICT(member_id,leave_date) DO UPDATE SET status=CASE WHEN ax_team_leave.status='approved' THEN 'approved' ELSE 'pending' END RETURNING to_jsonb(ax_team_leave.*) INTO answer; RETURN answer;
 ELSIF p_action='leave_review' THEN
  SELECT member_id INTO mid FROM public.ax_team_leave WHERE id=(p->>'id')::uuid;
  IF mid IS NULL OR NOT public.ax_can_review(mid) OR mid=me.id THEN RAISE EXCEPTION 'An authorised reviewer other than the requester is required'; END IF;
  IF p->>'status' IS NULL OR p->>'status' NOT IN ('approved','denied') THEN RAISE EXCEPTION 'Invalid leave status'; END IF;
  UPDATE public.ax_team_leave SET status=p->>'status',reviewed_by=auth.uid(),reviewed_at=now() WHERE id=(p->>'id')::uuid; RETURN '{}'::jsonb;
 ELSIF p_action='notification_read' THEN
  UPDATE public.ax_work_notifications SET read_at=now() WHERE id=(p->>'id')::uuid AND user_id=auth.uid(); RETURN '{}'::jsonb;
 ELSE RAISE EXCEPTION 'Unknown reporting action'; END IF;
END $function$;
