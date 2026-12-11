-- Audit 14/15: validate new or changed project terms, not historical deadlines.
SET LOCAL lock_timeout = '3s';
CREATE FUNCTION public.ax_guard_project_terms()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $guard$
BEGIN
  IF TG_OP = 'INSERT' OR NEW.budget IS DISTINCT FROM OLD.budget THEN
    IF NEW.budget IS NULL OR NEW.budget <= 0 THEN
      RAISE EXCEPTION 'Project budget must be a positive whole-rupee amount' USING ERRCODE = '23514';
    END IF;
  END IF;
  IF TG_OP = 'INSERT' OR NEW.deadline IS DISTINCT FROM OLD.deadline THEN
    IF NEW.deadline IS NULL OR NOT pg_catalog.isfinite(NEW.deadline)
       OR NEW.deadline < (pg_catalog.now() AT TIME ZONE 'Asia/Kolkata')::date
       OR NEW.deadline > DATE '9999-12-31' THEN
      RAISE EXCEPTION 'Project deadline must be a valid date, today or later (India time)' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END;
$guard$;
CREATE TEMP TABLE ax_audit_terms_check (budget integer, deadline date, note text) ON COMMIT DROP;
INSERT INTO pg_temp.ax_audit_terms_check VALUES (100, (now() AT TIME ZONE 'Asia/Kolkata')::date-30, 'historic');
CREATE TRIGGER ax_terms_test BEFORE INSERT OR UPDATE ON pg_temp.ax_audit_terms_check
FOR EACH ROW EXECUTE FUNCTION public.ax_guard_project_terms();
DO $test$
DECLARE t record; rejected boolean;
BEGIN
  FOR t IN SELECT * FROM (VALUES
    ('today', 'INSERT INTO pg_temp.ax_audit_terms_check VALUES (1, (now() AT TIME ZONE ''Asia/Kolkata'')::date, ''valid'')', true),
    ('future', 'INSERT INTO pg_temp.ax_audit_terms_check VALUES (500, (now() AT TIME ZONE ''Asia/Kolkata'')::date+10, ''valid'')', true),
    ('zero', 'INSERT INTO pg_temp.ax_audit_terms_check VALUES (0, current_date+10, ''invalid'')', false),
    ('negative', 'INSERT INTO pg_temp.ax_audit_terms_check VALUES (-1, current_date+10, ''invalid'')', false),
    ('null budget', 'INSERT INTO pg_temp.ax_audit_terms_check VALUES (NULL, current_date+10, ''invalid'')', false),
    ('null date', 'INSERT INTO pg_temp.ax_audit_terms_check VALUES (100, NULL, ''invalid'')', false),
    ('past', 'INSERT INTO pg_temp.ax_audit_terms_check VALUES (100, current_date-10, ''invalid'')', false),
    ('infinite', 'INSERT INTO pg_temp.ax_audit_terms_check VALUES (100, ''infinity'', ''invalid'')', false),
    ('outside UI range', 'INSERT INTO pg_temp.ax_audit_terms_check VALUES (100, ''10000-01-01'', ''invalid'')', false),
    ('historical unchanged deadline', 'UPDATE pg_temp.ax_audit_terms_check SET note=''historic updated'', deadline=deadline WHERE note=''historic''', true),
    ('historical budget negotiation', 'UPDATE pg_temp.ax_audit_terms_check SET budget=200 WHERE note=''historic updated''', true),
    ('invalid update', 'UPDATE pg_temp.ax_audit_terms_check SET budget=0 WHERE note=''historic updated''', false),
    ('invalid changed deadline', 'UPDATE pg_temp.ax_audit_terms_check SET deadline=current_date-2 WHERE note=''historic updated''', false),
    ('valid changed deadline', 'UPDATE pg_temp.ax_audit_terms_check SET deadline=current_date+10 WHERE note=''historic updated''', true)
  ) AS cases(label,statement,allowed)
  LOOP
    rejected:=false;
    BEGIN EXECUTE t.statement;
    EXCEPTION WHEN check_violation THEN rejected:=true;
    END;
    IF rejected=t.allowed THEN RAISE EXCEPTION 'Audit terms test failed: %',t.label; END IF;
  END LOOP;
END;
$test$;
DROP TABLE pg_temp.ax_audit_terms_check;
CREATE TRIGGER ax_project_terms_guard_trg BEFORE INSERT OR UPDATE ON public.projects
FOR EACH ROW EXECUTE FUNCTION public.ax_guard_project_terms();
REVOKE EXECUTE ON FUNCTION public.ax_guard_project_terms() FROM PUBLIC, anon, authenticated;
