import { supabaseAdmin } from '@/lib/supabaseClient';

export interface AdmitResult {
    success: boolean;
    duplicate: boolean;
    runId: string | null;
    reservationId: string | null;
    remainingSpendable: number;
    error?: string;
}

export interface AckDispatchResult {
    success: boolean;
    duplicate: boolean;
    runId: string | null;
    remainingSpendable: number;
    error?: string;
}

export interface ReleaseAdmissionResult {
    success: boolean;
    runId: string | null;
    remainingSpendable: number;
    error?: string;
}

/**
 * Atomically admit an execution: create a conversation_runs record (queued)
 * and reserve credits via a single SECURITY DEFINER RPC.
 *
 * Fail-closed: returns success=false if supabase is unconfigured or the
 * RPC rejects, never silently admitting.
 */
export async function admitExecution(
    userId: string,
    conversationId: string,
    requestKey: string,
    engine: 'conversation' | 'code' | 'research' | 'image' | 'video' | 'audio' | 'browser' | 'data',
    amount: number,
    idempotencyKey: string | null,
    description: string = 'Execution admission',
    metadata: Record<string, unknown> = {}
): Promise<AdmitResult> {
    if (!supabaseAdmin) {
        return {
            success: false,
            duplicate: false,
            runId: null,
            reservationId: null,
            remainingSpendable: 0,
            error: 'Supabase not configured',
        };
    }
    if (amount <= 0) {
        return {
            success: false,
            duplicate: false,
            runId: null,
            reservationId: null,
            remainingSpendable: 0,
            error: 'Amount must be positive',
        };
    }

    const { data, error } = await supabaseAdmin.rpc('admit_execution', {
        p_user_id: userId,
        p_conversation_id: conversationId,
        p_request_key: requestKey,
        p_engine: engine,
        p_amount: amount,
        p_idempotency_key: idempotencyKey,
        p_description: description,
        p_metadata: metadata,
    });

    if (error) {
        return {
            success: false,
            duplicate: false,
            runId: null,
            reservationId: null,
            remainingSpendable: 0,
            error: error.message,
        };
    }

    const result = data as any;
    return {
        success: result.success,
        duplicate: result.duplicate ?? false,
        runId: result.run_id ?? null,
        reservationId: result.reservation_id ?? null,
        remainingSpendable: result.remaining_spendable ?? 0,
        error: result.success ? undefined : result.error,
    };
}

/**
 * Record the Trigger.dev worker run id on the admission row and mark it
 * running. Idempotent — duplicate acknowledgement returns the cached result.
 */
export async function acknowledgeDispatch(
    runId: string,
    triggerRunId: string
): Promise<AckDispatchResult> {
    if (!supabaseAdmin) {
        return {
            success: false,
            duplicate: false,
            runId: null,
            remainingSpendable: 0,
            error: 'Supabase not configured',
        };
    }

    const { data, error } = await supabaseAdmin.rpc('acknowledge_dispatch', {
        p_run_id: runId,
        p_trigger_run_id: triggerRunId,
    });

    if (error) {
        return {
            success: false,
            duplicate: false,
            runId: null,
            remainingSpendable: 0,
            error: error.message,
        };
    }

    const result = data as any;
    return {
        success: result.success,
        duplicate: result.duplicate ?? false,
        runId: result.run_id ?? null,
        remainingSpendable: result.remaining_spendable ?? 0,
        error: result.success ? undefined : result.error,
    };
}

/**
 * Release a failed admission: release the reservation back to spendable
 * and mark the run cancelled. No charge occurs.
 */
export async function releaseAdmission(
    runId: string,
    reason: string = 'Dispatch failed'
): Promise<ReleaseAdmissionResult> {
    if (!supabaseAdmin) {
        return {
            success: false,
            runId: null,
            remainingSpendable: 0,
            error: 'Supabase not configured',
        };
    }

    const { data, error } = await supabaseAdmin.rpc('release_admission', {
        p_run_id: runId,
        p_reason: reason,
    });

    if (error) {
        return {
            success: false,
            runId: null,
            remainingSpendable: 0,
            error: error.message,
        };
    }

    const result = data as any;
    return {
        success: result.success,
        runId: result.run_id ?? null,
        remainingSpendable: result.remaining_spendable ?? 0,
        error: result.success ? undefined : result.error,
    };
}
