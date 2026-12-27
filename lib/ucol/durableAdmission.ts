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

export interface ClaimDispatchResult {
    success: boolean;
    dispatchAuthorized: boolean;
    runId: string | null;
    leasedUntil: string | null;
    dispatchAttempts: number;
    error?: string;
}

export interface ReconcileAbandonedResult {
    success: boolean;
    released: number;
    error?: string;
}

export interface SettleExecutionResult {
    success: boolean;
    duplicate: boolean;
    runId: string | null;
    remainingSpendable: number;
    error?: string;
}

/**
 * Claim exclusive dispatch rights on a queued run with a bounded lease.
 * Only one caller can hold the lease at a time; the lease expires after
 * p_lease_ttl_seconds, making the run reclaimable by reconcileAbandonedDispatches.
 */
export async function claimDispatch(
    runId: string,
    leaseTtlSeconds: number = 300
): Promise<ClaimDispatchResult> {
    if (!supabaseAdmin) {
        return {
            success: false,
            dispatchAuthorized: false,
            runId: null,
            leasedUntil: null,
            dispatchAttempts: 0,
            error: 'Supabase not configured',
        };
    }

    const { data, error } = await supabaseAdmin.rpc('claim_dispatch', {
        p_run_id: runId,
        p_lease_ttl_seconds: leaseTtlSeconds,
    });

    if (error) {
        return {
            success: false,
            dispatchAuthorized: false,
            runId: null,
            leasedUntil: null,
            dispatchAttempts: 0,
            error: error.message,
        };
    }

    const result = data as any;
    return {
        success: result.success,
        dispatchAuthorized: result.dispatch_authorized ?? false,
        runId: result.run_id ?? null,
        leasedUntil: result.leased_until ?? null,
        dispatchAttempts: result.dispatch_attempts ?? 0,
        error: result.success ? undefined : result.error,
    };
}

export interface RenewDispatchLeaseResult {
    success: boolean;
    runId: string | null;
    leasedUntil: string | null;
    error?: string;
}

/**
 * Extend the dispatch lease on a running run (worker heartbeat).
 * Only 'running' runs with an active lease can be renewed.
 * Prevents lease expiry from permitting overlapping provider execution.
 */
export async function renewDispatchLease(
    runId: string,
    leaseTtlSeconds: number = 300,
    attemptGeneration: number | null = null
): Promise<RenewDispatchLeaseResult> {
    if (!supabaseAdmin) {
        return {
            success: false,
            runId: null,
            leasedUntil: null,
            error: 'Supabase not configured',
        };
    }

    const { data, error } = await supabaseAdmin.rpc('renew_dispatch_lease', {
        p_run_id: runId,
        p_lease_ttl_seconds: leaseTtlSeconds,
        p_attempt_generation: attemptGeneration,
    });

    if (error) {
        return {
            success: false,
            runId: null,
            leasedUntil: null,
            error: error.message,
        };
    }

    const result = data as any;
    return {
        success: result.success,
        runId: result.run_id ?? null,
        leasedUntil: result.leased_until ?? null,
        error: result.success ? undefined : result.error,
    };
}
/**
 * Does NOT release reservations — those remain held until explicit release
 * or settlement. Safe to run on a recovery interval.
 */
export async function reconcileAbandonedDispatches(): Promise<ReconcileAbandonedResult> {
    if (!supabaseAdmin) {
        return { success: false, released: 0, error: 'Supabase not configured' };
    }

    const { data, error } = await supabaseAdmin.rpc('reconcile_abandoned_dispatches', {});

    if (error) {
        return { success: false, released: 0, error: error.message };
    }

    const result = data as any;
    return {
        success: result.success,
        released: result.released ?? 0,
        error: result.success ? undefined : result.error,
    };
}

/**
 * Atomically verify completion and settle the credit reservation.
 *
 * Fail-closed: verifies the run is running with a matching trigger_run_id,
 * the linked reservation is active, then debits balance, marks the
 * reservation settled, and marks the run completed — all in one DB
 * transaction. No customer debit occurs before verified completion.
 *
 * Rejects settlement requests with mismatched execution or reservation
 * identities. Idempotent via p_idempotency_key.
 */
export async function settleExecution(
    runId: string,
    triggerRunId: string,
    idempotencyKey: string | null,
    metadata: Record<string, unknown> = {},
    attemptGeneration: number | null = null,
    recoverSaved: boolean = false
): Promise<SettleExecutionResult> {
    if (!supabaseAdmin) {
        return {
            success: false,
            duplicate: false,
            runId: null,
            remainingSpendable: 0,
            error: 'Supabase not configured',
        };
    }

    const { data, error } = await supabaseAdmin.rpc('settle_execution', {
        p_run_id: runId,
        p_trigger_run_id: triggerRunId,
        p_idempotency_key: idempotencyKey,
        p_metadata: metadata,
        p_attempt_generation: attemptGeneration,
        p_recover_saved: recoverSaved,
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
    metadata: Record<string, unknown> = {},
    workspaceId: string | null = null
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
        p_workspace_id: workspaceId,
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
    triggerRunId: string,
    attemptGeneration: number | null = null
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
        p_attempt_generation: attemptGeneration,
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

export interface FailExecutionResult {
    success: boolean;
    runId: string | null;
    remainingSpendable: number;
    error?: string;
}

/**
 * Atomically mark a run failed AND release its reservation credits.
 * Used when a worker fails after acknowledgement (status = 'running'),
 * since release_admission() returns success without releasing credits
 * for already-terminal runs.
 */
export async function failExecutionAndRelease(
    runId: string,
    reason: string = 'Execution failed',
    attemptGeneration: number | null = null
): Promise<FailExecutionResult> {
    if (!supabaseAdmin) {
        return {
            success: false,
            runId: null,
            remainingSpendable: 0,
            error: 'Supabase not configured',
        };
    }

    const { data, error } = await supabaseAdmin.rpc('fail_execution_and_release', {
        p_run_id: runId,
        p_reason: reason,
        p_attempt_generation: attemptGeneration,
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
