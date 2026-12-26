-- WEK-01B.3A-R6: Block hard deletion of conversations with active credit holds.
-- Depends on credit_reservations (B.1) and conversation_runs.reservation_id (B.2).
-- Must be applied after migration_reservation_credits.sql and migration_wek01b2_durable_admission.sql.

CREATE OR REPLACE FUNCTION public.block_conversation_delete_with_active_hold()
RETURNS TRIGGER AS $$
DECLARE
    v_active_holds INTEGER;
BEGIN
    SELECT count(*) INTO v_active_holds
    FROM public.conversation_runs cr
    JOIN public.credit_reservations cr2 ON cr2.id = cr.reservation_id
    WHERE cr.conversation_id = OLD.id
      AND cr2.status = 'active';

    IF v_active_holds > 0 THEN
        RAISE EXCEPTION 'Cannot delete conversation with active credit holds'
            USING ERRCODE = 'check_violation';
    END IF;

    RETURN OLD;
END;
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS trg_block_conversation_delete_hold ON public.conversations;
CREATE TRIGGER trg_block_conversation_delete_hold
  BEFORE DELETE ON public.conversations
  FOR EACH ROW EXECUTE FUNCTION public.block_conversation_delete_with_active_hold();
