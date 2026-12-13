SET LOCAL lock_timeout='3s';
-- Smart Finding cache is now written only by the verified Edge Function.
REVOKE ALL ON public.ax_smart_finding_cache_v1 FROM PUBLIC,anon,authenticated;
CREATE TABLE public.ax_smart_finding_attempts_v2 (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
 created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.ax_smart_finding_attempts_v2 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.ax_smart_finding_attempts_v2 FROM PUBLIC,anon,authenticated;
GRANT SELECT,INSERT,DELETE ON public.ax_smart_finding_attempts_v2 TO service_role;
CREATE INDEX ax_smart_finding_attempts_v2_user_time ON public.ax_smart_finding_attempts_v2(user_id,created_at DESC);
CREATE FUNCTION public.ax_smart_finding_reserve_v2(p_user uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
BEGIN
 IF p_user IS NULL THEN RETURN false; END IF;
 PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('smart-finding:'||p_user::text,0));
 IF NOT EXISTS(SELECT 1 FROM public.profiles WHERE id=p_user AND role='creator') THEN RETURN false; END IF;
 IF EXISTS(SELECT 1 FROM public.ax_smart_finding_attempts_v2 WHERE user_id=p_user AND created_at>now()-interval '10 seconds') THEN RETURN false; END IF;
 IF (SELECT count(*) FROM public.ax_smart_finding_attempts_v2 WHERE user_id=p_user AND created_at>=date_trunc('day',now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC')>=12 THEN RETURN false; END IF;
 INSERT INTO public.ax_smart_finding_attempts_v2(user_id) VALUES(p_user);
 RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.ax_smart_finding_reserve_v2(uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.ax_smart_finding_reserve_v2(uuid) TO service_role;
