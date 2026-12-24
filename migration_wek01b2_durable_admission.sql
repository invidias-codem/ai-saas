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
    v_workspace_id UUID;
    v_balance INTEGER;
    v_reserved INTEGER;
    v_run public.conversation_runs%ROWTYPE;
    v_hold JSONB;
    v_intent JSONB;
BEGIN
    IF COALESCE(current_setting('request.jwt.claim.role', true), '') <> 'service_role' THEN
        RETURN jsonb_build_object('success', false, 'error', 'Unauthorized');
    END IF;
    IF p_amount IS NULL OR p_amount <= 0 OR p_request_key IS NULL
       OR NULLIF(btrim(p_idempotency_key),'') IS NULL
       OR jsonb_typeof(p_metadata) IS DISTINCT FROM 'object' THEN
        RETURN jsonb_build_object('success', false, 'error', 'Invalid admission');
    END IF;

    -- Match findOwnedWeaverThread. No workspace-less fallback.
    SELECT c.workspace_id INTO v_workspace_id FROM public.conversations c
    JOIN public.workspaces w ON w.id = c.workspace_id AND w.user_id = p_user_id
    WHERE c.id = p_conversation_id AND c.user_id = p_user_id
      AND c.is_deleted IS FALSE AND c.is_archived IS FALSE FOR SHARE OF c,w;
    IF NOT FOUND THEN
        RETURN jsonb_build_object('success', false, 'error', 'Unavailable conversation');
    END IF;

    -- Serialize even the first lookup. Every writer takes wallet before run/hold.
    SELECT credit_balance, reserved_credits INTO v_balance, v_reserved
    FROM public.supporter_credits WHERE user_id = p_user_id FOR UPDATE;
    IF v_balance IS NULL THEN
        RETURN jsonb_build_object('success', false, 'error', 'Insufficient funds', 'run_id', NULL);
    END IF;
    v_intent := jsonb_build_object('description', p_description, 'metadata', p_metadata);
    SELECT * INTO v_run FROM public.conversation_runs
    WHERE user_id = p_user_id AND conversation_id = p_conversation_id AND request_key = p_request_key
    FOR UPDATE;
    IF FOUND THEN
        IF v_run.workspace_id IS DISTINCT FROM v_workspace_id OR v_run.engine IS DISTINCT FROM p_engine
           OR v_run.status NOT IN ('queued','running') OR NOT EXISTS (
              SELECT 1 FROM public.credit_reservations WHERE id = v_run.reservation_id
              AND user_id = p_user_id AND status = 'active' AND idempotency_key = p_idempotency_key
              AND amount = p_amount AND metadata = v_intent
           ) THEN
            RETURN jsonb_build_object('success', false, 'error', 'Inactive or conflicting admission');
        END IF;
        RETURN jsonb_build_object('success', true, 'duplicate', true, 'run_id', v_run.id,
            'reservation_id', v_run.reservation_id, 'status', v_run.status,
            'remaining_spendable', v_balance - v_reserved);
    END IF;
    IF EXISTS (SELECT 1 FROM public.credit_reservations WHERE user_id = p_user_id
               AND idempotency_key = p_idempotency_key) THEN
        RETURN jsonb_build_object('success', false, 'error', 'Reservation key in use');
    END IF;

    v_hold := public.reserve_credits(p_user_id,p_amount,p_idempotency_key,p_description,v_intent);
    IF (v_hold->>'success') IS DISTINCT FROM 'true' THEN
        RETURN jsonb_build_object('success', false, 'error', v_hold->>'error', 'run_id', NULL);
    END IF;
    v_reservation_id := (v_hold->>'reservation_id')::uuid;
    IF v_reservation_id IS NULL OR (v_hold->>'duplicate') IS DISTINCT FROM 'false' THEN
        RAISE EXCEPTION 'Missing fresh reservation receipt';
    END IF;

    INSERT INTO public.conversation_runs
        (user_id, conversation_id, workspace_id, request_key, engine, reservation_id, last_event_sequence)
    VALUES (p_user_id, p_conversation_id, v_workspace_id, p_request_key, p_engine, v_reservation_id, 1)
    RETURNING id INTO v_run_id;
    INSERT INTO public.conversation_run_events (run_id, event_sequence, event_kind, engine, payload)
    VALUES (v_run_id, 1, 'queued', p_engine, jsonb_build_object('reservation_id', v_reservation_id, 'amount', p_amount));
    RETURN v_hold || jsonb_build_object('run_id', v_run_id, 'status', 'queued');
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp;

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
    v_trigger TEXT;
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
    SELECT user_id INTO v_user_id FROM public.conversation_runs WHERE id = p_run_id;
    SELECT credit_balance, reserved_credits INTO v_current_balance, v_reserved
    FROM public.supporter_credits WHERE user_id = v_user_id FOR UPDATE;
    SELECT reservation_id, status, trigger_run_id INTO v_reservation_id, v_status, v_trigger
    FROM public.conversation_runs WHERE id = p_run_id AND user_id = v_user_id FOR UPDATE;

    IF NOT FOUND THEN
        RETURN jsonb_build_object(
            'success', false,
            'error', 'Run not found',
            'run_id', p_run_id::text,
            'remaining_spendable', 0
        );
    END IF;

    -- Idempotency: already acknowledged
    IF v_status NOT IN ('queued','running') OR NULLIF(btrim(p_trigger_run_id),'') IS NULL
       OR (v_status = 'running' AND v_trigger IS DISTINCT FROM p_trigger_run_id)
       OR (v_status = 'queued' AND v_trigger IS NOT NULL)
       OR NOT EXISTS (SELECT 1 FROM public.credit_reservations
          WHERE id = v_reservation_id AND user_id = v_user_id AND status = 'active')
       OR NOT EXISTS (SELECT 1 FROM public.conversation_runs r
          JOIN public.conversations c ON c.id=r.conversation_id AND c.workspace_id=r.workspace_id
          JOIN public.workspaces w ON w.id=r.workspace_id AND w.user_id=v_user_id
          WHERE r.id=p_run_id AND c.user_id=v_user_id AND c.is_deleted IS FALSE AND c.is_archived IS FALSE)
    THEN
        RETURN jsonb_build_object('success', false, 'error', 'Dispatch conflict');
    END IF;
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
    SET status = 'running', phase = 'running', last_event_sequence = last_event_sequence + 1,
        trigger_run_id = p_trigger_run_id,
        started_at = now(),
        updated_at = now()
    WHERE id = p_run_id;

    -- Log dispatch event
    INSERT INTO public.conversation_run_events (
        run_id, event_sequence, event_kind, engine, payload, created_at
    )
    SELECT p_run_id,
           cr.last_event_sequence,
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
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp;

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
    v_trigger TEXT;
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
    SELECT user_id INTO v_user_id FROM public.conversation_runs WHERE id = p_run_id;
    SELECT credit_balance, reserved_credits INTO v_current_balance, v_reserved
    FROM public.supporter_credits WHERE user_id = v_user_id FOR UPDATE;
    SELECT reservation_id, status, trigger_run_id INTO v_reservation_id, v_status, v_trigger
    FROM public.conversation_runs WHERE id = p_run_id AND user_id = v_user_id FOR UPDATE;

    IF NOT FOUND THEN
        RETURN jsonb_build_object(
            'success', false,
            'error', 'Run not found',
            'run_id', p_run_id::text,
            'remaining_spendable', 0
        );
    END IF;

    -- Idempotency: already terminal
    IF v_status = 'cancelled' AND EXISTS (SELECT 1 FROM public.credit_reservations
       WHERE id=v_reservation_id AND user_id=v_user_id AND status='released') THEN
        SELECT credit_balance, reserved_credits INTO v_current_balance, v_reserved
        FROM public.supporter_credits
        WHERE user_id = v_user_id;
        RETURN jsonb_build_object(
            'success', true,
            'run_id', p_run_id::text,
            'remaining_spendable', COALESCE(v_current_balance, 0) - COALESCE(v_reserved, 0)
        );
    END IF;

    IF v_status <> 'queued' OR v_trigger IS NOT NULL THEN
        RETURN jsonb_build_object('success', false, 'error', 'Release conflict');
    END IF;
    SELECT amount INTO v_amount FROM public.credit_reservations
    WHERE id = v_reservation_id AND user_id = v_user_id AND status = 'active' FOR UPDATE;
    IF NOT FOUND THEN
        RETURN jsonb_build_object('success', false, 'error', 'Missing active hold');
    END IF;
    IF (public.release_credits(v_user_id, v_amount, v_reservation_id)->>'success') IS DISTINCT FROM 'true' THEN
        RAISE EXCEPTION 'Reservation release rejected';
    END IF;

    -- Mark run cancelled
    UPDATE public.conversation_runs
    SET status = 'cancelled', phase = 'cancelled', last_event_sequence = last_event_sequence + 1,
        error_code = 'dispatch_failed', completed_at = now(),
        updated_at = now()
    WHERE id = p_run_id;

    -- Log release event
    INSERT INTO public.conversation_run_events (
        run_id, event_sequence, event_kind, engine, payload, created_at
    )
    SELECT p_run_id,
           cr.last_event_sequence,
           'cancelled',
           cr.engine,
           jsonb_build_object('reason', 'dispatch_failed', 'reservation_id', v_reservation_id),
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
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp;

-- 5. Restrict all admission RPCs to service_role only
REVOKE ALL ON FUNCTION public.admit_execution(text, uuid, uuid, text, integer, text, text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admit_execution(text, uuid, uuid, text, integer, text, text, jsonb) TO service_role;

REVOKE ALL ON FUNCTION public.acknowledge_dispatch(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.acknowledge_dispatch(uuid, text) TO service_role;

REVOKE ALL ON FUNCTION public.release_admission(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.release_admission(uuid, text) TO service_role;
