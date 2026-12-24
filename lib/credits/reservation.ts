import { supabaseAdmin } from '@/lib/supabaseClient';

export interface ReserveResult {
    success: boolean;
    duplicate: boolean;
    reservationId: string | null;
    remainingSpendable: number;
    error?: string;
}

export interface SettleResult {
    success: boolean;
    duplicate: boolean;
    remainingSpendable: number;
    error?: string;
}

export interface ReleaseResult {
    success: boolean;
    remainingSpendable: number;
    error?: string;
}

/**
 * Atomically reserve credits without charging. Funds are locked (reserved)
 * but not yet debited. Only server-side service_role calls can invoke this.
 *
 * Fail-closed: returns success=false if supabase is unconfigured or the
 * RPC rejects, never silently reserving.
 */
export async function reserveCredits(
    userId: string,
    amount: number,
    idempotencyKey: string | null,
    description: string = 'Reservation',
    metadata: Record<string, unknown> = {}
): Promise<ReserveResult> {
    if (!supabaseAdmin) {
        return { success: false, duplicate: false, reservationId: null, remainingSpendable: 0, error: 'Supabase not configured' };
    }
    if (amount <= 0) {
        return { success: false, duplicate: false, reservationId: null, remainingSpendable: 0, error: 'Amount must be positive' };
    }

    const { data, error } = await supabaseAdmin.rpc('reserve_credits', {
        p_user_id: userId,
        p_amount: amount,
        p_idempotency_key: idempotencyKey,
        p_description: description,
        p_metadata: metadata,
    });

    if (error) {
        return { success: false, duplicate: false, reservationId: null, remainingSpendable: 0, error: error.message };
    }

    const result = data as any;
    return {
        success: result.success,
        duplicate: result.duplicate ?? false,
        reservationId: result.reservation_id ?? null,
        remainingSpendable: result.remaining_spendable ?? 0,
        error: result.success ? undefined : result.error,
    };
}

/**
 * Convert an active reservation into a final debit. Idempotent via
 * p_idempotency_key — duplicate settlement requests return the cached result
 * without double-charging.
 */
export async function settleCredits(
    userId: string,
    amount: number,
    reservationId: string,
    idempotencyKey: string | null
): Promise<SettleResult> {
    if (!supabaseAdmin) {
        return { success: false, duplicate: false, remainingSpendable: 0, error: 'Supabase not configured' };
    }

    const { data, error } = await supabaseAdmin.rpc('settle_credits', {
        p_user_id: userId,
        p_amount: amount,
        p_reservation_id: reservationId,
        p_idempotency_key: idempotencyKey,
    });

    if (error) {
        return { success: false, duplicate: false, remainingSpendable: 0, error: error.message };
    }

    const result = data as any;
    return {
        success: result.success,
        duplicate: result.duplicate ?? false,
        remainingSpendable: result.remaining_spendable ?? 0,
        error: result.success ? undefined : result.error,
    };
}

/**
 * Release an active reservation back to spendable balance. No charge occurs.
 */
export async function releaseCredits(
    userId: string,
    amount: number,
    reservationId: string
): Promise<ReleaseResult> {
    if (!supabaseAdmin) {
        return { success: false, remainingSpendable: 0, error: 'Supabase not configured' };
    }

    const { data, error } = await supabaseAdmin.rpc('release_credits', {
        p_user_id: userId,
        p_amount: amount,
        p_reservation_id: reservationId,
    });

    if (error) {
        return { success: false, remainingSpendable: 0, error: error.message };
    }

    const result = data as any;
    return {
        success: result.success,
        remainingSpendable: result.remaining_spendable ?? 0,
        error: result.success ? undefined : result.error,
    };
}
