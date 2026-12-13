-- Account deletion is a manual review request, not a destructive user action.
SET LOCAL lock_timeout = '3s';

-- Keep the existing self-only RLS and one-pending-request constraint.
-- Clients may request their own deletion, but cannot assign timestamps or identifiers,
-- mark a request complete, change the review state, or delete the audit record.
REVOKE INSERT, UPDATE, DELETE ON public.axv10_account_deletion_requests FROM PUBLIC, anon, authenticated;
GRANT INSERT (requester_id, note, status) ON public.axv10_account_deletion_requests TO authenticated;

-- Stop raw profile/auth-user deletion from cascading into project and financial history.
-- This deliberately requires a separately reviewed retention/anonymization procedure.
CREATE FUNCTION aalynex_private.ax_guard_profile_hard_delete()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $fn$
BEGIN
  IF EXISTS (SELECT 1 FROM public.projects p WHERE p.creator_id=OLD.id OR p.freelancer_id=OLD.id)
     OR EXISTS (SELECT 1 FROM public.payments p WHERE p.creator_id=OLD.id OR p.freelancer_id=OLD.id)
     OR EXISTS (SELECT 1 FROM public.freelancer_payout p WHERE p.freelancer_id=OLD.id)
     OR EXISTS (SELECT 1 FROM public.manual_payouts p WHERE p.freelancer_id=OLD.id)
     OR EXISTS (SELECT 1 FROM public.ax_project_order_intents p WHERE p.creator_id=OLD.id OR p.freelancer_id=OLD.id) THEN
    RAISE EXCEPTION 'Account has project or financial records; reviewed retention and closure required' USING ERRCODE='23514';
  END IF;
  RETURN OLD;
END;
$fn$;
REVOKE ALL ON FUNCTION aalynex_private.ax_guard_profile_hard_delete() FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER ax_guard_profile_hard_delete_trg BEFORE DELETE ON public.profiles
FOR EACH ROW EXECUTE FUNCTION aalynex_private.ax_guard_profile_hard_delete();
