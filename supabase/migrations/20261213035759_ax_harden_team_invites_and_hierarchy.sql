SET LOCAL lock_timeout='3s';
-- Public team cards remain readable; only trusted server/admin paths may write.
REVOKE INSERT, UPDATE, DELETE ON public.developers FROM PUBLIC, anon, authenticated;

CREATE FUNCTION aalynex_private.ax_guard_team_hierarchy()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
BEGIN
 PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('ax-team-hierarchy-v1',0));
 IF NEW.manager_id IS NOT NULL THEN
  IF NEW.manager_id=NEW.id THEN RAISE EXCEPTION 'A member cannot manage themselves' USING ERRCODE='23514'; END IF;
  IF NOT EXISTS(SELECT 1 FROM public.ax_team_members m WHERE m.id=NEW.manager_id AND m.active AND m.reporting_role IN ('lead','owner') AND (m.team=NEW.team OR m.reporting_role='owner')) THEN
   RAISE EXCEPTION 'Choose an active lead in the same team, or an owner' USING ERRCODE='23514';
  END IF;
  IF EXISTS(WITH RECURSIVE chain(id,manager_id,path,cycle) AS (
    SELECT m.id,m.manager_id,ARRAY[m.id],false FROM public.ax_team_members m WHERE m.id=NEW.manager_id
    UNION ALL
    SELECT m.id,m.manager_id,c.path||m.id,m.id=ANY(c.path) FROM chain c JOIN public.ax_team_members m ON m.id=c.manager_id WHERE NOT c.cycle
   ) SELECT 1 FROM chain WHERE id=NEW.id OR cycle) THEN
   RAISE EXCEPTION 'Circular reporting hierarchy is not permitted' USING ERRCODE='23514';
  END IF;
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION aalynex_private.ax_guard_team_hierarchy() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER ax_guard_team_hierarchy_trg BEFORE INSERT OR UPDATE OF manager_id,team ON public.ax_team_members
FOR EACH ROW EXECUTE FUNCTION aalynex_private.ax_guard_team_hierarchy();

CREATE OR REPLACE FUNCTION public.ax_claim_invite(p_code text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE inv public.ax_team_invites; old public.admin_invite_codes; em text; nm text; confirmed timestamptz; code_norm text;
BEGIN
 IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Verify your email and sign in first'; END IF;
 IF p_code IS NULL OR length(trim(p_code)) NOT BETWEEN 1 AND 128 THEN RAISE EXCEPTION 'Invalid, expired or already used invitation'; END IF;
 code_norm:=upper(trim(p_code));
 SELECT lower(email),coalesce(raw_user_meta_data->>'name','Team member'),email_confirmed_at INTO em,nm,confirmed FROM auth.users WHERE id=auth.uid();
 IF confirmed IS NULL OR em IS NULL OR em='' THEN RAISE EXCEPTION 'Email verification required'; END IF;
 PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('ax-team-hierarchy-v1',0));
 SELECT * INTO inv FROM public.ax_team_invites WHERE token_hash=encode(sha256(convert_to(code_norm,'UTF8')),'hex') FOR UPDATE;
 IF FOUND THEN
  IF inv.used_at IS NOT NULL OR inv.used_by IS NOT NULL OR inv.expires_at IS NULL OR inv.expires_at<=now() OR lower(inv.email) IS DISTINCT FROM em THEN RAISE EXCEPTION 'Invalid, expired or already used invitation'; END IF;
  IF NOT (EXISTS(SELECT 1 FROM public.admin_users a WHERE a.auth_id=inv.created_by AND a.role='super_admin')
       OR EXISTS(SELECT 1 FROM public.ax_team_members m WHERE m.user_id=inv.created_by AND m.active AND m.reporting_role='owner')) THEN
   RAISE EXCEPTION 'Invalid, expired or already used invitation';
  END IF;
  IF EXISTS(SELECT 1 FROM public.ax_team_members m WHERE m.user_id=auth.uid()) THEN RAISE EXCEPTION 'Account already has a reporting membership'; END IF;
  INSERT INTO public.ax_team_members(user_id,display_name,team,reporting_role,manager_id) VALUES(auth.uid(),inv.display_name,inv.team,inv.reporting_role,inv.manager_id);
  UPDATE public.ax_team_invites SET used_by=auth.uid(),used_at=now() WHERE id=inv.id;
 ELSE
  SELECT * INTO old FROM public.admin_invite_codes WHERE upper(code)=code_norm FOR UPDATE;
  IF NOT FOUND OR old.is_used IS DISTINCT FROM false OR old.used_by IS NOT NULL OR old.expires_at IS NULL OR old.expires_at<=now() THEN RAISE EXCEPTION 'Invalid, expired or already used invitation'; END IF;
  INSERT INTO public.admin_users(auth_id,name,email,role,position) VALUES(auth.uid(),nm,em,'support_admin','Support Admin');
  UPDATE public.admin_invite_codes SET is_used=true,used_by=auth.uid() WHERE id=old.id;
 END IF;
 RETURN public.ax_console_session();
END $$;
REVOKE ALL ON FUNCTION public.ax_claim_invite(text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.ax_claim_invite(text) TO authenticated;
