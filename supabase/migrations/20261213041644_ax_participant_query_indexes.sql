SET LOCAL lock_timeout='3s';
-- Support participant-based RLS filters and chronological message lookups.
CREATE INDEX ax_conversations_user2_idx ON public.conversations(user2_id);
CREATE INDEX ax_payments_creator_idx ON public.payments(creator_id);
CREATE INDEX ax_payments_freelancer_idx ON public.payments(freelancer_id);
CREATE INDEX ax_messages_participants_time_idx ON public.messages(sender_id,receiver_id,created_at,id);
