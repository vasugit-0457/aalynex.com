-- Validate changed profile asset fields; leave all existing rows and files untouched.
SET LOCAL lock_timeout = '3s';

CREATE FUNCTION aalynex_private.ax_validate_profile_assets()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_path text;
  v_prefix text;
  v_link text;
  v_key text;
  v_value jsonb;
  v_photo_changed boolean;
  v_resume_changed boolean;
  v_sharing_changed boolean;
  v_links_changed boolean;
BEGIN
  IF TG_OP = 'INSERT' THEN
    v_photo_changed := true; v_resume_changed := true;
    v_sharing_changed := true; v_links_changed := true;
  ELSE
    v_photo_changed := NEW.photo_url IS DISTINCT FROM OLD.photo_url;
    v_resume_changed := NEW.resume_url IS DISTINCT FROM OLD.resume_url;
    v_sharing_changed := NEW.resume_shared_with_creators IS DISTINCT FROM OLD.resume_shared_with_creators;
    v_links_changed := NEW.portfolio_links IS DISTINCT FROM OLD.portfolio_links;
  END IF;

  IF v_photo_changed AND coalesce(NEW.photo_url, '') <> '' THEN
    v_prefix := 'https://sfzbrygqpodjinhpagaz.supabase.co/storage/v1/object/public/avatars/';
    v_path := substring(NEW.photo_url FROM length(v_prefix)+1);
    IF left(NEW.photo_url,length(v_prefix)) <> v_prefix
       OR v_path !~* ('^' || NEW.id::text || '/[a-z0-9_.-]+[.](jpg|jpeg|png|webp|gif|avif)$')
       OR NOT EXISTS (SELECT 1 FROM storage.objects o WHERE o.bucket_id='avatars' AND o.name=v_path) THEN
      RAISE EXCEPTION 'Invalid or unavailable profile photo' USING ERRCODE='23514';
    END IF;
  END IF;

  IF v_resume_changed OR (v_sharing_changed AND NEW.resume_shared_with_creators IS TRUE) THEN
    IF coalesce(NEW.resume_url, '') = '' THEN
      IF NEW.resume_shared_with_creators IS TRUE THEN
        RAISE EXCEPTION 'Cannot share an unavailable resume' USING ERRCODE='23514';
      END IF;
    ELSE
      v_prefix := 'https://sfzbrygqpodjinhpagaz.supabase.co/storage/v1/object/public/resumes/';
      v_path := CASE WHEN left(NEW.resume_url,length(v_prefix))=v_prefix
                THEN substring(NEW.resume_url FROM length(v_prefix)+1) ELSE NEW.resume_url END;
      IF NEW.role <> 'freelancer'
         OR v_path !~ ('^' || NEW.id::text || '/[A-Za-z0-9_-]+[.]pdf$')
         OR NOT EXISTS (SELECT 1 FROM storage.objects o WHERE o.bucket_id='resumes' AND o.name=v_path) THEN
        RAISE EXCEPTION 'Invalid or unavailable resume' USING ERRCODE='23514';
      END IF;
      IF v_resume_changed AND NEW.resume_shared_with_creators IS TRUE THEN
        RAISE EXCEPTION 'Confirm sharing separately after saving a new resume' USING ERRCODE='23514';
      END IF;
    END IF;
  END IF;

  IF v_links_changed AND NEW.portfolio_links IS NOT NULL THEN
    IF jsonb_typeof(NEW.portfolio_links) <> 'object' THEN
      RAISE EXCEPTION 'Invalid portfolio links' USING ERRCODE='23514';
    END IF;
    FOR v_key, v_value IN SELECT key,value FROM jsonb_each(NEW.portfolio_links)
    LOOP
      IF v_key NOT IN ('instagram','youtube','video_link') OR jsonb_typeof(v_value) <> 'string' THEN
        RAISE EXCEPTION 'Invalid portfolio link field' USING ERRCODE='23514';
      END IF;
      v_link := v_value #>> '{}';
      IF v_link <> '' AND (length(v_link)>4096 OR v_link ~ '[[:space:][:cntrl:]]'
         OR strpos(v_link,chr(92))>0
         OR v_link !~* '^https?://[^/?#@]+([/?#].*)?$') THEN
        RAISE EXCEPTION 'Invalid portfolio link URL' USING ERRCODE='23514';
      END IF;
    END LOOP;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION aalynex_private.ax_validate_profile_assets() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER ax_validate_profile_assets_trg BEFORE INSERT OR UPDATE ON public.profiles
FOR EACH ROW EXECUTE FUNCTION aalynex_private.ax_validate_profile_assets();

-- Keep public avatar reads and private resume reads unchanged.
-- Restrict ordinary uploads to the owner's single-level path and permitted extensions.
ALTER POLICY "Avatars Upload" ON storage.objects TO authenticated WITH CHECK (
  bucket_id='avatars' AND (storage.foldername(name))[1]=(SELECT auth.uid())::text
  AND array_length(storage.foldername(name),1)=1
  AND storage.filename(name) ~* '^[a-z0-9_.-]+[.](jpg|jpeg|png|webp|gif|avif)$'
);
ALTER POLICY "Avatars Update" ON storage.objects TO authenticated
USING (bucket_id='avatars' AND (storage.foldername(name))[1]=(SELECT auth.uid())::text)
WITH CHECK (
  bucket_id='avatars' AND (storage.foldername(name))[1]=(SELECT auth.uid())::text
  AND array_length(storage.foldername(name),1)=1
  AND storage.filename(name) ~* '^[a-z0-9_.-]+[.](jpg|jpeg|png|webp|gif|avif)$'
);
ALTER POLICY "Resumes Upload" ON storage.objects TO authenticated WITH CHECK (
  bucket_id='resumes' AND (storage.foldername(name))[1]=(SELECT auth.uid())::text
  AND array_length(storage.foldername(name),1)=1
  AND storage.filename(name) ~ '^[A-Za-z0-9_-]+[.]pdf$'
  AND EXISTS (SELECT 1 FROM public.profiles p WHERE p.id=(SELECT auth.uid()) AND p.role='freelancer')
);
