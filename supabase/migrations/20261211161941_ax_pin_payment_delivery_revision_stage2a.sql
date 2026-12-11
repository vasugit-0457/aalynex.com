-- Stage 2A: record the current scoped revision on new payment intents.
-- Existing intents remain unbound; do not infer a historical paid revision.
SET LOCAL lock_timeout = '3s';
ALTER TABLE public.ax_project_order_intents
 ADD COLUMN ax_preview_message_id uuid,
 ADD COLUMN ax_final_message_id uuid,
 ADD COLUMN ax_preview_file_key text,
 ADD COLUMN ax_final_file_key text,
 ADD CONSTRAINT ax_order_revision_complete CHECK (
   num_nonnulls(ax_preview_message_id,ax_final_message_id,ax_preview_file_key,ax_final_file_key) IN (0,4)
 );
CREATE FUNCTION aalynex_private.ax_pin_order_revision()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $fn$
DECLARE
  prefix text;
  v record;
BEGIN
  -- The existing prepare-order RPC also acquires this same project row lock.
  PERFORM 1 FROM public.projects p WHERE p.id=NEW.project_id AND
    p.creator_id=NEW.creator_id AND p.freelancer_id=NEW.freelancer_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Payment project assignment changed' USING ERRCODE='22023'; END IF;
  prefix:='users/'||NEW.freelancer_id::text||'/projects/'||NEW.project_id||'/';
  -- Never trust revision values supplied by an insert caller.
  NEW.ax_preview_message_id:=NULL; NEW.ax_final_message_id:=NULL;
  NEW.ax_preview_file_key:=NULL; NEW.ax_final_file_key:=NULL;
  WITH scoped AS (
    SELECT m.id,m.file_url,m.text,m.created_at,
      CASE WHEN starts_with(m.file_url,prefix||'preview/') THEN 'preview' ELSE 'final' END AS kind
    FROM public.messages m
    JOIN public.conversations c ON c.id=m.conversation_id AND
      ((c.user1_id=NEW.creator_id AND c.user2_id=NEW.freelancer_id) OR
       (c.user2_id=NEW.creator_id AND c.user1_id=NEW.freelancer_id))
    WHERE m.sender_id=NEW.freelancer_id AND m.receiver_id=NEW.creator_id
      AND (starts_with(m.file_url,prefix||'preview/') OR starts_with(m.file_url,prefix||'final/'))
  ), stream AS (
    SELECT s.*,row_number() OVER (ORDER BY date_trunc('milliseconds',s.created_at),s.id) AS seq
    FROM scoped s
    WHERE s.created_at IS NOT NULL AND
      substring(s.file_url FROM length(prefix)+1) ~ '^(preview|final)/[A-Za-z0-9._-]{1,175}$'
      AND ((s.kind='preview' AND s.text ~* '^Project Preview:') OR
           (s.kind='final' AND s.text ~* '^Final Delivery([[:space:]]|:|$)'))
  ), last_final AS (
    SELECT s.*,substring(s.text FROM '(?i)\[AXPV:([0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})\][[:space:]]*$') AS explicit_id
    FROM stream s WHERE s.kind='final' ORDER BY s.seq DESC LIMIT 1
  ), candidates AS (
    SELECT s.* FROM stream s CROSS JOIN last_final f
    WHERE s.kind='preview' AND s.seq<f.seq AND
      s.seq>coalesce((SELECT max(x.seq) FROM stream x WHERE x.kind='final' AND x.seq<f.seq),0)
  ), chosen AS (
    SELECT c.* FROM candidates c CROSS JOIN last_final f
    WHERE (f.explicit_id IS NOT NULL AND c.id::text=lower(f.explicit_id))
       OR (f.explicit_id IS NULL AND (SELECT count(*) FROM candidates)=1)
  )
  SELECT (SELECT count(*) FROM scoped) AS scoped_count,
         (SELECT count(*) FROM stream) AS valid_count,
         f.id AS final_id,f.file_url AS final_key,c.id AS preview_id,c.file_url AS preview_key,
         EXISTS(SELECT 1 FROM stream s WHERE s.kind='preview' AND s.seq>f.seq) AS pending
  INTO v FROM (SELECT 1) anchor LEFT JOIN last_final f ON true LEFT JOIN chosen c ON true;
  -- Legacy-only projects retain existing checkout/recovery behavior during rollout.
  IF v.scoped_count=0 THEN RETURN NEW; END IF;
  IF v.scoped_count<>v.valid_count OR v.final_id IS NULL OR v.preview_id IS NULL OR v.pending
    THEN RAISE EXCEPTION 'Latest scoped delivery must have a confirmed matching preview' USING ERRCODE='22023'; END IF;
  NEW.ax_preview_message_id:=v.preview_id; NEW.ax_final_message_id:=v.final_id;
  NEW.ax_preview_file_key:=v.preview_key; NEW.ax_final_file_key:=v.final_key;
  RETURN NEW;
END;
$fn$;
REVOKE ALL ON FUNCTION aalynex_private.ax_pin_order_revision() FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION aalynex_private.ax_keep_order_revision()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $fn$
BEGIN
 IF ROW(NEW.ax_preview_message_id,NEW.ax_final_message_id,NEW.ax_preview_file_key,NEW.ax_final_file_key)
    IS DISTINCT FROM ROW(OLD.ax_preview_message_id,OLD.ax_final_message_id,OLD.ax_preview_file_key,OLD.ax_final_file_key)
 THEN RAISE EXCEPTION 'Payment revision snapshot is immutable' USING ERRCODE='22023'; END IF;
 RETURN NEW;
END;
$fn$;
REVOKE ALL ON FUNCTION aalynex_private.ax_keep_order_revision() FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION aalynex_private.ax_lock_bound_delivery()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $fn$
DECLARE parts text[]; target text;
BEGIN
 parts:=regexp_match(NEW.file_url,'^users/([0-9a-f-]{36})/projects/([A-Za-z0-9_-]{1,128})/(preview|final)/[A-Za-z0-9._-]{1,175}$');
 IF parts IS NULL OR parts[1] IS DISTINCT FROM NEW.sender_id::text THEN RETURN NEW; END IF;
 -- Do not let a spoofed sender acquire a lock before the existing message RLS rejects it.
 IF auth.uid() IS DISTINCT FROM NEW.sender_id AND
    auth.role() IS DISTINCT FROM 'service_role' THEN RETURN NEW; END IF;
 SELECT p.id INTO target FROM public.projects p
 WHERE p.id=parts[2] AND p.freelancer_id=NEW.sender_id AND p.creator_id=NEW.receiver_id
   AND EXISTS(SELECT 1 FROM public.conversations c WHERE c.id=NEW.conversation_id AND
     ((c.user1_id=p.creator_id AND c.user2_id=p.freelancer_id) OR
      (c.user2_id=p.creator_id AND c.user1_id=p.freelancer_id)))
 FOR UPDATE;
 IF NOT FOUND THEN RETURN NEW; END IF;
 IF EXISTS(SELECT 1 FROM public.ax_project_order_intents i WHERE i.project_id=target AND i.ax_final_message_id IS NOT NULL)
 THEN RAISE EXCEPTION 'Payment order already binds this delivery revision; contact support' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END;
$fn$;
REVOKE ALL ON FUNCTION aalynex_private.ax_lock_bound_delivery() FROM PUBLIC,anon,authenticated,service_role;

-- Isolated regression: exact function definitions cloned onto temporary tables.
CREATE TEMP TABLE ax_pin_p(id text,creator_id uuid,freelancer_id uuid) ON COMMIT DROP;
CREATE TEMP TABLE ax_pin_c(id uuid,user1_id uuid,user2_id uuid) ON COMMIT DROP;
CREATE TEMP TABLE ax_pin_m(id uuid,conversation_id uuid,sender_id uuid,receiver_id uuid,text text,file_url text,created_at timestamptz) ON COMMIT DROP;
CREATE TEMP TABLE ax_pin_i(project_id text,creator_id uuid,freelancer_id uuid,state text,ax_preview_message_id uuid,ax_final_message_id uuid,ax_preview_file_key text,ax_final_file_key text) ON COMMIT DROP;
DO $test$
DECLARE c uuid:=gen_random_uuid(); f uuid:=gen_random_uuid(); cv uuid:=gen_random_uuid();
 p1 uuid:=gen_random_uuid(); m1 uuid:=gen_random_uuid(); p2 uuid:=gen_random_uuid(); m2 uuid:=gen_random_uuid();
 other uuid:=gen_random_uuid(); k text; n text; def text; denied boolean; got record;
 old_claims text:=current_setting('request.jwt.claims',true); old_sub text:=current_setting('request.jwt.claim.sub',true);
BEGIN
 FOREACH n IN ARRAY ARRAY['ax_pin_order_revision','ax_keep_order_revision','ax_lock_bound_delivery'] LOOP
   SELECT pg_get_functiondef(p.oid) INTO def FROM pg_proc p JOIN pg_namespace ns ON ns.oid=p.pronamespace WHERE ns.nspname='aalynex_private' AND p.proname=n;
   def:=replace(def,'aalynex_private.'||n,'pg_temp.'||n);
   def:=replace(def,'public.projects','pg_temp.ax_pin_p');
   def:=replace(def,'public.messages','pg_temp.ax_pin_m');
   def:=replace(def,'public.conversations','pg_temp.ax_pin_c');
   def:=replace(def,'public.ax_project_order_intents','pg_temp.ax_pin_i');
   EXECUTE def;
 END LOOP;
 CREATE TRIGGER pin BEFORE INSERT ON pg_temp.ax_pin_i FOR EACH ROW EXECUTE FUNCTION pg_temp.ax_pin_order_revision();
 CREATE TRIGGER keep BEFORE UPDATE ON pg_temp.ax_pin_i FOR EACH ROW EXECUTE FUNCTION pg_temp.ax_keep_order_revision();
 CREATE TRIGGER lock_delivery BEFORE INSERT ON pg_temp.ax_pin_m FOR EACH ROW EXECUTE FUNCTION pg_temp.ax_lock_bound_delivery();
 INSERT INTO pg_temp.ax_pin_p VALUES('p',c,f),('legacy',c,f);
 INSERT INTO pg_temp.ax_pin_c VALUES(cv,c,f);
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',f,'role','authenticated')::text,true);
 PERFORM set_config('request.jwt.claim.sub',f::text,true);
 k:='users/'||f::text||'/projects/p/';
 -- Legacy-only new intents remain unbound.
 INSERT INTO pg_temp.ax_pin_i(project_id,creator_id,freelancer_id,state) VALUES('legacy',c,f,'creating') RETURNING * INTO got;
 IF got.ax_final_message_id IS NOT NULL THEN RAISE EXCEPTION 'Legacy compatibility regression'; END IF;
 -- One complete historic pair; supplied fake IDs are discarded.
 INSERT INTO pg_temp.ax_pin_m VALUES(p1,cv,f,c,'Project Preview: title',k||'preview/a.webm','2090-01-01'),
   (m1,cv,f,c,'Final Delivery',k||'final/a.mp4','2090-01-02');
 INSERT INTO pg_temp.ax_pin_i(project_id,creator_id,freelancer_id,state,ax_final_message_id) VALUES('p',c,f,'creating',other) RETURNING * INTO got;
 IF got.ax_final_message_id IS DISTINCT FROM m1 OR got.ax_preview_message_id IS DISTINCT FROM p1 OR got.ax_final_file_key IS DISTINCT FROM k||'final/a.mp4' OR got.ax_preview_file_key IS DISTINCT FROM k||'preview/a.webm' THEN RAISE EXCEPTION 'Snapshot regression'; END IF;
 -- State transitions do not change snapshot; direct mutation is rejected.
 UPDATE pg_temp.ax_pin_i SET state='verified' WHERE project_id='p';
 denied:=false;
 BEGIN UPDATE pg_temp.ax_pin_i SET ax_final_message_id=other WHERE project_id='p';
 EXCEPTION WHEN invalid_parameter_value THEN denied:=true; END;
 IF NOT denied THEN RAISE EXCEPTION 'Mutable snapshot'; END IF;
 denied:=false;
 BEGIN INSERT INTO pg_temp.ax_pin_m VALUES(p2,cv,f,c,'Project Preview: new',k||'preview/b.webm','2090-01-03');
 EXCEPTION WHEN check_violation THEN denied:=true; END;
 IF NOT denied THEN RAISE EXCEPTION 'Bound revision replacement allowed'; END IF;
 INSERT INTO pg_temp.ax_pin_m VALUES(other,cv,f,c,'Ordinary chat',k||'chat/c.mp4','2090-01-03');
 -- Reset only synthetic intents to exercise revision selection.
 DELETE FROM pg_temp.ax_pin_i WHERE project_id='p';
 INSERT INTO pg_temp.ax_pin_m VALUES(p2,cv,f,c,'Project Preview: new',k||'preview/b.webm','2090-01-03');
 denied:=false;
 BEGIN INSERT INTO pg_temp.ax_pin_i(project_id,creator_id,freelancer_id,state) VALUES('p',c,f,'creating');
 EXCEPTION WHEN invalid_parameter_value THEN denied:=true; END;
 IF NOT denied THEN RAISE EXCEPTION 'Incomplete revision allowed'; END IF;
 INSERT INTO pg_temp.ax_pin_m VALUES(m2,cv,f,c,'Final Delivery [AXPV:'||p2::text||']',k||'final/b.mp4','2090-01-04');
 INSERT INTO pg_temp.ax_pin_i(project_id,creator_id,freelancer_id,state) VALUES('p',c,f,'creating') RETURNING * INTO got;
 IF got.ax_final_message_id IS DISTINCT FROM m2 OR got.ax_preview_message_id IS DISTINCT FROM p2 THEN RAISE EXCEPTION 'Latest explicit pair regression'; END IF;
 DELETE FROM pg_temp.ax_pin_i WHERE project_id='p';
 UPDATE pg_temp.ax_pin_m SET text='Final Delivery [AXPV:'||p1::text||']' WHERE id=m2;
 denied:=false;
 BEGIN INSERT INTO pg_temp.ax_pin_i(project_id,creator_id,freelancer_id,state) VALUES('p',c,f,'creating');
 EXCEPTION WHEN invalid_parameter_value THEN denied:=true; END;
 IF NOT denied THEN RAISE EXCEPTION 'Cross-revision marker accepted'; END IF;
 UPDATE pg_temp.ax_pin_m SET text='Final Delivery' WHERE id=m2;
 INSERT INTO pg_temp.ax_pin_m VALUES(gen_random_uuid(),cv,f,c,'Project Preview: ambiguous',k||'preview/extra.webm','2090-01-03 12:00');
 denied:=false;
 BEGIN INSERT INTO pg_temp.ax_pin_i(project_id,creator_id,freelancer_id,state) VALUES('p',c,f,'creating');
 EXCEPTION WHEN invalid_parameter_value THEN denied:=true; END;
 IF NOT denied THEN RAISE EXCEPTION 'Ambiguous preview accepted'; END IF;
 IF has_function_privilege('authenticated','aalynex_private.ax_pin_order_revision()','EXECUTE') OR has_function_privilege('anon','aalynex_private.ax_lock_bound_delivery()','EXECUTE') OR has_function_privilege('authenticated','aalynex_private.ax_keep_order_revision()','EXECUTE') THEN RAISE EXCEPTION 'Unexpected trigger ACL'; END IF;
 PERFORM set_config('request.jwt.claims',coalesce(old_claims,''),true);
 PERFORM set_config('request.jwt.claim.sub',coalesce(old_sub,''),true);
 DROP TRIGGER pin ON pg_temp.ax_pin_i; DROP TRIGGER keep ON pg_temp.ax_pin_i; DROP TRIGGER lock_delivery ON pg_temp.ax_pin_m;
 DROP FUNCTION pg_temp.ax_pin_order_revision(); DROP FUNCTION pg_temp.ax_keep_order_revision(); DROP FUNCTION pg_temp.ax_lock_bound_delivery();
END $test$;

CREATE TRIGGER ax_pin_order_revision_trg BEFORE INSERT ON public.ax_project_order_intents FOR EACH ROW EXECUTE FUNCTION aalynex_private.ax_pin_order_revision();
CREATE TRIGGER ax_keep_order_revision_trg BEFORE UPDATE ON public.ax_project_order_intents FOR EACH ROW EXECUTE FUNCTION aalynex_private.ax_keep_order_revision();
CREATE TRIGGER ax_lock_bound_delivery_trg BEFORE INSERT ON public.messages FOR EACH ROW
 WHEN (NEW.file_url LIKE 'users/%/projects/%') EXECUTE FUNCTION aalynex_private.ax_lock_bound_delivery();
