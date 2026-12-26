-- WEK-01B.1 / LOCPC-03.2C.1: Transactional Credit Reservation Foundation
-- Extends supporter_credits with reserved-credit accounting, without
-- introducing a competing ledger. All mutations go through service_role
-- guarded SECURITY DEFINER functions.

-- 1. Add SETTLEMENT to credit_transaction_type enum if missing
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_enum WHERE enumlabel = 'SETTLEMENT' AND enumtypid = 'credit_transaction_type'::regtype) THEN
    ALTER TYPE public.credit_transaction_type ADD VALUE 'SETTLEMENT';
  END IF;
END $$;

-- 2. Add reserved_credits column to supporter_credits
ALTER TABLE public.supporter_credits
ADD COLUMN IF NOT EXISTS reserved_credits INTEGER DEFAULT 0;

-- 2. CHECK constraint: balance can never go negative
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'supporter_credits_balance_nonnegative'
      AND conrelid = 'public.supporter_credits'::regclass
  ) THEN
    ALTER TABLE public.supporter_credits
    ADD CONSTRAINT supporter_credits_balance_nonnegative
    CHECK (credit_balance >= 0);
  END IF;
END $$;

-- 3. CHECK constraint: reserved can never exceed balance (spendable = balance - reserved >= 0)
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'supporter_credits_reserve_not_exceed_balance'
      AND conrelid = 'public.supporter_credits'::regclass
  ) THEN
    ALTER TABLE public.supporter_credits
    ADD CONSTRAINT supporter_credits_reserve_not_exceed_balance
    CHECK (credit_balance - reserved_credits >= 0);
  END IF;
END $$;

-- 3b. Add idempotency_key column to credit_transactions if missing
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'credit_transactions'
          AND column_name = 'idempotency_key'
    ) THEN
        ALTER TABLE public.credit_transactions
        ADD COLUMN idempotency_key TEXT;
    END IF;
END $$;

-- 4. Credit reservations table — tracks active, settled, released reservations
CREATE TABLE IF NOT EXISTS public.credit_reservations (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id TEXT NOT NULL REFERENCES public.supporter_credits(user_id),
    amount INTEGER NOT NULL CHECK (amount > 0),
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'settled', 'released', 'expired')),
    idempotency_key TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    settled_at TIMESTAMPTZ,
    released_at TIMESTAMPTZ,
    metadata JSONB DEFAULT '{}'::jsonb
);

-- Idempotency: one active reservation per (user, idempotency_key)
CREATE UNIQUE INDEX IF NOT EXISTS idx_credit_reservations_idempotency
ON public.credit_reservations(user_id, idempotency_key)
WHERE idempotency_key IS NOT NULL AND status = 'active';

ALTER TABLE public.credit_reservations ENABLE ROW LEVEL SECURITY;

-- Service role has full access; no public policies (users never touch reservations directly)

-- 5. Update spend_credits to account for reserved credits.
--    Spendable balance = credit_balance - reserved_credits.
--    Existing credit writers (chat, media, code routes) now see reserved funds
--    as unavailable, preventing concurrent overspending.
DROP FUNCTION IF EXISTS spend_credits(text, integer, text, text, jsonb);

CREATE OR REPLACE FUNCTION spend_credits(
    p_user_id TEXT,
    p_amount INTEGER,
    p_idempotency_key TEXT,
    p_description TEXT DEFAULT 'Usage',
    p_metadata JSONB DEFAULT '{}'::jsonb
)
RETURNS JSONB AS $$
DECLARE
    v_current_balance INTEGER;
    v_reserved INTEGER;
BEGIN
    -- Authorization: service_role or the user themself
    IF (COALESCE(current_setting('request.jwt.claim.role', true), '') = 'service_role') THEN
        -- Allow service role
    ELSIF (auth.uid()::text != p_user_id) THEN
        RETURN jsonb_build_object(
            'success', false,
            'error', 'Unauthorized',
            'remaining', 0
        );
    END IF;

    -- Idempotency: duplicate request returns cached result
    IF p_idempotency_key IS NOT NULL THEN
        IF EXISTS (
            SELECT 1 FROM public.credit_transactions
            WHERE user_id = p_user_id AND idempotency_key = p_idempotency_key
        ) THEN
            SELECT credit_balance, reserved_credits INTO v_current_balance, v_reserved
            FROM public.supporter_credits
            WHERE user_id = p_user_id;
            RETURN jsonb_build_object(
                'success', true,
                'duplicate', true,
                'remaining', COALESCE(v_current_balance, 0) - COALESCE(v_reserved, 0)
            );
        END IF;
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
            'remaining', COALESCE(v_current_balance, 0) - COALESCE(v_reserved, 0)
        );
    END IF;

    -- Deduct from spendable balance (reduce credit_balance)
    UPDATE public.supporter_credits
    SET credit_balance = credit_balance - p_amount,
        updated_at = NOW()
    WHERE user_id = p_user_id;

    -- Log transaction
    INSERT INTO public.credit_transactions (
        user_id, amount, transaction_type, description, metadata, idempotency_key
    )
    VALUES (
        p_user_id, -p_amount, 'USAGE', p_description, p_metadata, p_idempotency_key
    );

    RETURN jsonb_build_object(
        'success', true,
        'duplicate', false,
        'remaining', v_current_balance - p_amount - COALESCE(v_reserved, 0)
    );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- 6. reserve_credits — atomically reserve funds without charging
--    Returns { success, duplicate, reservation_id, remaining_spendable }
CREATE OR REPLACE FUNCTION reserve_credits(
    p_user_id TEXT,
    p_amount INTEGER,
    p_idempotency_key TEXT,
    p_description TEXT DEFAULT 'Reservation',
    p_metadata JSONB DEFAULT '{}'::jsonb
)
RETURNS JSONB AS $$
DECLARE
    v_current_balance INTEGER;
    v_reserved INTEGER;
    v_reservation_id UUID;
BEGIN
    -- Authorization: service_role only
    IF (COALESCE(current_setting('request.jwt.claim.role', true), '') != 'service_role') THEN
        RETURN jsonb_build_object(
            'success', false,
            'error', 'Unauthorized',
            'reservation_id', NULL
        );
    END IF;

    IF p_amount <= 0 THEN
        RETURN jsonb_build_object(
            'success', false,
            'error', 'Amount must be positive',
            'reservation_id', NULL
        );
    END IF;

    -- Idempotency: duplicate reservation request
    IF p_idempotency_key IS NOT NULL THEN
        SELECT id INTO v_reservation_id
        FROM public.credit_reservations
        WHERE user_id = p_user_id
          AND idempotency_key = p_idempotency_key
          AND status = 'active';

        IF FOUND THEN
            SELECT credit_balance, reserved_credits INTO v_current_balance, v_reserved
            FROM public.supporter_credits
            WHERE user_id = p_user_id;
            RETURN jsonb_build_object(
                'success', true,
                'duplicate', true,
                'reservation_id', v_reservation_id,
                'remaining_spendable', COALESCE(v_current_balance, 0) - COALESCE(v_reserved, 0)
            );
        END IF;
    END IF;

    -- Lock & check spendable balance
    SELECT credit_balance, reserved_credits INTO v_current_balance, v_reserved
    FROM public.supporter_credits
    WHERE user_id = p_user_id
    FOR UPDATE;

    IF v_current_balance IS NULL OR v_current_balance - COALESCE(v_reserved, 0) < p_amount THEN
        RETURN jsonb_build_object(
            'success', false,
            'error', 'Insufficient funds',
            'reservation_id', NULL,
            'remaining_spendable', COALESCE(v_current_balance, 0) - COALESCE(v_reserved, 0)
        );
    END IF;

    -- Create reservation record
    INSERT INTO public.credit_reservations (
        user_id, amount, status, idempotency_key, metadata, created_at
    )
    VALUES (
        p_user_id, p_amount, 'active', p_idempotency_key, p_metadata, NOW()
    )
    RETURNING id INTO v_reservation_id;

    -- Increase reserved_credits (funds locked, not yet charged)
    UPDATE public.supporter_credits
    SET reserved_credits = reserved_credits + p_amount,
        updated_at = NOW()
    WHERE user_id = p_user_id;

    RETURN jsonb_build_object(
        'success', true,
        'duplicate', false,
        'reservation_id', v_reservation_id,
        'remaining_spendable', v_current_balance - COALESCE(v_reserved, 0) - p_amount
    );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- 7. settle_credits — convert a reservation into a final debit
--    Drop old 4-param signature before creating 5-param version
DROP FUNCTION IF EXISTS settle_credits(text, integer, uuid, text);

CREATE OR REPLACE FUNCTION settle_credits(
    p_user_id TEXT,
    p_amount INTEGER,
    p_reservation_id UUID,
    p_idempotency_key TEXT,
    p_metadata JSONB DEFAULT '{}'::jsonb
)
RETURNS JSONB AS $$
DECLARE
    v_reservation_status TEXT;
    v_reservation_amount INTEGER;
    v_current_balance INTEGER;
    v_reserved INTEGER;
    v_linked_run UUID;
BEGIN
    -- Authorization: service_role only
    IF (COALESCE(current_setting('request.jwt.claim.role', true), '') != 'service_role') THEN
        RETURN jsonb_build_object(
            'success', false,
            'error', 'Unauthorized',
            'remaining', 0
        );
    END IF;

    -- Idempotency: duplicate settlement
    IF p_idempotency_key IS NOT NULL THEN
        IF EXISTS (
            SELECT 1 FROM public.credit_transactions
            WHERE user_id = p_user_id AND idempotency_key = p_idempotency_key
              AND transaction_type = 'SETTLEMENT'
        ) THEN
            SELECT credit_balance, reserved_credits INTO v_current_balance, v_reserved
            FROM public.supporter_credits
            WHERE user_id = p_user_id;
            RETURN jsonb_build_object(
                'success', true,
                'duplicate', true,
                'remaining', COALESCE(v_current_balance, 0) - COALESCE(v_reserved, 0)
            );
        END IF;
    END IF;

    -- Lock reservation row
    SELECT status, amount INTO v_reservation_status, v_reservation_amount
    FROM public.credit_reservations
    WHERE id = p_reservation_id AND user_id = p_user_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RETURN jsonb_build_object(
            'success', false,
            'error', 'Reservation not found',
            'remaining', 0
        );
    END IF;

    -- Guard: reject direct settlement of execution-bound reservations
    -- Must go through settle_execution which validates completion evidence
    SELECT id INTO v_linked_run
    FROM public.conversation_runs
    WHERE reservation_id = p_reservation_id
    LIMIT 1;

    IF FOUND THEN
        RETURN jsonb_build_object(
            'success', false,
            'error', 'Reservation bound to execution',
            'remaining', 0
        );
    END IF;

    IF v_reservation_status != 'active' THEN
        RETURN jsonb_build_object(
            'success', false,
            'error', 'Reservation not active',
            'remaining', 0
        );
    END IF;

    -- Amount must match reservation
    IF v_reservation_amount != p_amount THEN
        RETURN jsonb_build_object(
            'success', false,
            'error', 'Amount mismatch',
            'remaining', 0
        );
    END IF;

    -- Lock & check user balance (should still have enough since reserved)
    SELECT credit_balance, reserved_credits INTO v_current_balance, v_reserved
    FROM public.supporter_credits
    WHERE user_id = p_user_id
    FOR UPDATE;

    IF v_current_balance IS NULL OR v_current_balance < p_amount THEN
        RETURN jsonb_build_object(
            'success', false,
            'error', 'Insufficient funds',
            'remaining', COALESCE(v_current_balance, 0) - COALESCE(v_reserved, 0)
        );
    END IF;

    -- Finalize: debit balance, reduce reserved, mark reservation settled
    UPDATE public.supporter_credits
    SET credit_balance = credit_balance - p_amount,
        reserved_credits = reserved_credits - p_amount,
        updated_at = NOW()
    WHERE user_id = p_user_id;

    UPDATE public.credit_reservations
    SET status = 'settled', settled_at = NOW()
    WHERE id = p_reservation_id;

    -- Log settlement transaction
    INSERT INTO public.credit_transactions (
        user_id, amount, transaction_type, description, metadata, idempotency_key
    )
    VALUES (
        p_user_id, -p_amount, 'SETTLEMENT',
        'Settlement of reservation ' || p_reservation_id::text,
        p_metadata,
        p_idempotency_key
    );

    RETURN jsonb_build_object(
        'success', true,
        'duplicate', false,
        'remaining', v_current_balance - p_amount - (COALESCE(v_reserved, 0) - p_amount)
    );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- 8. release_credits — release a reservation back to spendable
--    Returns { success, remaining_spendable }
CREATE OR REPLACE FUNCTION release_credits(
    p_user_id TEXT,
    p_amount INTEGER,
    p_reservation_id UUID
)
RETURNS JSONB AS $$
DECLARE
    v_reservation_status TEXT;
    v_reservation_amount INTEGER;
    v_current_balance INTEGER;
    v_reserved INTEGER;
    v_linked_run UUID;
    v_run_status TEXT;
BEGIN
    -- Authorization: service_role ***
    IF (COALESCE(current_setting('request.jwt.claim.role', true), '') != 'service_role') THEN
        RETURN jsonb_build_object(
            'success', false,
            'error', 'Unauthorized',
            'remaining_spendable', 0
        );
    END IF;

    -- Lock reservation row and derive amount from it (reject caller-supplied mismatch)
    SELECT status, amount INTO v_reservation_status, v_reservation_amount
    FROM public.credit_reservations
    WHERE id = p_reservation_id AND user_id = p_user_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RETURN jsonb_build_object(
            'success', false,
            'error', 'Reservation not found',
            'remaining_spendable', 0
        );
    END IF;

    IF v_reservation_status != 'active' THEN
        RETURN jsonb_build_object(
            'success', false,
            'error', 'Reservation not active',
            'remaining_spendable', 0
        );
    END IF;

    -- Guard: reject direct release of execution-bound reservations
    -- Must go through release_admission which validates state transitions
    SELECT id, status INTO v_linked_run, v_run_status
    FROM public.conversation_runs
    WHERE reservation_id = p_reservation_id
    LIMIT 1;

    IF FOUND THEN
        IF v_run_status = 'running' THEN
            RETURN jsonb_build_object(
                'success', false,
                'error', 'Cannot release running execution',
                'remaining_spendable', 0
            );
        END IF;
        RETURN jsonb_build_object(
            'success', false,
            'error', 'Reservation bound to execution',
            'remaining_spendable', 0
        );
    END IF;

    -- Reject amount mismatch: caller must specify the reservation's actual amount
    IF p_amount IS DISTINCT FROM v_reservation_amount THEN
        RETURN jsonb_build_object(
            'success', false,
            'error', 'Amount mismatch',
            'remaining_spendable', 0
        );
    END IF;

    -- Release: reduce reserved_credits by the locked reservation amount, mark reservation released
    UPDATE public.supporter_credits
    SET reserved_credits = reserved_credits - v_reservation_amount,
        updated_at = NOW()
    WHERE user_id = p_user_id;

    UPDATE public.credit_reservations
    SET status = 'released', released_at = NOW()
    WHERE id = p_reservation_id;

    SELECT credit_balance, reserved_credits INTO v_current_balance, v_reserved
    FROM public.supporter_credits
    WHERE user_id = p_user_id;

    RETURN jsonb_build_object(
        'success', true,
        'remaining_spendable', COALESCE(v_current_balance, 0) - COALESCE(v_reserved, 0)
    );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- 9. Restrict all reservation/spend functions to service_role only
REVOKE ALL ON FUNCTION reserve_credits(text, integer, text, text, jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION reserve_credits(text, integer, text, text, jsonb) TO service_role;

REVOKE ALL ON FUNCTION settle_credits(text, integer, uuid, text, jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION settle_credits(text, integer, uuid, text, jsonb) TO service_role;

REVOKE ALL ON FUNCTION release_credits(text, integer, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION release_credits(text, integer, uuid) TO service_role;

REVOKE ALL ON FUNCTION spend_credits(text, integer, text, text, jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION spend_credits(text, integer, text, text, jsonb) TO service_role;
