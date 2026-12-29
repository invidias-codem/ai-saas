import { tasks } from '@trigger.dev/sdk';
import { env } from '@/lib/env';
import {
  claimVideoDispatch,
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
    let message = error.message
      // Redact short bearer/API key patterns (sk-, rk-, pk-, etc.) BEFORE long-token redaction
      .replace(/\b(sk|rk|pk|rk_live|sk_live|replicate|trigger)[A-Za-z0-9_\-\.]{8,}/gi, '[key-redacted]')
      // Redact Authorization header values
      .replace(/Bearer\s+[A-Za-z0-9_\-\.]{8,}/gi, 'Bearer [redacted]')
      // Redact long tokens/hostnames (20+ chars)
      .replace(/[A-Za-z0-9_\-\.]{20,}/g, '[redacted]')
      // Redact hostnames and service names
      .replace(/trigger\.dev/gi, '[service]')
      .replace(/api\.[a-z0-9.\-]+\.[a-z]+/gi, '[api-host]');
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
    const lower = message.toLowerCase();
    if (lower.includes('network') || lower.includes('timeout') || lower.includes('econn')) {
      errorClass = 'NETWORK_ERROR';
    } else if (lower.includes('trigger') && (lower.includes('unavailable') || lower.includes('not found'))) {
      errorClass = 'TRIGGER_UNAVAILABLE';
    } else if (lower.includes('reject') || lower.includes('forbidden') || lower.includes('unauthorized')) {
      errorClass = 'DISPATCH_REJECTED';
    }
    return { errorClass, errorMessage: message || 'Dispatch failed without a message' };
  }
  return { errorClass: 'UNKNOWN_ERROR', errorMessage: 'Dispatch failed with a non-Error value' };
}

/**
 * Single authoritative dispatch path. Every caller (submission, recovery,
 * duplicate replay) routes through this function. It claims an atomic
 * dispatch lease before contacting Trigger.dev, records the run ID only
 * while holding the lease, and releases the lease in a finally block.
 */
export async function dispatchVideoCompletion(job: VideoJob): Promise<DispatchResult> {
  // Already dispatched — no duplicate work.
  if (job.trigger_run_id) return { dispatched: true, runId: job.trigger_run_id };
  if (!env.TRIGGER_SECRET_KEY) {
    return { dispatched: false, errorClass: 'TRIGGER_NOT_CONFIGURED', errorMessage: 'Trigger.dev worker is not configured' };
  }

  // Claim atomic lease before dispatching — prevents concurrent duplicate
  // submissions and expired workers from recording stale run IDs.
  const leaseToken = await claimVideoDispatch(job);
  if (!leaseToken) {
    return {
      dispatched: false,
      errorClass: 'DISPATCH_REJECTED',
      errorMessage: 'Dispatch lease held by another worker or attempts exhausted.',
    };
  }

  try {
    const handle = await tasks.trigger('video-completion', { jobId: job.id, userId: job.user_id }, {
      idempotencyKey: `video-completion:${job.id}`,
    });
    // Record run ID only while holding the current lease (R4).
    await recordVideoDispatch(job, handle.id, leaseToken);
    return { dispatched: true, runId: handle.id };
  } catch (error) {
    const { errorClass, errorMessage } = sanitizeDispatchError(error);
    // Record the failure under lease protection so recovery can act on it.
    await recordDispatchFailure(job, leaseToken, errorClass, errorMessage);
    console.warn('[VIDEO_COMPLETION_DISPATCH_FAILED]', { jobId: job.id, errorClass, errorMessage });
    return { dispatched: false, errorClass, errorMessage };
  } finally {
    await releaseVideoDispatch(job, leaseToken);
  }
}
