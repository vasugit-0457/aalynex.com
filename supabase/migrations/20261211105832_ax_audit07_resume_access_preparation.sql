-- Audit 07: prepare private resume access. Bucket visibility MUST be changed through
-- the Storage dashboard/API (not SQL against storage metadata).
-- Existing resume_url values remain as locators for compatibility; no files are moved/deleted.
SET LOCAL lock_timeout = '3s';

ALTER TABLE public.profiles
  ADD COLUMN resume_shared_with_creators boolean NOT NULL DEFAULT false;
GRANT SELECT (resume_shared_with_creators) ON public.profiles TO authenticated;

-- The public profile page does not display resumes. Keep the view's existing shape.
CREATE OR REPLACE VIEW public.public_freelancer_profiles WITH (security_invoker = true) AS
SELECT id, name, profession, avatar, skills, portfolio_links,
  NULL::text AS resume_url, photo_url, experience, created_at
FROM public.profiles WHERE role = 'freelancer';
REVOKE SELECT (resume_url) ON public.profiles FROM anon;

-- Existing permissive policy is narrowed: only the owner can read all own files;
-- a signed-in creator may read the current CV only after its owner opts in.
ALTER POLICY "Resumes Read" ON storage.objects TO authenticated
USING (
  bucket_id = 'resumes' AND (
    (storage.foldername(name))[1] = (SELECT auth.uid())::text
    OR (
      EXISTS (SELECT 1 FROM public.profiles actor
        WHERE actor.id = (SELECT auth.uid()) AND actor.role = 'creator')
      AND EXISTS (
        SELECT 1 FROM public.profiles owner_profile
        WHERE owner_profile.id::text = (storage.foldername(objects.name))[1]
          AND owner_profile.role = 'freelancer'
          AND owner_profile.resume_shared_with_creators IS TRUE
          AND (
            owner_profile.resume_url = objects.name
            OR owner_profile.resume_url LIKE 'https://%/storage/v1/object/public/resumes/%'
               AND split_part(owner_profile.resume_url, '/storage/v1/object/public/resumes/', 2) = objects.name
          )
      )
    )
  )
);

-- Public bucket URLs bypass RLS until the bucket is made private. Do not report
-- full privacy based on this migration alone.
