import { tasks } from '@trigger.dev/sdk';
import { env } from '@/lib/env';
import {
  claimVideoDispatch,
  getOwnedVideoJob,
  recordDispatchFailure,
  recordVideoDispatch,
  releaseVideoDispatch,
  type VideoJob,
} from './videoStore';

export type DispatchResult = {
  dispatched: boolean;
  runId?: string;
  errorClass?: string;
  errorMessage?: string;
};

const DISPATCH_ERROR_CLASSES = [
  'TRIGGER_NOT_CONFIGURED',
  'TRIGGER_UNAVAILABLE',
  'NETWORK_ERROR',
  'DISPATCH_REJECTED',
  'UNKNOWN_ERROR',
] as const;

function sanitizeDispatchError(error: unknown): { errorClass: string; errorMessage: string } {
  if (error instanceof Error) {
    const className = error.constructor.name
      .replace(/Error$/, '')
      .toUpperCase()
      .replace(/[^A-Z_]/g, '_') || 'ERROR';
    let errorClass: string = DISPATCH_ERROR_CLASSES.includes(
      className as (typeof DISPATCH_ERROR_CLASSES)[number]
    )
      ? className
      : 'UNKNOWN_ERROR';
    // Message-based classification for common Trigger.dev failure modes.
    const lower = error.message.toLowerCase();
    const status = (error as { status?: unknown }).status;
    if (status === 401 || status === 403) {
      errorClass = 'DISPATCH_REJECTED';
    } else if (status === 404 || status === 429 || (typeof status === 'number' && status >= 500)) {
      errorClass = 'TRIGGER_UNAVAILABLE';
    } else if (lower.includes('network') || lower.includes('timeout') || lower.includes('econn')) {
      errorClass = 'NETWORK_ERROR';
    } else if (lower.includes('trigger') && (lower.includes('unavailable') || lower.includes('not found'))) {
      errorClass = 'TRIGGER_UNAVAILABLE';
    } else if (lower.includes('reject') || lower.includes('forbidden') || lower.includes('unauthorized')) {
      errorClass = 'DISPATCH_REJECTED';
    }
    // Never copy error.message — short credential markers can survive redaction.
    // Use fixed, allowlisted messages keyed to the classified error class.
    const fixedMessages: Record<string, string> = {
      TRIGGER_NOT_CONFIGURED: 'Trigger.dev worker is not configured',
      TRIGGER_UNAVAILABLE: 'Trigger.dev worker is unavailable',
      NETWORK_ERROR: 'Network error contacting the completion worker',
      DISPATCH_REJECTED: 'Dispatch was rejected by the completion worker',
      UNKNOWN_ERROR: 'Dispatch failed without a classified error',
    };
    return { errorClass, errorMessage: fixedMessages[errorClass] ?? fixedMessages.UNKNOWN_ERROR };
  }
  return { errorClass: 'UNKNOWN_ERROR', errorMessage: 'Dispatch failed with a non-Error value' };
}

/**
 * Single authoritative dispatch path. Submission and scheduled recovery
 * both call this function. It claims an atomic
 * dispatch lease before contacting Trigger.dev, records the run ID only
 * while holding the lease, and releases the lease in a finally block.
 */
export async function dispatchVideoCompletion(job: VideoJob): Promise<DispatchResult> {
  // Already dispatched — no duplicate work.
  if (job.trigger_run_id) return { dispatched: true, runId: job.trigger_run_id };

  // Claim atomic lease before dispatching — prevents concurrent duplicate
  // submissions and expired workers from recording stale run IDs.
  let leaseToken: string | null;
  try {
    leaseToken = await claimVideoDispatch(job);
  } catch {
    console.warn('[VIDEO_COMPLETION_CLAIM_FAILED]', { jobId: job.id });
    return { dispatched: false, errorClass: 'CLAIM_FAILED', errorMessage: 'Could not claim the completion job.' };
  }
  if (!leaseToken) {
    return {
      dispatched: false,
      errorClass: 'DISPATCH_REJECTED',
      errorMessage: 'Dispatch lease held by another worker or attempts exhausted.',
    };
  }

  let accepted = false;
  try {
    if (!env.TRIGGER_SECRET_KEY) {
      // Already-admitted jobs must still consume their bounded recovery budget.
      const errorClass = 'TRIGGER_NOT_CONFIGURED';
      const errorMessage = 'Trigger.dev worker is not configured';
      await recordDispatchFailure(job, leaseToken, errorClass, errorMessage);
      return { dispatched: false, errorClass, errorMessage };
    }
    const handle = await tasks.trigger('video-completion', { jobId: job.id, userId: job.user_id }, {
      idempotencyKey: `video-completion:${job.id}`,
    });
    accepted = true;
    // Retry only the guarded database write. A lost response may have committed.
    try {
      await recordVideoDispatch(job, handle.id, leaseToken);
    } catch (cause) {
      const current = await getOwnedVideoJob(job.user_id, job.id, 'id');
      if (current?.trigger_run_id === handle.id) return { dispatched: true, runId: handle.id };
      if (!current || current.trigger_run_id || current.dispatch_lease_token !== leaseToken ||
          !current.dispatch_lease_expires_at || !(Date.parse(current.dispatch_lease_expires_at) > Date.now()) ||
          !['starting', 'processing', 'persisting'].includes(current.status)) throw cause;
      await recordVideoDispatch(job, handle.id, leaseToken);
    }
    return { dispatched: true, runId: handle.id };
  } catch (error) {
    const { errorClass, errorMessage } = accepted
      ? { errorClass: 'ACKNOWLEDGEMENT_FAILED', errorMessage: 'A run was returned but its ID could not be confirmed.' }
      : sanitizeDispatchError(error);
    // Record the failure under lease protection so recovery can act on it.
    await recordDispatchFailure(job, leaseToken, errorClass, errorMessage);
    console.warn('[VIDEO_COMPLETION_DISPATCH_FAILED]', { jobId: job.id, errorClass, errorMessage });
    return { dispatched: false, errorClass, errorMessage };
  } finally {
    await releaseVideoDispatch(job, leaseToken);
  }
}
