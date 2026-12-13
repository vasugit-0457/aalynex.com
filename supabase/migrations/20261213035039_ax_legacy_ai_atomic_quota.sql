SET LOCAL lock_timeout='3s';
-- Legacy AI allowance is server controlled. Preserve reads and existing history.
REVOKE INSERT,UPDATE,DELETE ON public.ai_usage FROM PUBLIC,anon,authenticated;
CREATE TABLE public.ax_legacy_ai_attempts (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 user_id uuid NOT NULL,
 tool text NOT NULL CHECK(tool IN ('content_suggestion','thumbnail')),
 created_at timestamptz NOT NULL DEFAULT now(),
 state text NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','complete','failed'))
);
ALTER TABLE public.ax_legacy_ai_attempts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.ax_legacy_ai_attempts FROM PUBLIC,anon,authenticated;
GRANT SELECT,INSERT,UPDATE,DELETE ON public.ax_legacy_ai_attempts TO service_role;
CREATE INDEX ax_legacy_ai_attempts_lookup ON public.ax_legacy_ai_attempts(user_id,tool,created_at DESC);

CREATE FUNCTION public.ax_legacy_ai_reserve(p_user uuid,p_tool text)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE v_limit int; v_used int; v_id uuid;
BEGIN
 v_limit:=CASE p_tool WHEN 'content_suggestion' THEN 30 WHEN 'thumbnail' THEN 15 ELSE NULL END;
 IF p_user IS NULL OR v_limit IS NULL THEN RAISE EXCEPTION 'Invalid AI reservation'; END IF;
 PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_user::text||':'||p_tool,0));
 IF NOT coalesce(public.has_verified_premium(p_user),false) THEN
  RETURN jsonb_build_object('ok',false,'error','premium_required');
 END IF;
 SELECT count(*) INTO v_used FROM public.ai_usage WHERE user_id=p_user AND tool=p_tool AND created_at>=date_trunc('month',now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC';
 IF v_used>=v_limit THEN RETURN jsonb_build_object('ok',false,'error','quota_exceeded','used',v_used,'limit',v_limit,'remaining',0); END IF;
 IF EXISTS(SELECT 1 FROM public.ax_legacy_ai_attempts WHERE user_id=p_user AND tool=p_tool AND state='pending' AND created_at>now()-interval '10 minutes') THEN
  RETURN jsonb_build_object('ok',false,'error','request_pending');
 END IF;
 IF (SELECT count(*) FROM public.ax_legacy_ai_attempts WHERE user_id=p_user AND tool=p_tool AND created_at>now()-interval '10 minutes')>=5 THEN
  RETURN jsonb_build_object('ok',false,'error','rate_limited');
 END IF;
 INSERT INTO public.ax_legacy_ai_attempts(user_id,tool) VALUES(p_user,p_tool) RETURNING id INTO v_id;
 RETURN jsonb_build_object('ok',true,'id',v_id,'used',v_used,'limit',v_limit);
END $$;
CREATE FUNCTION public.ax_legacy_ai_finish(p_user uuid,p_tool text,p_id uuid,p_success boolean,p_meta jsonb DEFAULT '{}'::jsonb)
RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE v_id uuid;
BEGIN
 PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_user::text||':'||p_tool,0));
 UPDATE public.ax_legacy_ai_attempts SET state=CASE WHEN p_success THEN 'complete' ELSE 'failed' END
 WHERE id=p_id AND user_id=p_user AND tool=p_tool AND state='pending'
 AND (NOT p_success OR created_at>now()-interval '10 minutes') RETURNING id INTO v_id;
 IF v_id IS NULL THEN RETURN false; END IF;
 IF p_success THEN
  INSERT INTO public.ai_usage(user_id,tool,credits,meta) VALUES(p_user,p_tool,1,coalesce(p_meta,'{}'::jsonb));
 END IF;
 RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.ax_legacy_ai_reserve(uuid,text),public.ax_legacy_ai_finish(uuid,text,uuid,boolean,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.ax_legacy_ai_reserve(uuid,text),public.ax_legacy_ai_finish(uuid,text,uuid,boolean,jsonb) TO service_role;
