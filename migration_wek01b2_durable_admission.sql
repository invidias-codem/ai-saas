-- WEK-01B.2: Durable admission and transactional dispatch outbox
-- Extends conversation_runs with credit reservation binding and
-- admission/ack/release RPCs for atomic execution admission.

-- 1. Add reservation_id to conversation_runs (bind credit reservation to execution identity)
ALTER TABLE public.conversation_runs
ADD COLUMN IF NOT EXISTS reservation_id uuid;

-- R3: workspace_id already exists on conversation_runs (uuid, references workspaces.id)
--     admit_execution now accepts p_workspace_id to populate it.

-- D07: foreign key + uniqueness on reservation_id (one reservation per run)
ALTER TABLE public.conversation_runs
DROP CONSTRAINT IF EXISTS conversation_runs_reservation_id_key;
ALTER TABLE public.conversation_runs
ADD CONSTRAINT conversation_runs_reservation_id_key UNIQUE (reservation_id);

ALTER TABLE public.conversation_runs
DROP CONSTRAINT IF EXISTS fk_conversation_runs_reservation;
ALTER TABLE public.conversation_runs
ADD CONSTRAINT fk_conversation_runs_reservation
FOREIGN KEY (reservation_id) REFERENCES public.credit_reservations(id);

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
    p_metadata JSONB DEFAULT '{}'::jsonb,
    p_workspace_id UUID DEFAULT NULL
)
RETURNS JSONB AS $$
DECLARE
    v_run_id UUID;
    v_reservation_id UUID;
    v_existing_run UUID;
    v_existing_workspace UUID;
    v_current_balance INTEGER;
    v_reserved INTEGER;
    v_status TEXT;
    v_conv_exists INTEGER;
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

    -- D06: verify conversation exists AND user owns it
    SELECT COUNT(*) INTO v_conv_exists
    FROM public.conversations
    WHERE id = p_conversation_id
      AND user_id = p_user_id;

    IF v_conv_exists = 0 THEN
        RETURN jsonb_build_object(
            'success', false,
            'error', 'Conversation not found or not owned by user',
            'run_id', NULL,
            'reservation_id', NULL
        );
    END IF;

    -- D05: lock credit account FIRST, then check duplicate (eliminates race window)
    SELECT credit_balance, reserved_credits INTO v_current_balance, v_reserved
    FROM public.supporter_credits
    WHERE user_id = p_user_id
    FOR UPDATE;

    -- Idempotency: one run per (user, conversation, request_key)
    SELECT id, status, workspace_id INTO v_existing_run, v_status, v_existing_workspace
    FROM public.conversation_runs
    WHERE user_id = p_user_id
      AND conversation_id = p_conversation_id
      AND request_key = p_request_key;

    IF FOUND THEN
        -- R4: Workspace must match on duplicate admission (symmetric null comparison).
        -- A changed or omitted workspace on replay is rejected.
        IF v_existing_workspace IS DISTINCT FROM p_workspace_id THEN
            RETURN jsonb_build_object(
                'success', false,
                'error', 'Workspace mismatch on duplicate admission',
                'run_id', NULL,
                'reservation_id', NULL,
                'remaining_spendable', COALESCE(v_current_balance, 0) - COALESCE(v_reserved, 0)
            );
        END IF;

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

    IF v_current_balance IS NULL OR v_current_balance - COALESCE(v_reserved, 0) < p_amount THEN
        RETURN jsonb_build_object(
            'success', false,
            'error', 'Insufficient funds',
            'run_id', NULL,
            'reservation_id', NULL,
            'remaining_spendable', COALESCE(v_current_balance, 0) - COALESCE(v_reserved, 0)
        );
    END IF;

    -- Insert run record (queued) + advance event cursor
    INSERT INTO public.conversation_runs (
        user_id, conversation_id, request_key, status, phase, engine, workspace_id, created_at, updated_at,
        last_event_sequence
    )
    VALUES (
        p_user_id, p_conversation_id, p_request_key, 'queued', 'queued', p_engine, p_workspace_id, now(), now(), 1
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
    p_trigger_run_id TEXT,
    p_attempt_generation INTEGER DEFAULT NULL
)
RETURNS JSONB AS $$
DECLARE
    v_reservation_id UUID;
    v_amount INTEGER;
    v_status TEXT;
    v_user_id TEXT;
    v_current_balance INTEGER;
    v_reserved INTEGER;
    v_stored_trigger_id TEXT;
    v_dispatch_attempts INTEGER;
    v_leased_until TIMESTAMPTZ;
BEGIN
    -- Authorization: service_role ***
    IF (COALESCE(current_setting('request.jwt.claim.role', true), '') != 'service_role') THEN
        RETURN jsonb_build_object(
            'success', false,
            'error', 'Unauthorized',
            'run_id', NULL::text,
            'remaining_spendable', 0
        );
    END IF;

    -- Lock run row
    SELECT reservation_id, status, user_id, trigger_run_id, dispatch_attempts
      INTO v_reservation_id, v_status, v_user_id, v_stored_trigger_id, v_dispatch_attempts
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

    -- R5: Bind acknowledgement to the current attempt generation.
    -- Only enforce when a generation is explicitly supplied (worker path).
    -- Direct SQL calls without a generation are allowed only if no other worker
    -- has re-claimed (dispatch_attempts <= 1).
    IF p_attempt_generation IS NOT NULL THEN
        IF COALESCE(v_dispatch_attempts, 0) != p_attempt_generation THEN
            RETURN jsonb_build_object(
                'success', false,
                'error', 'Stale worker: attempt generation changed',
                'run_id', p_run_id::text,
                'remaining_spendable', 0
            );
        END IF;
    ELSIF COALESCE(v_dispatch_attempts, 0) > 1 THEN
        RETURN jsonb_build_object(
            'success', false,
            'error', 'Attempt generation required after reclaim',
            'run_id', p_run_id::text,
            'remaining_spendable', 0
        );
    END IF;

    -- R5: Reject acknowledgement when the lease is set AND expired — an expired
    -- worker is stale and cannot re-acknowledge. A NULL lease (no claim yet) is
    -- allowed for direct SQL calls.
    SELECT leased_until INTO v_leased_until FROM public.conversation_runs WHERE id = p_run_id;
    IF v_leased_until IS NOT NULL AND v_leased_until <= NOW() THEN
        RETURN jsonb_build_object(
            'success', false,
            'error', 'Lease expired or absent',
            'run_id', p_run_id::text,
            'remaining_spendable', 0
        );
    END IF;

    -- D01: reject terminal states — no resurrection
    IF v_status IN ('cancelled', 'failed', 'completed') THEN
        RETURN jsonb_build_object(
            'success', false,
            'error', 'Run is terminal',
            'run_id', p_run_id::text,
            'status', v_status
        );
    END IF;

    -- Idempotency: already acknowledged
    IF v_status = 'running' THEN
        -- D04: verify Trigger.dev execution identity matches original
        IF v_stored_trigger_id IS DISTINCT FROM p_trigger_run_id THEN
            RETURN jsonb_build_object(
                'success', false,
                'error', 'Trigger run ID mismatch',
                'run_id', p_run_id::text
            );
        END IF;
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

    -- R5.1: On a reconciled (queued) run, reject acknowledgement if the
    -- trigger_run_id is already set — meaning this generation was previously
    -- acknowledged before reconciliation cleared the lease. The worker must
    -- re-claim first (which clears trigger_run_id and increments generation).
    IF v_status = 'queued' AND v_stored_trigger_id IS NOT NULL THEN
        RETURN jsonb_build_object(
            'success', false,
            'error', 'Run reconciled — must re-claim before acknowledgement',
            'run_id', p_run_id::text,
            'remaining_spendable', 0
        );
    END IF;

    -- Must be queued to acknowledge
    IF v_status != 'queued' THEN
        RETURN jsonb_build_object(
            'success', false,
            'error', 'Run not queued',
            'run_id', p_run_id::text,
            'status', v_status
        );
    END IF;

    -- Require nonempty, non-whitespace trigger_run_id before state change
    IF p_trigger_run_id IS NULL OR p_trigger_run_id ~ '^\s*$' THEN
        RETURN jsonb_build_object(
            'success', false,
            'error', 'Trigger run ID required',
            'run_id', p_run_id::text
        );
    END IF;

    -- Update run: running + trigger_run_id + advance event cursor
    UPDATE public.conversation_runs
    SET status = 'running',
        trigger_run_id = p_trigger_run_id,
        started_at = now(),
        updated_at = now(),
        last_event_sequence = COALESCE((SELECT MAX(event_sequence) FROM public.conversation_run_events WHERE run_id = p_run_id), 0) + 1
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
    v_reservation_owner TEXT;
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

    -- Idempotency: already terminal (except running — D02)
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

    -- D02: cannot release a running execution — worker may still complete
    IF v_status = 'running' THEN
        RETURN jsonb_build_object(
            'success', false,
            'error', 'Cannot release running execution',
            'run_id', p_run_id::text,
            'remaining_spendable', 0
        );
    END IF;

    -- Lock reservation row and verify it belongs to this run's owner and is active
    SELECT amount, user_id INTO v_amount, v_reservation_owner
    FROM public.credit_reservations
    WHERE id = v_reservation_id AND status = 'active'
    FOR UPDATE;

    IF NOT FOUND THEN
        RETURN jsonb_build_object(
            'success', false,
            'error', 'No active reservation found',
            'run_id', p_run_id::text,
            'remaining_spendable', 0
        );
    END IF;

    -- Enforce owner relationship: reservation must belong to same user as the run
    IF v_reservation_owner IS DISTINCT FROM v_user_id THEN
        RETURN jsonb_build_object(
            'success', false,
            'error', 'Reservation owner mismatch',
            'run_id', p_run_id::text,
            'remaining_spendable', 0
        );
    END IF;

    -- Release credits inline (locked amount, owner-verified)
    UPDATE public.supporter_credits
    SET reserved_credits = reserved_credits - v_amount,
        updated_at = now()
    WHERE user_id = v_user_id;

    UPDATE public.credit_reservations
    SET status = 'released', released_at = now()
    WHERE id = v_reservation_id;

    -- Mark run cancelled (only after successful release) + advance event cursor
    UPDATE public.conversation_runs
    SET status = 'cancelled',
        error_code = p_reason,
        updated_at = now(),
        last_event_sequence = COALESCE((SELECT MAX(event_sequence) FROM public.conversation_run_events WHERE run_id = p_run_id), 0) + 1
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

-- R3: fail_execution_and_release — atomic failure + credit release
--    Marks the run failed AND releases the reservation credits in one
--    transaction. Used when a worker fails after acknowledgement (status = 'running')
--    so credits are never stranded. release_admission alone cannot release
--    credits for already-terminal runs (it returns success without releasing).
-- R5: Retire the obsolete two-argument overload on upgrade to avoid
--    signature ambiguity (SQLSTATE 42725). No CASCADE — dependents must be
--    dropped first if any exist.
DROP FUNCTION IF EXISTS public.fail_execution_and_release(uuid, text);

CREATE OR REPLACE FUNCTION public.fail_execution_and_release(
    p_run_id UUID,
    p_reason TEXT DEFAULT 'Execution failed',
    p_attempt_generation INTEGER DEFAULT NULL
)
RETURNS JSONB AS $$
DECLARE
    v_reservation_id UUID;
    v_amount INTEGER;
    v_status TEXT;
    v_user_id TEXT;
    v_current_balance INTEGER;
    v_reserved INTEGER;
    v_reservation_owner TEXT;
    v_stored_trigger_id TEXT;
    v_dispatch_attempts INTEGER;
    v_leased_until TIMESTAMPTZ;
BEGIN
    -- Authorization: service_role ***
    IF (COALESCE(current_setting('request.jwt.claim.role', true), '') != 'service_role') THEN
        RETURN jsonb_build_object(
            'success', false,
            'error', 'Unauthorized',
            'run_id', NULL::text,
            'remaining_spendable', 0
        );
    END IF;

    -- Lock run row
    SELECT reservation_id, status, user_id, dispatch_attempts INTO v_reservation_id, v_status, v_user_id, v_dispatch_attempts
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

    -- Lock reservation row and verify it belongs to this run's owner and is active
    SELECT amount, user_id INTO v_amount, v_reservation_owner
    FROM public.credit_reservations
    WHERE id = v_reservation_id AND status = 'active'
    FOR UPDATE;

    IF NOT FOUND THEN
        RETURN jsonb_build_object(
            'success', false,
            'error', 'No active reservation found',
            'run_id', p_run_id::text,
            'remaining_spendable', 0
        );
    END IF;

    -- Enforce owner relationship: reservation must belong to same user as the run
    IF v_reservation_owner IS DISTINCT FROM v_user_id THEN
        RETURN jsonb_build_object(
            'success', false,
            'error', 'Reservation owner mismatch',
            'run_id', p_run_id::text,
            'remaining_spendable', 0
        );
    END IF;

    -- R4: Bind failure to the current execution attempt.
    -- Only enforce when a generation is explicitly supplied (worker path).
    -- When no generation is supplied (direct SQL), reject if another worker
    -- has re-claimed (dispatch_attempts > 1) — a stale worker cannot release
    -- a replacement's hold.
    IF p_attempt_generation IS NOT NULL THEN
        IF COALESCE(v_dispatch_attempts, 0) != p_attempt_generation THEN
            RETURN jsonb_build_object(
                'success', false,
                'error', 'Stale worker: attempt generation changed',
                'run_id', p_run_id::text,
                'remaining_spendable', 0
            );
        END IF;
    ELSIF COALESCE(v_dispatch_attempts, 0) > 1 THEN
        RETURN jsonb_build_object(
            'success', false,
            'error', 'Stale worker: run re-claimed by another attempt',
            'run_id', p_run_id::text,
            'remaining_spendable', 0
        );
    END IF;

    -- R5: Reject failure when the lease is set AND expired — an expired worker is stale.
    -- Check the database clock after lock acquisition. A NULL lease (no claim yet)
    -- is allowed for direct SQL calls.
    SELECT leased_until INTO v_leased_until FROM public.conversation_runs WHERE id = p_run_id;
    IF v_leased_until IS NOT NULL AND v_leased_until <= NOW() THEN
        RETURN jsonb_build_object(
            'success', false,
            'error', 'Lease expired or absent',
            'run_id', p_run_id::text,
            'remaining_spendable', 0
        );
    END IF;

    -- R5.1: On a reconciled (queued) run, reject failure release if the
    -- trigger_run_id is already set — meaning this generation was previously
    -- active before reconciliation cleared the lease.
    IF v_status = 'queued' THEN
        SELECT trigger_run_id INTO v_stored_trigger_id FROM public.conversation_runs WHERE id = p_run_id;
        IF v_stored_trigger_id IS NOT NULL THEN
            RETURN jsonb_build_object(
                'success', false,
                'error', 'Run reconciled — must re-claim before failure release',
                'run_id', p_run_id::text,
                'remaining_spendable', 0
            );
        END IF;
    END IF;

    -- Release credits inline (locked amount, owner-verified)
    UPDATE public.supporter_credits
    SET reserved_credits = reserved_credits - v_amount,
        updated_at = now()
    WHERE user_id = v_user_id;

    UPDATE public.credit_reservations
    SET status = 'released', released_at = now()
    WHERE id = v_reservation_id;

    -- Mark run failed (only after successful release)
    UPDATE public.conversation_runs
    SET status = 'failed',
        error_code = p_reason,
        updated_at = now(),
        last_event_sequence = COALESCE((SELECT MAX(event_sequence) FROM public.conversation_run_events WHERE run_id = p_run_id), 0) + 1
    WHERE id = p_run_id;

    -- Log failure event
    INSERT INTO public.conversation_run_events (
        run_id, event_sequence, event_kind, engine, payload, created_at
    )
    SELECT p_run_id,
           COALESCE((SELECT MAX(event_sequence) FROM public.conversation_run_events WHERE run_id = p_run_id), 0) + 1,
           'failed',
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
-- The R2 signature overlaps the defaulted R3 arguments on upgrade.
-- Drop only the superseded signature. Do not cascade dependent objects.
DROP FUNCTION IF EXISTS public.admit_execution(text, uuid, uuid, text, integer, text, text, jsonb);

REVOKE ALL ON FUNCTION public.admit_execution(text, uuid, uuid, text, integer, text, text, jsonb, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.admit_execution(text, uuid, uuid, text, integer, text, text, jsonb, uuid) TO service_role;

REVOKE ALL ON FUNCTION public.acknowledge_dispatch(uuid, text, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.acknowledge_dispatch(uuid, text, integer) TO service_role;

REVOKE ALL ON FUNCTION public.release_admission(uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.release_admission(uuid, text) TO service_role;

REVOKE ALL ON FUNCTION public.fail_execution_and_release(uuid, text, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fail_execution_and_release(uuid, text, integer) TO service_role;
