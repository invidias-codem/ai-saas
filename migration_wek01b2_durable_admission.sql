-- WEK-01B.2: Durable admission and transactional dispatch outbox
-- Extends conversation_runs with credit reservation binding and
-- admission/ack/release RPCs for atomic execution admission.

-- 1. Add reservation_id to conversation_runs (bind credit reservation to execution identity)
ALTER TABLE public.conversation_runs
ADD COLUMN IF NOT EXISTS reservation_id uuid;

-- 2. admit_execution — atomic admission + credit reservation
--    Returns { success, duplicate, run_id, reservation_id, remaining_spendable, error? }
CREATE OR REPLACE FUNCTION public.admit_execution(
    p_user_id TEXT,
    p_conversation_id UUID,
    p_request_key UUID,
    p_engine TEXT,
    p_amount INTEGER,
    p_idempotency_key TEXT,
    p_description TEXT DEFAULT 'Execution admission',
    p_metadata JSONB DEFAULT '{}'::jsonb
)
RETURNS JSONB AS $$
DECLARE
    v_run_id UUID;
    v_reservation_id UUID;
    v_existing_run UUID;
    v_current_balance INTEGER;
    v_reserved INTEGER;
    v_status TEXT;
BEGIN
    -- Authorization: service_role only
    IF (COALESCE(current_setting('request.jwt.claim.role', true), '') != 'service_role') THEN
        RETURN jsonb_build_object(
            'success', false,
            'error', 'Unauthorized',
            'run_id', NULL,
            'reservation_id', NULL
        );
    END IF;

    IF p_amount <= 0 THEN
        RETURN jsonb_build_object(
            'success', false,
            'error', 'Amount must be positive',
            'run_id', NULL,
            'reservation_id', NULL
        );
    END IF;

    -- Idempotency: one run per (user, conversation, request_key)
    SELECT id, status INTO v_existing_run, v_status
    FROM public.conversation_runs
    WHERE user_id = p_user_id
      AND conversation_id = p_conversation_id
      AND request_key = p_request_key;

    IF FOUND THEN
        SELECT reservation_id INTO v_reservation_id
        FROM public.conversation_runs
        WHERE id = v_existing_run;

        RETURN jsonb_build_object(
            'success', true,
            'duplicate', true,
            'run_id', v_existing_run,
            'reservation_id', v_reservation_id,
            'status', v_status,
            'remaining_spendable', 0
        );
    END IF;

    -- Lock & check spendable balance (balance - reserved)
    SELECT credit_balance, reserved_credits INTO v_current_balance, v_reserved
    FROM public.supporter_credits
    WHERE user_id = p_user_id
    FOR UPDATE;

    IF v_current_balance IS NULL OR v_current_balance - COALESCE(v_reserved, 0) < p_amount THEN
        RETURN jsonb_build_object(
            'success', false,
            'error', 'Insufficient funds',
            'run_id', NULL,
            'reservation_id', NULL,
            'remaining_spendable', COALESCE(v_current_balance, 0) - COALESCE(v_reserved, 0)
        );
    END IF;

    -- Insert run record (queued)
    INSERT INTO public.conversation_runs (
        user_id, conversation_id, request_key, status, phase, engine, created_at, updated_at
    )
    VALUES (
        p_user_id, p_conversation_id, p_request_key, 'queued', 'queued', p_engine, now(), now()
    )
    RETURNING id INTO v_run_id;

    -- Create credit reservation
    INSERT INTO public.credit_reservations (
        user_id, amount, status, idempotency_key, metadata, created_at
    )
    VALUES (
        p_user_id, p_amount, 'active', p_idempotency_key, p_metadata, now()
    )
    RETURNING id INTO v_reservation_id;

    -- Increase reserved_credits (funds locked, not yet charged)
    UPDATE public.supporter_credits
    SET reserved_credits = reserved_credits + p_amount,
        updated_at = now()
    WHERE user_id = p_user_id;

    -- Link reservation to run
    UPDATE public.conversation_runs
    SET reservation_id = v_reservation_id
    WHERE id = v_run_id;

    -- Log admission event
    INSERT INTO public.conversation_run_events (
        run_id, event_sequence, event_kind, engine, payload, created_at
    )
    VALUES (
        v_run_id, 1, 'queued', p_engine,
        jsonb_build_object('reservation_id', v_reservation_id, 'amount', p_amount),
        now()
    );

    RETURN jsonb_build_object(
        'success', true,
        'duplicate', false,
        'run_id', v_run_id,
        'reservation_id', v_reservation_id,
        'remaining_spendable', v_current_balance - COALESCE(v_reserved, 0) - p_amount
    );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- 3. acknowledge_dispatch — record Trigger.dev run id, mark running
--    Returns { success, duplicate, run_id, remaining_spendable, error? }
CREATE OR REPLACE FUNCTION public.acknowledge_dispatch(
    p_run_id UUID,
    p_trigger_run_id TEXT
)
RETURNS JSONB AS $$
DECLARE
    v_reservation_id UUID;
    v_amount INTEGER;
    v_status TEXT;
    v_user_id TEXT;
    v_current_balance INTEGER;
    v_reserved INTEGER;
BEGIN
    -- Authorization: service_role only
    IF (COALESCE(current_setting('request.jwt.claim.role', true), '') != 'service_role') THEN
        RETURN jsonb_build_object(
            'success', false,
            'error', 'Unauthorized',
            'run_id', NULL::text,
            'remaining_spendable', 0
        );
    END IF;

    -- Lock run row
    SELECT reservation_id, status, user_id INTO v_reservation_id, v_status, v_user_id
    FROM public.conversation_runs
    WHERE id = p_run_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RETURN jsonb_build_object(
            'success', false,
            'error', 'Run not found',
            'run_id', p_run_id::text,
            'remaining_spendable', 0
        );
    END IF;

    -- Idempotency: already acknowledged
    IF v_status = 'running' THEN
        SELECT credit_balance, reserved_credits INTO v_current_balance, v_reserved
        FROM public.supporter_credits
        WHERE user_id = v_user_id;
        RETURN jsonb_build_object(
            'success', true,
            'duplicate', true,
            'run_id', p_run_id::text,
            'remaining_spendable', COALESCE(v_current_balance, 0) - COALESCE(v_reserved, 0)
        );
    END IF;

    -- Update run: running + trigger_run_id
    UPDATE public.conversation_runs
    SET status = 'running',
        trigger_run_id = p_trigger_run_id,
        started_at = now(),
        updated_at = now()
    WHERE id = p_run_id;

    -- Log dispatch event
    INSERT INTO public.conversation_run_events (
        run_id, event_sequence, event_kind, engine, payload, created_at
    )
    SELECT p_run_id,
           COALESCE((SELECT MAX(event_sequence) FROM public.conversation_run_events WHERE run_id = p_run_id), 0) + 1,
           'started',
           cr.engine,
           jsonb_build_object('trigger_run_id', p_trigger_run_id),
           now()
    FROM public.conversation_runs cr
    WHERE cr.id = p_run_id;

    SELECT credit_balance, reserved_credits INTO v_current_balance, v_reserved
    FROM public.supporter_credits
    WHERE user_id = v_user_id;

    RETURN jsonb_build_object(
        'success', true,
        'duplicate', false,
        'run_id', p_run_id::text,
        'remaining_spendable', COALESCE(v_current_balance, 0) - COALESCE(v_reserved, 0)
    );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- 4. release_admission — release reservation, mark run cancelled/failed
--    Returns { success, run_id, remaining_spendable, error? }
CREATE OR REPLACE FUNCTION public.release_admission(
    p_run_id UUID,
    p_reason TEXT DEFAULT 'Dispatch failed'
)
RETURNS JSONB AS $$
DECLARE
    v_reservation_id UUID;
    v_amount INTEGER;
    v_status TEXT;
    v_user_id TEXT;
    v_current_balance INTEGER;
    v_reserved INTEGER;
BEGIN
    -- Authorization: service_role only
    IF (COALESCE(current_setting('request.jwt.claim.role', true), '') != 'service_role') THEN
        RETURN jsonb_build_object(
            'success', false,
            'error', 'Unauthorized',
            'run_id', NULL::text,
            'remaining_spendable', 0
        );
    END IF;

    -- Lock run row
    SELECT reservation_id, status, user_id INTO v_reservation_id, v_status, v_user_id
    FROM public.conversation_runs
    WHERE id = p_run_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RETURN jsonb_build_object(
            'success', false,
            'error', 'Run not found',
            'run_id', p_run_id::text,
            'remaining_spendable', 0
        );
    END IF;

    -- Idempotency: already terminal
    IF v_status IN ('cancelled', 'failed', 'completed') THEN
        SELECT credit_balance, reserved_credits INTO v_current_balance, v_reserved
        FROM public.supporter_credits
        WHERE user_id = v_user_id;
        RETURN jsonb_build_object(
            'success', true,
            'run_id', p_run_id::text,
            'remaining_spendable', COALESCE(v_current_balance, 0) - COALESCE(v_reserved, 0)
        );
    END IF;

    -- Get reservation amount before releasing
    SELECT amount INTO v_amount
    FROM public.credit_reservations
    WHERE id = v_reservation_id AND status = 'active';

    -- Release credits
    PERFORM public.release_credits(v_user_id, v_amount, v_reservation_id);

    -- Mark run cancelled
    UPDATE public.conversation_runs
    SET status = 'cancelled',
        error_code = p_reason,
        updated_at = now()
    WHERE id = p_run_id;

    -- Log release event
    INSERT INTO public.conversation_run_events (
        run_id, event_sequence, event_kind, engine, payload, created_at
    )
    SELECT p_run_id,
           COALESCE((SELECT MAX(event_sequence) FROM public.conversation_run_events WHERE run_id = p_run_id), 0) + 1,
           'cancelled',
           cr.engine,
           jsonb_build_object('reason', p_reason, 'reservation_id', v_reservation_id),
           now()
    FROM public.conversation_runs cr
    WHERE cr.id = p_run_id;

    SELECT credit_balance, reserved_credits INTO v_current_balance, v_reserved
    FROM public.supporter_credits
    WHERE user_id = v_user_id;

    RETURN jsonb_build_object(
        'success', true,
        'run_id', p_run_id::text,
        'remaining_spendable', COALESCE(v_current_balance, 0) - COALESCE(v_reserved, 0)
    );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- 5. Restrict all admission RPCs to service_role only
REVOKE ALL ON FUNCTION public.admit_execution(text, uuid, uuid, text, integer, text, text, jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.admit_execution(text, uuid, uuid, text, integer, text, text, jsonb) TO service_role;

REVOKE ALL ON FUNCTION public.acknowledge_dispatch(uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.acknowledge_dispatch(uuid, text) TO service_role;

REVOKE ALL ON FUNCTION public.release_admission(uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.release_admission(uuid, text) TO service_role;
