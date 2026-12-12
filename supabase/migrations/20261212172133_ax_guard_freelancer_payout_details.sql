SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='30s';
-- Preserve owner/finance read policies; restrict ordinary writes to actual freelancers.
REVOKE ALL ON public.freelancer_payout FROM anon;
REVOKE DELETE ON public.freelancer_payout FROM authenticated;
CREATE POLICY ax_payout_freelancer_insert ON public.freelancer_payout AS RESTRICTIVE FOR INSERT TO authenticated
 WITH CHECK (freelancer_id=(select auth.uid()) AND EXISTS(SELECT 1 FROM public.profiles p WHERE p.id=freelancer_id AND p.role='freelancer'));
CREATE POLICY ax_payout_freelancer_update ON public.freelancer_payout AS RESTRICTIVE FOR UPDATE TO authenticated
 USING (freelancer_id=(select auth.uid()) AND EXISTS(SELECT 1 FROM public.profiles p WHERE p.id=freelancer_id AND p.role='freelancer'))
 WITH CHECK (freelancer_id=(select auth.uid()) AND EXISTS(SELECT 1 FROM public.profiles p WHERE p.id=freelancer_id AND p.role='freelancer'));
CREATE FUNCTION aalynex_private.ax_validate_payout_details()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $fn$
DECLARE check_upi boolean:=true; check_bank boolean:=true;
BEGIN
 IF TG_OP='UPDATE' THEN
  IF NEW.freelancer_id IS DISTINCT FROM OLD.freelancer_id THEN
   RAISE EXCEPTION 'Payout account owner cannot change' USING ERRCODE='23514';
  END IF;
  check_upi:=NEW.upi_id IS DISTINCT FROM OLD.upi_id;
  check_bank:=ROW(NEW.bank_account_name,NEW.bank_account_number,NEW.ifsc_code) IS DISTINCT FROM ROW(OLD.bank_account_name,OLD.bank_account_number,OLD.ifsc_code);
  IF NOT check_upi AND NOT check_bank THEN NEW.updated_at:=OLD.updated_at; RETURN NEW; END IF;
 END IF;
 IF check_upi AND coalesce(NEW.upi_id,'')<>'' AND
  (length(NEW.upi_id)>255 OR NEW.upi_id !~ '^[A-Za-z0-9._+-]+@[A-Za-z0-9.-]+$') THEN
  RAISE EXCEPTION 'Invalid UPI address format' USING ERRCODE='23514';
 END IF;
 IF check_bank AND ROW(coalesce(NEW.bank_account_name,''),coalesce(NEW.bank_account_number,''),coalesce(NEW.ifsc_code,'')) IS DISTINCT FROM ROW('','','') THEN
  IF coalesce(length(btrim(NEW.bank_account_name)),0)=0 OR length(NEW.bank_account_name)>200 OR NEW.bank_account_name ~ '[[:cntrl:]]'
   OR coalesce(NEW.bank_account_number,'') !~ '^[0-9]{6,18}$'
   OR coalesce(NEW.ifsc_code,'') !~ '^[A-Z]{4}0[A-Z0-9]{6}$' THEN
   RAISE EXCEPTION 'Enter complete bank details with valid account and IFSC format' USING ERRCODE='23514';
  END IF;
 END IF;
 NEW.updated_at:=now();
 RETURN NEW;
END $fn$;
REVOKE ALL ON FUNCTION aalynex_private.ax_validate_payout_details() FROM PUBLIC,anon,authenticated,service_role;
-- Isolated tests use the actual trigger body, including unchanged legacy fields.
CREATE TEMP TABLE ax_payout_test(freelancer_id uuid PRIMARY KEY,upi_id text,bank_account_name text,bank_account_number text,ifsc_code text,updated_at timestamptz) ON COMMIT DROP;
DO $test$
DECLARE u uuid:=gen_random_uuid(); v uuid:=gen_random_uuid(); t record; denied boolean;
BEGIN
 INSERT INTO pg_temp.ax_payout_test VALUES(u,'legacy-invalid','Old','1','OLD',now());
 CREATE TRIGGER ax_test BEFORE INSERT OR UPDATE ON pg_temp.ax_payout_test FOR EACH ROW EXECUTE FUNCTION aalynex_private.ax_validate_payout_details();
 UPDATE pg_temp.ax_payout_test SET updated_at='2000-01-01' WHERE freelancer_id=u;
 IF EXISTS(SELECT 1 FROM pg_temp.ax_payout_test WHERE updated_at='2000-01-01') THEN RAISE EXCEPTION 'Timestamp spoof accepted'; END IF;
 UPDATE pg_temp.ax_payout_test SET upi_id='example@upi' WHERE freelancer_id=u;
 IF NOT EXISTS(SELECT 1 FROM pg_temp.ax_payout_test WHERE freelancer_id=u AND ifsc_code='OLD') THEN RAISE EXCEPTION 'Legacy bank details changed'; END IF;
 UPDATE pg_temp.ax_payout_test SET bank_account_name='Example Name',bank_account_number='000123456789',ifsc_code='ABCD0123456' WHERE freelancer_id=u;
 FOR t IN SELECT * FROM (VALUES
 ('bad UPI','bad','Example','123456','ABCD0123456'),
 ('missing bank name','example@upi','','123456','ABCD0123456'),
 ('invalid account','example@upi','Example','12x456','ABCD0123456'),
 ('short account','example@upi','Example','123','ABCD0123456'),
 ('wrong IFSC','example@upi','Example','123456','ABCD1123456')
 ) a(label,upi,holder,acc,ifsc) LOOP
  denied:=false;
  BEGIN INSERT INTO pg_temp.ax_payout_test VALUES(v,t.upi,t.holder,t.acc,t.ifsc,NULL); EXCEPTION WHEN check_violation THEN denied:=true; END;
  IF NOT denied THEN RAISE EXCEPTION 'Payout validation regression: %',t.label; END IF;
 END LOOP;
 denied:=false;
 BEGIN UPDATE pg_temp.ax_payout_test SET freelancer_id=v WHERE freelancer_id=u; EXCEPTION WHEN check_violation THEN denied:=true; END;
 IF NOT denied THEN RAISE EXCEPTION 'Payout owner changed'; END IF;
 INSERT INTO pg_temp.ax_payout_test VALUES(v,'','','','',NULL);
 UPDATE pg_temp.ax_payout_test SET bank_account_name='',bank_account_number='',ifsc_code='' WHERE freelancer_id=u;
 IF NOT EXISTS(SELECT 1 FROM pg_temp.ax_payout_test WHERE freelancer_id=u AND bank_account_number='' AND upi_id='example@upi') THEN RAISE EXCEPTION 'Bank removal regression'; END IF;
 IF has_table_privilege('anon','public.freelancer_payout','SELECT') OR has_table_privilege('authenticated','public.freelancer_payout','DELETE') OR has_function_privilege('authenticated','aalynex_private.ax_validate_payout_details()','EXECUTE') THEN RAISE EXCEPTION 'Payout ACL regression'; END IF;
END $test$;
CREATE TRIGGER ax_validate_payout_details_trg BEFORE INSERT OR UPDATE ON public.freelancer_payout
 FOR EACH ROW EXECUTE FUNCTION aalynex_private.ax_validate_payout_details();
