SET LOCAL lock_timeout='3s';
-- One successful settlement per project, even if provider IDs differ.
CREATE UNIQUE INDEX ax_payments_one_success_per_project ON public.payments(project_id)
 WHERE status IN ('paid','captured','succeeded');
-- The verified server settlement and audited manual-payout RPC own the ledger.
REVOKE INSERT, UPDATE, DELETE ON public.payments FROM PUBLIC,anon,authenticated;
-- Preserve existing reads; reject fabricated or detached attachment ownership.
ALTER TABLE public.projects ADD CONSTRAINT ax_projects_id_creator_unique UNIQUE(id,creator_id);
ALTER TABLE public.project_attachments ALTER COLUMN project_id SET NOT NULL, ALTER COLUMN creator_id SET NOT NULL;
ALTER TABLE public.project_attachments ADD CONSTRAINT ax_attachments_project_owner_fk
 FOREIGN KEY(project_id,creator_id) REFERENCES public.projects(id,creator_id) ON DELETE CASCADE;
