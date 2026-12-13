SET LOCAL lock_timeout='3s';
-- Aggregate-only operational diagnostics, with no payment IDs or customer fields.
CREATE FUNCTION public.ax_project_recovery_health()
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
 SELECT jsonb_build_object(
  'checked_at',now(),
  'intents',(SELECT jsonb_build_object(
    'total',count(*),
    'verified',count(*) FILTER(WHERE state='verified'),
    'due_unverified',count(*) FILTER(WHERE state IS DISTINCT FROM 'verified' AND next_reconcile_at<=now()),
    'due_verified',count(*) FILTER(WHERE state='verified' AND next_reconcile_at<=now()),
    'retry_required',count(*) FILTER(WHERE last_reconcile_outcome='retry_required'),
    'never_reconciled',count(*) FILTER(WHERE last_reconciled_at IS NULL))
    FROM public.ax_project_order_intents),
  'webhooks',(SELECT jsonb_build_object(
    'total',count(*),
    'complete',count(*) FILTER(WHERE state='complete'),
    'pending',count(*) FILTER(WHERE state='pending'),
    'due',count(*) FILTER(WHERE state='pending' AND next_retry_at<=now()),
    'oldest_pending_at',min(created_at) FILTER(WHERE state='pending'))
    FROM public.ax_project_webhook_receipts),
  'active_holds',(SELECT count(*) FROM public.ax_project_payment_holds WHERE active)
 );
$$;
REVOKE ALL ON FUNCTION public.ax_project_recovery_health() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.ax_project_recovery_health() TO service_role;
