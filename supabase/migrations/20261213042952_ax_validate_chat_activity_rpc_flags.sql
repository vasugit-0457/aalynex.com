SET LOCAL lock_timeout='3s';
CREATE OR REPLACE FUNCTION public.axv8_set_active_chat(p_conversation_id uuid, p_active boolean)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE v_uid uuid := auth.uid();
BEGIN
 IF v_uid IS NULL THEN RAISE EXCEPTION 'Authentication required' USING ERRCODE='42501'; END IF;
 IF p_active IS NULL THEN RAISE EXCEPTION 'Invalid activity flag' USING ERRCODE='22023'; END IF;
 IF p_active THEN
  IF p_conversation_id IS NULL OR NOT EXISTS(SELECT 1 FROM public.conversations c WHERE c.id=p_conversation_id AND v_uid IN (c.user1_id,c.user2_id)) THEN
    RAISE EXCEPTION 'Conversation access denied' USING ERRCODE='42501';
  END IF;
  INSERT INTO public.axv8_active_chats(user_id,conversation_id,expires_at) VALUES(v_uid,p_conversation_id,now()+interval '45 seconds')
  ON CONFLICT(user_id) DO UPDATE SET conversation_id=excluded.conversation_id,expires_at=excluded.expires_at;
 ELSE
  DELETE FROM public.axv8_active_chats WHERE user_id=v_uid AND (p_conversation_id IS NULL OR conversation_id=p_conversation_id);
 END IF;
END $function$;

CREATE OR REPLACE FUNCTION public.axv8_set_typing(p_conversation_id uuid, p_typing boolean)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE v_uid uuid := auth.uid();
BEGIN
 IF v_uid IS NULL OR p_conversation_id IS NULL OR NOT EXISTS (
  SELECT 1 FROM public.conversations c WHERE c.id=p_conversation_id AND v_uid IN(c.user1_id,c.user2_id)
 ) THEN RAISE EXCEPTION 'Conversation access denied' USING ERRCODE='42501'; END IF;
 IF p_typing IS NULL THEN RAISE EXCEPTION 'Invalid activity flag' USING ERRCODE='22023'; END IF;
 IF p_typing THEN
  INSERT INTO public.axv8_typing_status(conversation_id,user_id,expires_at)
  VALUES(p_conversation_id,v_uid,now()+interval '5 seconds')
  ON CONFLICT(conversation_id,user_id) DO UPDATE SET expires_at=excluded.expires_at;
 ELSE
  DELETE FROM public.axv8_typing_status WHERE conversation_id=p_conversation_id AND user_id=v_uid;
 END IF;
END $function$;
