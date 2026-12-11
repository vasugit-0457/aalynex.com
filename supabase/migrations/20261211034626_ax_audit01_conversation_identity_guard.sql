-- Audit 01: prevent conversation identity reassignment.
-- Existing INSERT/SELECT policies and conversation/message data are unchanged.
SET LOCAL lock_timeout = '3s';

CREATE FUNCTION public.ax_guard_conversation_identity()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $guard$
BEGIN
  IF NEW.id IS DISTINCT FROM OLD.id
     OR NEW.user1_id IS DISTINCT FROM OLD.user1_id
     OR NEW.user2_id IS DISTINCT FROM OLD.user2_id THEN
    RAISE EXCEPTION 'Conversation identity and participants are immutable'
      USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$guard$;

-- Exercise the exact guard using isolated synthetic rows, never real conversations.
CREATE TEMP TABLE ax_audit01_guard_check (
  id uuid PRIMARY KEY,
  user1_id uuid NOT NULL,
  user2_id uuid NOT NULL,
  created_at timestamptz
) ON COMMIT DROP;
CREATE TRIGGER ax_audit01_test_guard
BEFORE UPDATE ON ax_audit01_guard_check
FOR EACH ROW EXECUTE FUNCTION public.ax_guard_conversation_identity();

DO $test$
DECLARE
  a uuid := '00000000-0000-4000-8000-000000000001';
  b uuid := '00000000-0000-4000-8000-000000000002';
  c uuid := '00000000-0000-4000-8000-000000000003';
  row_id uuid := '00000000-0000-4000-8000-000000000004';
BEGIN
  INSERT INTO pg_temp.ax_audit01_guard_check VALUES (row_id, a, b, now());
  UPDATE pg_temp.ax_audit01_guard_check SET user1_id = a, user2_id = b WHERE id = row_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Guard regression: unchanged membership failed'; END IF;
  BEGIN
    UPDATE pg_temp.ax_audit01_guard_check SET user1_id = c WHERE id = row_id;
    RAISE EXCEPTION 'Guard regression: user1 reassignment allowed';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    UPDATE pg_temp.ax_audit01_guard_check SET user2_id = c WHERE id = row_id;
    RAISE EXCEPTION 'Guard regression: user2 reassignment allowed';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    UPDATE pg_temp.ax_audit01_guard_check SET id = c WHERE id = row_id;
    RAISE EXCEPTION 'Guard regression: ID reassignment allowed';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    UPDATE pg_temp.ax_audit01_guard_check SET user1_id = b, user2_id = a WHERE id = row_id;
    RAISE EXCEPTION 'Guard regression: participant swap allowed';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  IF NOT EXISTS (SELECT 1 FROM pg_temp.ax_audit01_guard_check WHERE id = row_id AND user1_id = a AND user2_id = b) THEN
    RAISE EXCEPTION 'Guard regression: membership changed';
  END IF;
END;
$test$;
DROP TABLE pg_temp.ax_audit01_guard_check;

CREATE TRIGGER ax_conversation_identity_guard_trg
BEFORE UPDATE ON public.conversations
FOR EACH ROW EXECUTE FUNCTION public.ax_guard_conversation_identity();

REVOKE EXECUTE ON FUNCTION public.ax_guard_conversation_identity() FROM PUBLIC, anon, authenticated;
