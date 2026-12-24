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
ADD COLUMN IF NOT EXISTS reserved_credits INTEGER NOT NULL DEFAULT 0;

-- 2. CHECK constraint: balance can never go negative
ALTER TABLE public.supporter_credits
ADD CONSTRAINT supporter_credits_balance_nonnegative
CHECK (credit_balance IS NOT NULL AND credit_balance >= 0);

-- 3. CHECK constraint: reserved can never exceed balance (spendable = balance - reserved >= 0)
ALTER TABLE public.supporter_credits
ADD CONSTRAINT supporter_credits_reserve_not_exceed_balance
CHECK (reserved_credits IS NOT NULL AND reserved_credits >= 0 AND credit_balance >= reserved_credits);

-- 4. Credit reservations table — tracks active, settled, released reservations
CREATE TABLE IF NOT EXISTS public.credit_reservations (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id TEXT NOT NULL REFERENCES public.supporter_credits(user_id),
    amount INTEGER NOT NULL CHECK (amount > 0),
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'settled', 'released', 'expired')),
    idempotency_key TEXT NOT NULL CHECK (btrim(idempotency_key) <> ''),
    description TEXT,
    settlement_key TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    settled_at TIMESTAMPTZ,
    released_at TIMESTAMPTZ,
    metadata JSONB DEFAULT '{}'::jsonb
);

-- Idempotency: one permanent reservation identity per (user, idempotency_key)
CREATE UNIQUE INDEX IF NOT EXISTS idx_credit_reservations_idempotency
ON public.credit_reservations(user_id, idempotency_key)
WHERE idempotency_key IS NOT NULL;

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
    IF current_setting('request.jwt.claim.role', true) IS DISTINCT FROM 'service_role'
       OR p_amount IS NULL OR p_amount <= 0 THEN
        RETURN jsonb_build_object('success', false, 'error', 'Invalid spend', 'remaining', 0);
    END IF;

    -- Lock & check spendable balance (balance - reserved)
    SELECT credit_balance, reserved_credits INTO v_current_balance, v_reserved
    FROM public.supporter_credits
    WHERE user_id = p_user_id
    FOR UPDATE;

    -- Idempotency: duplicate request returns cached result
    IF p_idempotency_key IS NOT NULL THEN
        IF EXISTS (
            SELECT 1 FROM public.credit_transactions
            WHERE user_id = p_user_id AND idempotency_key = p_idempotency_key
              AND amount = -p_amount AND transaction_type = 'USAGE'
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
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp;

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
    prior public.credit_reservations%ROWTYPE;
BEGIN
    -- Authorization: service_role only
    IF (COALESCE(current_setting('request.jwt.claim.role', true), '') != 'service_role') THEN
        RETURN jsonb_build_object(
            'success', false,
            'error', 'Unauthorized',
            'reservation_id', NULL
        );
    END IF;

    IF p_amount IS NULL OR p_amount <= 0 OR NULLIF(btrim(p_idempotency_key), '') IS NULL THEN
        RETURN jsonb_build_object('success', false, 'error', 'Invalid amount or reservation key');
    END IF;

    -- Take the wallet lock before looking for duplicates. Concurrent retries
    -- observe the committed first reservation instead of racing the unique index.
    SELECT credit_balance, reserved_credits INTO v_current_balance, v_reserved
    FROM public.supporter_credits WHERE user_id = p_user_id FOR UPDATE;

    SELECT * INTO prior FROM public.credit_reservations
    WHERE user_id = p_user_id AND idempotency_key = p_idempotency_key;
    IF FOUND THEN
        IF prior.amount IS DISTINCT FROM p_amount OR prior.metadata IS DISTINCT FROM p_metadata
           OR prior.description IS DISTINCT FROM p_description THEN
            RETURN jsonb_build_object('success', false, 'error', 'Reservation key conflict');
        END IF;
        RETURN jsonb_build_object(
            'success', prior.status = 'active', 'duplicate', true, 'status', prior.status,
            'reservation_id', prior.id, 'remaining_spendable', v_current_balance - v_reserved,
            'error', CASE WHEN prior.status <> 'active' THEN 'Reservation already terminal' END
        );
    END IF;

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
        user_id, amount, status, idempotency_key, description, metadata, created_at
    )
    VALUES (
        p_user_id, p_amount, 'active', p_idempotency_key, p_description, p_metadata, NOW()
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
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp;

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
    v_settlement_key TEXT;
    v_current_balance INTEGER;
    v_reserved INTEGER;
BEGIN
    -- Authorization: service_role only
    IF (COALESCE(current_setting('request.jwt.claim.role', true), '') != 'service_role') THEN
        RETURN jsonb_build_object(
            'success', false,
            'error', 'Unauthorized',
            'remaining_spendable', 0
        );
    END IF;

    -- Lock & check user balance (should still have enough since reserved)
    SELECT credit_balance, reserved_credits INTO v_current_balance, v_reserved
    FROM public.supporter_credits
    WHERE user_id = p_user_id
    FOR UPDATE;

    IF NULLIF(btrim(p_idempotency_key), '') IS NULL OR p_amount IS NULL OR p_amount <= 0 THEN
        RETURN jsonb_build_object('success', false, 'error', 'Invalid settlement');
    END IF;

    SELECT status, amount, settlement_key INTO v_reservation_status, v_reservation_amount, v_settlement_key
    FROM public.credit_reservations
    WHERE id = p_reservation_id AND user_id = p_user_id FOR UPDATE;
    IF NOT FOUND OR v_reservation_amount IS DISTINCT FROM p_amount THEN
        RETURN jsonb_build_object('success', false, 'error', 'Reservation mismatch');
    END IF;

    IF v_reservation_status = 'settled' AND v_settlement_key = p_idempotency_key THEN
        RETURN jsonb_build_object('success', true, 'duplicate', true,
            'remaining_spendable', v_current_balance - v_reserved);
    END IF;
    IF v_reservation_status <> 'active' OR EXISTS (
        SELECT 1 FROM public.credit_transactions WHERE idempotency_key = p_idempotency_key
    ) THEN
        RETURN jsonb_build_object('success', false, 'error', 'Settlement conflict');
    END IF;

    IF v_current_balance IS NULL OR v_current_balance < p_amount THEN
        RETURN jsonb_build_object(
            'success', false,
            'error', 'Insufficient funds',
            'remaining_spendable', COALESCE(v_current_balance, 0) - COALESCE(v_reserved, 0)
        );
    END IF;

    -- Finalize: debit balance, reduce reserved, mark reservation settled
    UPDATE public.supporter_credits
    SET credit_balance = credit_balance - p_amount,
        reserved_credits = reserved_credits - p_amount,
        updated_at = NOW()
    WHERE user_id = p_user_id;

    UPDATE public.credit_reservations
    SET status = 'settled', settlement_key = p_idempotency_key, settled_at = NOW()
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
        'remaining_spendable', v_current_balance - p_amount - (COALESCE(v_reserved, 0) - p_amount)
    );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp;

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
    v_amount INTEGER;
    v_current_balance INTEGER;
    v_reserved INTEGER;
BEGIN
    -- Authorization: service_role only
    IF (COALESCE(current_setting('request.jwt.claim.role', true), '') != 'service_role') THEN
        RETURN jsonb_build_object(
            'success', false,
            'error', 'Unauthorized',
            'remaining_spendable', 0
        );
    END IF;

    -- Lock reservation row
    PERFORM 1 FROM public.supporter_credits WHERE user_id = p_user_id FOR UPDATE;
    SELECT status, amount INTO v_reservation_status, v_amount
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

    IF v_amount IS DISTINCT FROM p_amount THEN
        RETURN jsonb_build_object('success', false, 'error', 'Reservation amount mismatch');
    END IF;
    IF v_reservation_status = 'released' THEN
        SELECT credit_balance, reserved_credits INTO v_current_balance, v_reserved
        FROM public.supporter_credits WHERE user_id = p_user_id;
        RETURN jsonb_build_object('success', true, 'duplicate', true,
            'remaining_spendable', v_current_balance - v_reserved);
    END IF;
    IF v_reservation_status != 'active' THEN
        RETURN jsonb_build_object(
            'success', false,
            'error', 'Reservation not active',
            'remaining_spendable', 0
        );
    END IF;

    -- Release: reduce reserved_credits, mark reservation released
    UPDATE public.supporter_credits
    SET reserved_credits = reserved_credits - v_amount,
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
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp;

-- 9. Restrict all reservation/spend functions to service_role only
REVOKE ALL ON FUNCTION reserve_credits(text, integer, text, text, jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION reserve_credits(text, integer, text, text, jsonb) TO service_role;

REVOKE ALL ON FUNCTION settle_credits(text, integer, uuid, text, jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION settle_credits(text, integer, uuid, text, jsonb) TO service_role;

REVOKE ALL ON FUNCTION release_credits(text, integer, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION release_credits(text, integer, uuid) TO service_role;

REVOKE ALL ON FUNCTION spend_credits(text, integer, text, text, jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION spend_credits(text, integer, text, text, jsonb) TO service_role;
