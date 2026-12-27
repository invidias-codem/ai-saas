-- WEK-01B.3: Verified completion, atomic settlement, and recoverable dispatch
-- Extends conversation_runs with dispatch leasing and adds settle_execution,
-- claim_dispatch, and reconcile_abandoned_dispatches RPCs.

-- 1. Add dispatch lease columns to conversation_runs
ALTER TABLE public.conversation_runs
ADD COLUMN IF NOT EXISTS leased_until TIMESTAMPTZ;

ALTER TABLE public.conversation_runs
ADD COLUMN IF NOT EXISTS dispatch_attempts INTEGER DEFAULT 0;

-- 2. claim_dispatch — exclusive claim with bounded lease for recoverable dispatch
--    Only 'queued' runs with expired/no lease can be claimed.
--    Returns { success, dispatch_authorized, run_id, leased_until, dispatch_attempts, error? }
CREATE OR REPLACE FUNCTION public.claim_dispatch(
    p_run_id UUID,
    p_lease_ttl_seconds INTEGER DEFAULT 300
)
RETURNS JSONB AS $$
DECLARE
    v_status TEXT;
    v_user_id TEXT;
    v_leased_until TIMESTAMPTZ;
    v_dispatch_attempts INTEGER;
    v_new_lease TIMESTAMPTZ;
BEGIN
    -- Authorization: service_role only
    IF (COALESCE(current_setting('request.jwt.claim.role', true), '') != 'service_role') THEN
        RETURN jsonb_build_object(
            'success', false,
            'error', 'Unauthorized',
            'run_id', NULL::text
        );
    END IF;

    -- Reject null or non-positive lease duration
    IF p_lease_ttl_seconds IS NULL OR p_lease_ttl_seconds <= 0 THEN
        RETURN jsonb_build_object(
            'success', false,
            'error', 'Lease TTL must be positive',
            'run_id', NULL::text
        );
    END IF;

    -- Lock run row
    SELECT status, user_id INTO v_status, v_user_id
    FROM public.conversation_runs
    WHERE id = p_run_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RETURN jsonb_build_object(
            'success', false,
            'error', 'Run not found',
            'run_id', p_run_id::text
        );
    END IF;

    -- Only queued runs can be claimed for dispatch
    IF v_status != 'queued' THEN
        RETURN jsonb_build_object(
            'success', false,
            'error', 'Run not queued',
            'run_id', p_run_id::text,
            'status', v_status
        );
    END IF;

    -- Check if an active (unexpired) lease exists
    SELECT leased_until, dispatch_attempts INTO v_leased_until, v_dispatch_attempts
    FROM public.conversation_runs
    WHERE id = p_run_id;

    IF v_leased_until IS NOT NULL AND v_leased_until > NOW() THEN
        RETURN jsonb_build_object(
            'success', false,
            'error', 'Dispatch already claimed',
            'run_id', p_run_id::text,
            'leased_until', v_leased_until,
            'dispatch_attempts', COALESCE(v_dispatch_attempts, 0)
        );
    END IF;

    -- Retry ceiling: reject after max attempts
    IF COALESCE(v_dispatch_attempts, 0) >= 10 THEN
        RETURN jsonb_build_object(
            'success', false,
            'error', 'Dispatch retry ceiling exceeded',
            'run_id', p_run_id::text,
            'dispatch_attempts', COALESCE(v_dispatch_attempts, 0)
        );
    END IF;

    -- Claim: set lease, increment attempts, clear previous trigger identity
    v_new_lease := NOW() + (p_lease_ttl_seconds * interval '1 second');

    UPDATE public.conversation_runs
    SET leased_until = v_new_lease,
        dispatch_attempts = COALESCE(dispatch_attempts, 0) + 1,
        trigger_run_id = NULL,
        updated_at = NOW()
    WHERE id = p_run_id;

    RETURN jsonb_build_object(
        'success', true,
        'dispatch_authorized', true,
        'run_id', p_run_id::text,
        'leased_until', v_new_lease,
        'dispatch_attempts', COALESCE(v_dispatch_attempts, 0) + 1
    );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- 2b. renew_dispatch_lease — extend lease on a running run (worker heartbeats)
--    Only 'running' runs with an active lease can be renewed.
--    Prevents lease expiry from permitting overlapping provider execution (C06).
--    No parameter defaults: the 2-arg compatibility wrapper below supplies them.
CREATE OR REPLACE FUNCTION public.renew_dispatch_lease(
    p_run_id UUID,
    p_lease_ttl_seconds INTEGER,
    p_attempt_generation INTEGER
)
RETURNS JSONB AS $$
DECLARE
    v_status TEXT;
    v_leased_until TIMESTAMPTZ;
    v_new_lease TIMESTAMPTZ;
    v_dispatch_attempts INTEGER;
BEGIN
    -- Authorization: service_role ***
    IF (COALESCE(current_setting('request.jwt.claim.role', true), '') != 'service_role') THEN
        RETURN jsonb_build_object(
            'success', false,
            'error', 'Unauthorized',
            'run_id', NULL::text
        );
    END IF;

    -- Reject null or non-positive lease duration
    IF p_lease_ttl_seconds IS NULL OR p_lease_ttl_seconds <= 0 THEN
        RETURN jsonb_build_object(
            'success', false,
            'error', 'Lease TTL must be positive',
            'run_id', p_run_id::text
        );
    END IF;

    -- Lock run row
    SELECT status, leased_until, dispatch_attempts INTO v_status, v_leased_until, v_dispatch_attempts
    FROM public.conversation_runs
    WHERE id = p_run_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RETURN jsonb_build_object(
            'success', false,
            'error', 'Run not found',
            'run_id', p_run_id::text
        );
    END IF;

    -- R5: Bind renewal to the current attempt generation under the lock.
    -- Only enforce when a generation is explicitly supplied (worker path).
    -- When no generation is supplied (direct SQL), reject if another worker
    -- has re-claimed (dispatch_attempts > 1).
    IF p_attempt_generation IS NOT NULL THEN
        IF COALESCE(v_dispatch_attempts, 0) != p_attempt_generation THEN
            RETURN jsonb_build_object(
                'success', false,
                'error', 'Stale worker: attempt generation changed',
                'run_id', p_run_id::text
            );
        END IF;
    ELSIF COALESCE(v_dispatch_attempts, 0) > 1 THEN
        RETURN jsonb_build_object(
            'success', false,
            'error', 'Stale worker: run re-claimed by another attempt',
            'run_id', p_run_id::text
        );
    END IF;

    -- Only running runs with an active lease can be renewed
    IF v_status != 'running' THEN
        RETURN jsonb_build_object(
            'success', false,
            'error', 'Run not running',
            'run_id', p_run_id::text,
            'status', v_status
        );
    END IF;

    IF v_leased_until IS NULL OR v_leased_until <= NOW() THEN
        RETURN jsonb_build_object(
            'success', false,
            'error', 'Lease expired or absent',
            'run_id', p_run_id::text
        );
    END IF;

    -- Renew: extend lease
    v_new_lease := NOW() + (p_lease_ttl_seconds * interval '1 second');

    UPDATE public.conversation_runs
    SET leased_until = v_new_lease,
        updated_at = NOW()
    WHERE id = p_run_id;

    RETURN jsonb_build_object(
        'success', true,
        'run_id', p_run_id::text,
        'leased_until', v_new_lease
    );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- 3. reconcile_abandoned_dispatches — clear expired leases on queued runs
--    Makes abandoned (never-acked) dispatches reclaimable without releasing
--    reservations (reservation stays held until explicit release or settlement).
--    Returns { success, released, error? }
CREATE OR REPLACE FUNCTION public.reconcile_abandoned_dispatches()
RETURNS JSONB AS $$
DECLARE
    v_released INTEGER DEFAULT 0;
    v_queued_released INTEGER DEFAULT 0;
    v_running_released INTEGER DEFAULT 0;
BEGIN
    -- Authorization: service_role only
    IF (COALESCE(current_setting('request.jwt.claim.role', true), '') != 'service_role') THEN
        RETURN jsonb_build_object(
            'success', false,
            'error', 'Unauthorized',
            'released', 0
        );
    END IF;

    -- Clear expired leases on queued runs (makes them reclaimable)
    UPDATE public.conversation_runs
    SET leased_until = NULL,
        updated_at = NOW()
    WHERE status = 'queued'
      AND leased_until IS NOT NULL
      AND leased_until < NOW();

    GET DIAGNOSTICS v_queued_released = ROW_COUNT;

    -- Reset expired leases on running runs back to queued (worker crashed mid-execution)
    -- Lease expiry is the signal that the worker is gone; the run becomes reclaimable.
    UPDATE public.conversation_runs
    SET leased_until = NULL,
        status = 'queued',
        updated_at = NOW()
    WHERE status = 'running'
      AND leased_until IS NOT NULL
      AND leased_until < NOW();

    GET DIAGNOSTICS v_running_released = ROW_COUNT;

    v_released := v_queued_released + v_running_released;

    RETURN jsonb_build_object(
        'success', true,
        'released', v_released
    );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- 4. settle_execution — atomic completion + financial settlement
--    Verifies the run is running with matching trigger_run_id, the linked
--    reservation is active, then debits balance, marks reservation settled,
--    and marks the run completed — all in one transaction.
--    Returns { success, duplicate, run_id, remaining_spendable, error? }
CREATE OR REPLACE FUNCTION public.settle_execution(
    p_run_id UUID,
    p_trigger_run_id TEXT,
    p_idempotency_key TEXT,
    p_metadata JSONB DEFAULT '{}'::jsonb,
    p_attempt_generation INTEGER DEFAULT NULL,
    p_recover_saved BOOLEAN DEFAULT FALSE
)
RETURNS JSONB AS $$
DECLARE
    v_reservation_id UUID;
    v_amount INTEGER;
    v_status TEXT;
    v_user_id TEXT;
    v_reservation_status TEXT;
    v_current_balance INTEGER;
    v_reserved INTEGER;
    v_dispatch_attempts INTEGER;
    v_leased_until TIMESTAMPTZ;
BEGIN
    -- Authorization: service_role ***
    IF (COALESCE(current_setting('request.jwt.claim.role', true), '') != 'service_role') THEN
        RETURN jsonb_build_object(
            'success', false,
            'error', 'Unauthorized',
            'run_id', NULL::text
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
            'run_id', p_run_id::text
        );
    END IF;

    -- Idempotency: already completed — verify settlement actually occurred
    IF v_status = 'completed' THEN
        -- Reject null/blank worker identity on replay (fail closed)
        IF p_trigger_run_id IS NULL OR p_trigger_run_id ~ '^\s*$' THEN
            RETURN jsonb_build_object(
                'success', false,
                'error', 'Trigger run ID required',
                'run_id', p_run_id::text
            );
        END IF;
        -- Validate accepted worker before returning duplicate success
        IF (SELECT trigger_run_id FROM public.conversation_runs WHERE id = p_run_id) IS DISTINCT FROM p_trigger_run_id THEN
            RETURN jsonb_build_object(
                'success', false,
                'error', 'Trigger run ID mismatch',
                'run_id', p_run_id::text
            );
        END IF;
        -- Validate ledger regardless of caller key presence
        IF EXISTS (
            SELECT 1 FROM public.credit_transactions
            WHERE user_id = v_user_id
              AND idempotency_key = 'settle:' || p_run_id::text
              AND transaction_type = 'SETTLEMENT'
        ) THEN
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
        RETURN jsonb_build_object(
            'success', false,
            'error', 'Completed run has no settlement record',
            'run_id', p_run_id::text
        );
    END IF;

    -- Must be running (acknowledged dispatch)
    IF v_status != 'running' THEN
        -- Settlement-only recovery of an acknowledged result after reconciliation.
        -- No fresh claim, no identity change and no provider attempt consumed.
        -- All checks below execute under the same run lock as the debit.
        IF p_recover_saved IS TRUE THEN
            IF NOT EXISTS (
                SELECT 1 FROM public.conversation_runs
                WHERE id = p_run_id AND status = 'queued' AND leased_until IS NULL
                  AND dispatch_attempts > 0 AND dispatch_attempts = p_attempt_generation
                  AND trigger_run_id = p_trigger_run_id
                  AND result_ref = ('trigger:' || p_trigger_run_id)
            ) THEN
                RETURN jsonb_build_object('success', false, 'error', 'Saved recovery mismatch',
                                          'run_id', p_run_id::text);
            END IF;
            -- Skip lease check for recovery (lease was cleared by reconciliation)
        ELSE
            RETURN jsonb_build_object(
                'success', false,
                'error', 'Run not running',
                'run_id', p_run_id::text,
                'status', v_status
            );
        END IF;
    END IF;

    -- R5: Bind settlement to the current attempt generation under the lock.
    -- Only enforce when a generation is explicitly supplied (worker path).
    -- Direct SQL calls without a generation are allowed only if no other worker
    -- has re-claimed (dispatch_attempts <= 1).
    SELECT dispatch_attempts, leased_until INTO v_dispatch_attempts, v_leased_until
    FROM public.conversation_runs
    WHERE id = p_run_id;

    IF p_attempt_generation IS NOT NULL THEN
        IF COALESCE(v_dispatch_attempts, 0) != p_attempt_generation THEN
            RETURN jsonb_build_object(
                'success', false,
                'error', 'Stale worker: attempt generation changed',
                'run_id', p_run_id::text
            );
        END IF;
    ELSIF COALESCE(v_dispatch_attempts, 0) > 1 THEN
        RETURN jsonb_build_object(
            'success', false,
            'error', 'Attempt generation required after reclaim',
            'run_id', p_run_id::text
        );
    END IF;

    IF v_leased_until IS NOT NULL AND v_leased_until <= NOW() THEN
        -- Recovery path skips lease check (lease cleared by reconciliation).
        IF p_recover_saved IS NOT TRUE THEN
            RETURN jsonb_build_object(
                'success', false,
                'error', 'Lease expired or absent',
                'run_id', p_run_id::text
            );
        END IF;
    END IF;

    -- Require nonempty, non-whitespace trigger_run_id (rejects blank execution identity)
    IF p_trigger_run_id IS NULL OR p_trigger_run_id ~ '^\s*$' THEN
        RETURN jsonb_build_object(
            'success', false,
            'error', 'Trigger run ID required',
            'run_id', p_run_id::text
        );
    END IF;

    -- Verify trigger_run_id matches (rejects mismatched execution identity)
    IF (SELECT trigger_run_id FROM public.conversation_runs WHERE id = p_run_id) IS DISTINCT FROM p_trigger_run_id THEN
        RETURN jsonb_build_object(
            'success', false,
            'error', 'Trigger run ID mismatch',
            'run_id', p_run_id::text
        );
    END IF;

    -- Require persisted completion evidence before any debit
    IF (SELECT result_ref FROM public.conversation_runs WHERE id = p_run_id) IS NULL
       OR (SELECT result_ref FROM public.conversation_runs WHERE id = p_run_id) ~ '^\s*$' THEN
        RETURN jsonb_build_object(
            'success', false,
            'error', 'No persisted completion result',
            'run_id', p_run_id::text
        );
    END IF;

    -- Verify reservation exists, belongs to same user, and is active
    SELECT status, amount INTO v_reservation_status, v_amount
    FROM public.credit_reservations
    WHERE id = v_reservation_id AND user_id = v_user_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RETURN jsonb_build_object(
            'success', false,
            'error', 'Reservation not found',
            'run_id', p_run_id::text
        );
    END IF;

    IF v_reservation_status != 'active' THEN
        RETURN jsonb_build_object(
            'success', false,
            'error', 'Reservation not active',
            'run_id', p_run_id::text
        );
    END IF;

    -- Idempotency: duplicate settlement for this run returns cached result
    -- Derive namespaced ledger key from execution identity (not caller key)
    IF p_idempotency_key IS NOT NULL THEN
        IF EXISTS (
            SELECT 1 FROM public.credit_transactions
            WHERE user_id = v_user_id
              AND idempotency_key = 'settle:' || p_run_id::text
              AND transaction_type = 'SETTLEMENT'
        ) THEN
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
    END IF;

    -- Check balance (reserved funds should cover this)
    SELECT credit_balance, reserved_credits INTO v_current_balance, v_reserved
    FROM public.supporter_credits
    WHERE user_id = v_user_id
    FOR UPDATE;

    IF v_current_balance IS NULL OR v_current_balance < v_amount THEN
        RETURN jsonb_build_object(
            'success', false,
            'error', 'Insufficient funds',
            'run_id', p_run_id::text
        );
    END IF;

    -- Atomic settlement: preserve persisted result reference, debit balance,
    -- reduce reserved, settle reservation, complete run — all in one transaction
    UPDATE public.conversation_runs
    SET status = 'completed',
        completed_at = NOW(),
        updated_at = NOW(),
        last_event_sequence = COALESCE((SELECT MAX(event_sequence) FROM public.conversation_run_events WHERE run_id = p_run_id), 0) + 1
    WHERE id = p_run_id;

    UPDATE public.supporter_credits
    SET credit_balance = credit_balance - v_amount,
        reserved_credits = reserved_credits - v_amount,
        updated_at = NOW()
    WHERE user_id = v_user_id;

    UPDATE public.credit_reservations
    SET status = 'settled', settled_at = NOW()
    WHERE id = v_reservation_id;

    -- Log settlement transaction with namespaced idempotency key
    INSERT INTO public.credit_transactions (
        user_id, amount, transaction_type, description, metadata, idempotency_key
    )
    VALUES (
        v_user_id, -v_amount, 'SETTLEMENT',
        'Settlement of execution ' || p_run_id::text,
        p_metadata,
        'settle:' || p_run_id::text
    );

    -- Log completion event with consistent event cursor
    INSERT INTO public.conversation_run_events (
        run_id, event_sequence, event_kind, engine, payload, created_at
    )
    SELECT p_run_id,
           COALESCE((SELECT MAX(event_sequence) FROM public.conversation_run_events WHERE run_id = p_run_id), 0) + 1,
           'completed',
           cr.engine,
           jsonb_build_object('trigger_run_id', p_trigger_run_id, 'reservation_id', v_reservation_id),
           NOW()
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

-- R5: Backward-compatible 2-arg renew_dispatch_lease overload for direct SQL callers.
--    Delegates to the 3-arg version with NULL generation (no enforcement).
CREATE OR REPLACE FUNCTION public.renew_dispatch_lease(
    p_run_id UUID,
    p_lease_ttl_seconds INTEGER DEFAULT 300
)
RETURNS JSONB AS $$
BEGIN
    RETURN public.renew_dispatch_lease(p_run_id, p_lease_ttl_seconds, NULL);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- 5. Restrict new RPCs to service_role only
REVOKE ALL ON FUNCTION public.claim_dispatch(uuid, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.claim_dispatch(uuid, integer) TO service_role;

REVOKE ALL ON FUNCTION public.reconcile_abandoned_dispatches() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.reconcile_abandoned_dispatches() TO service_role;

REVOKE ALL ON FUNCTION public.settle_execution(uuid, text, text, jsonb, integer, boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.settle_execution(uuid, text, text, jsonb, integer, boolean) TO service_role;

REVOKE ALL ON FUNCTION public.renew_dispatch_lease(uuid, integer, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.renew_dispatch_lease(uuid, integer, integer) TO service_role;

REVOKE ALL ON FUNCTION public.renew_dispatch_lease(uuid, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.renew_dispatch_lease(uuid, integer) TO service_role;
