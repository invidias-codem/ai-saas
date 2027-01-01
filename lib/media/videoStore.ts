import type { ReactionCredential } from './videoProvider';
import { randomUUID } from 'node:crypto';
import { supabaseAdmin } from '@/lib/supabaseClient';
import type { ReplicatePrediction } from '@/components/media/types';

export const VIDEO_BUCKET = 'video-artifacts';
export interface VideoJob {
  id: string;
  user_id: string;
  prediction_id: string | null;
  trigger_run_id?: string | null;
  status: 'submitting' | 'starting' | 'processing' | 'persisting' | 'succeeded' | 'failed' | 'canceled';
  object_path: string | null;
  byte_size: number | null;
  error_message: string | null;
  created_at: string;
  updated_at?: string;
  lease_expires_at?: string | null;
  input_hash?: string;
  reaction_credential?: ReactionCredential | null;
  lease_token?: string | null;
  dispatch_attempts?: number;
  last_dispatch_at?: string;
  dispatch_error_class?: string;
  dispatch_error_message?: string;
  dispatch_lease_token?: string | null;
  dispatch_lease_expires_at?: string;
}

export function videoDb() {
  if (!supabaseAdmin) throw new Error('Video storage is not configured');
  return supabaseAdmin;
}

/** Browser contract contains stable application URLs only, never provider URLs. */
export function toVideoPrediction(job: VideoJob): ReplicatePrediction {
  const ready = job.status === 'succeeded' && !!job.object_path;
  return {
    id: job.prediction_id ?? job.id,
    status: ready ? 'succeeded' : job.status === 'failed' || job.status === 'canceled'
      ? job.status : job.status === 'starting' ? 'starting' : 'processing',
    output: ready ? `/api/video/artifacts/${job.id}/preview` : undefined,
    downloadUrl: ready ? `/api/video/artifacts/${job.id}/download` : undefined,
    error: job.error_message ? { detail: job.error_message } : undefined,
  };
}

export async function reserveVideoJob(userId: string, operationKey: string, inputHash: string,
  credential?: ReactionCredential) {
  const { data, error } = await videoDb().from('video_generation_jobs').upsert({
    id: randomUUID(), user_id: userId, operation_key: operationKey, input_hash: inputHash,
    ...(credential ? { reaction_credential: credential } : {}),
  }, { onConflict: 'user_id,operation_key', ignoreDuplicates: true }).select('*').maybeSingle();
  if (error) throw error;
  if (data) return { job: data as VideoJob, created: true };
  const { data: existing, error: readError } = await videoDb().from('video_generation_jobs')
    .select('*').eq('user_id', userId).eq('operation_key', operationKey).single();
  if (readError) throw readError;
  if (existing.input_hash !== inputHash) throw new Error('Video request key was already used for different input');
  return { job: existing as VideoJob, created: false };
}

export async function attachVideoPrediction(job: VideoJob, predictionId: string) {
  const { data, error } = await videoDb().from('video_generation_jobs')
    .update({ prediction_id: predictionId, status: 'starting', updated_at: new Date().toISOString() })
    .eq('id', job.id).eq('user_id', job.user_id).eq('status', 'submitting').select('*').maybeSingle();
  if (error) throw error;
  if (data) return data as VideoJob;
  // An acknowledged-lost write may already have attached the same prediction.
  const existing = await getOwnedVideoJob(job.user_id, job.id, 'id');
  if (existing?.prediction_id !== predictionId) throw new Error('Video prediction binding mismatch');
  return existing;
}

export async function recordVideoDispatch(job: VideoJob, runId: string, leaseToken?: string) {
  const now = new Date();
  const updates: Record<string, unknown> = {
    trigger_run_id: runId,
    updated_at: now.toISOString(),
  };
  let query = videoDb().from('video_generation_jobs').update(updates)
    .eq('id', job.id).eq('user_id', job.user_id).is('trigger_run_id', null);
  if (leaseToken) {
    query = query.eq('dispatch_lease_token', leaseToken)
      .or(`dispatch_lease_expires_at.is.null,dispatch_lease_expires_at.gt.${now.toISOString()}`);
  }
  const { data, error } = await query.select('id').maybeSingle();
  if (error) throw error;
  // Zero rows means the lease was already released or expired — do not report success.
  if (!data) throw new Error('Dispatch acknowledgement rejected: lease not held');
}

/** Atomic claim: only one worker may attempt dispatch for a given job.
 *
 * Re-reads the persisted counter from the row (never trusts a stale snapshot)
 * and performs a conditional increment with a cap in a single statement.
 * Returns null when attempts are exhausted or another worker holds a live lease.
 */
export async function claimVideoDispatch(job: VideoJob, ttlSeconds = 120): Promise<string | null> {
  const now = new Date();
  const leaseToken = randomUUID();
  const expiresAt = new Date(now.getTime() + ttlSeconds * 1000);

  // Read the persisted counter fresh — never trust a stale caller snapshot.
  const { data: current, error: readError } = await videoDb().from('video_generation_jobs')
    .select('dispatch_attempts')
    .eq('id', job.id).eq('user_id', job.user_id).maybeSingle();
  if (readError) throw readError;
  if (!current || !Number.isInteger(current.dispatch_attempts)) return null;
  const attempts = current.dispatch_attempts;
  if (attempts >= 10) return null;

  const { data, error } = await videoDb().from('video_generation_jobs')
    .update({
      dispatch_lease_token: leaseToken,
      dispatch_lease_expires_at: expiresAt.toISOString(),
      dispatch_attempts: attempts + 1,
      last_dispatch_at: now.toISOString(),
      updated_at: now.toISOString(),
    })
    .eq('id', job.id).eq('user_id', job.user_id)
    .is('trigger_run_id', null).not('prediction_id', 'is', null)
    .in('status', ['starting', 'processing'])
    .eq('dispatch_attempts', attempts).lte('dispatch_attempts', 9)
    .or(`dispatch_lease_token.is.null,dispatch_lease_expires_at.lt.${now.toISOString()}`)
    .select('id, dispatch_attempts').maybeSingle();
  if (error) throw error;
  return data ? leaseToken : null;
}

export async function releaseVideoDispatch(job: VideoJob, leaseToken: string) {
  const { error } = await videoDb().from('video_generation_jobs').update({
    dispatch_lease_token: null,
    dispatch_lease_expires_at: null,
    updated_at: new Date().toISOString(),
  }).eq('id', job.id).eq('user_id', job.user_id).eq('dispatch_lease_token', leaseToken);
  if (error) throw error;
}

export async function recordDispatchFailure(
  job: VideoJob,
  leaseToken: string,
  errorClass: string,
  errorMessage: string,
) {
  const now = new Date();
  const { error } = await videoDb().from('video_generation_jobs').update({
    dispatch_error_class: errorClass,
    dispatch_error_message: errorMessage,
    dispatch_lease_token: null,
    dispatch_lease_expires_at: null,
    updated_at: now.toISOString(),
  }).eq('id', job.id).eq('user_id', job.user_id).eq('dispatch_lease_token', leaseToken);
  if (error) throw error;
}

/** Trusted scheduled worker reads this bounded outbox, then rechecks ownership. */
export async function listUndispatchedVideoJobs(): Promise<VideoJob[]> {
  const { data, error } = await videoDb().from('video_generation_jobs').select('*')
    .is('trigger_run_id', null).not('prediction_id', 'is', null)
    .in('status', ['starting', 'processing'])
    .lte('dispatch_attempts', 9)
    .order('created_at').limit(100);
  if (error) throw error;
  return data as VideoJob[];
}

/** Recovery for uploads is independent of dispatch eligibility and run ID. */
export async function listInterruptedVideoUploads(): Promise<VideoJob[]> {
  const now = new Date().toISOString();
  const { data, error } = await videoDb().from('video_generation_jobs').select('*')
    .eq('status', 'persisting').not('prediction_id', 'is', null)
    .or(`lease_expires_at.is.null,lease_expires_at.lt.${now}`)
    .order('updated_at').limit(5);
  if (error) throw error;
  return data as VideoJob[];
}

/** Find jobs whose dispatch attempts are exhausted but still stuck in non-terminal status. */
// A worker that returned a handle may be queued even when its ID write failed.
// Let it finish through the existing job deadline. Recheck in the final UPDATE.
function canFinalizeDispatch(now: Date) {
  const cutoff = new Date(now.getTime() - 45 * 60_000).toISOString();
  return `dispatch_error_class.is.null,dispatch_error_class.neq.ACKNOWLEDGEMENT_FAILED,created_at.lt.${cutoff}`;
}

export async function listDispatchExhaustedJobs(): Promise<VideoJob[]> {
  const { data, error } = await videoDb().from('video_generation_jobs').select('*')
    .is('trigger_run_id', null).not('prediction_id', 'is', null)
    .in('status', ['starting', 'processing'])
    .gt('dispatch_attempts', 9).or(canFinalizeDispatch(new Date()))
    .order('created_at').limit(100);
  if (error) throw error;
  return data as VideoJob[];
}

/** Mark a job whose dispatch attempts are exhausted as terminally failed.
 *
 * Guards against failing a job while a dispatch lease is still live — a
 * worker may be mid-acknowledgement with a successful Trigger run ID.
 */
export async function markDispatchExhausted(job: VideoJob) {
  const now = new Date();
  const { data, error } = await videoDb().from('video_generation_jobs').update({
    status: 'failed', dispatch_lease_token: null, dispatch_lease_expires_at: null,
    error_message: 'Dispatch attempts exhausted. Generation could not be started. Please try again.',
    updated_at: now.toISOString(),
  }).eq('id', job.id).eq('user_id', job.user_id)
    .in('status', ['starting', 'processing'])
    .is('trigger_run_id', null).not('prediction_id', 'is', null)
    .gt('dispatch_attempts', 9).is('lease_token', null)
    .or(canFinalizeDispatch(now))
    // An expired lease (even non-null) means the owning worker is gone —
    // recovery may reclaim the job. Only an unexpired live lease blocks failure.
    .or(`dispatch_lease_expires_at.is.null,dispatch_lease_expires_at.lt.${now.toISOString()}`).select('id').maybeSingle();
  if (error) throw error;
  return !!data;
}

// Service-role reads ALWAYS carry the authenticated owner, even though RLS is bypassed.
export async function getOwnedVideoJob(userId: string, key: string, by: 'id' | 'prediction_id' = 'prediction_id') {
  const { data, error } = await videoDb().from('video_generation_jobs')
    .select('*').eq(by, key).eq('user_id', userId).maybeSingle();
  if (error) throw error;
  return data as VideoJob | null;
}

export async function getLatestVideoPrediction(userId: string): Promise<ReplicatePrediction | null> {
  const { data, error } = await videoDb().from('video_generation_jobs').select('*')
    .eq('user_id', userId).not('prediction_id', 'is', null)
    .order('created_at', { ascending: false }).limit(1).maybeSingle();
  if (error) throw error;
  return data ? toVideoPrediction(data as VideoJob) : null;
}

export async function failVideoJob(job: VideoJob, message: string, status: 'failed' | 'canceled' = 'failed') {
  const now = new Date();
  const { error } = await videoDb().from('video_generation_jobs')
    .update({ status, error_message: message, updated_at: now.toISOString() })
    .eq('id', job.id).eq('user_id', job.user_id)
    .not('status', 'in', '(succeeded,failed,canceled)')
    .is('lease_token', null)
    .or(`lease_expires_at.is.null,lease_expires_at.lt.${now.toISOString()}`);
  if (error) throw error;
}

/** Atomic lease prevents overlapping worker/poll retries from writing simultaneously. */
export async function claimVideoPersistence(job: VideoJob) {
  const now = new Date();
  const leaseToken = randomUUID();
  // Storage lease must not exceed completion polling budget (240s).
  const { data, error } = await videoDb().from('video_generation_jobs').update({
    status: 'persisting', lease_token: leaseToken,
    lease_expires_at: new Date(now.getTime() + 240_000).toISOString(), updated_at: now.toISOString(),
  }).eq('id', job.id).eq('user_id', job.user_id).not('status', 'in', '(succeeded,failed,canceled)')
    .or(`lease_expires_at.is.null,lease_expires_at.lt.${now.toISOString()}`).select('id').maybeSingle();
  if (error) throw error;
  return data ? leaseToken : null;
}

export async function finishVideoPersistence(job: VideoJob, leaseToken: string, path: string, size: number) {
  const { data, error } = await videoDb().from('video_generation_jobs').update({
    status: 'succeeded', object_path: path, byte_size: size, error_message: null,
    lease_token: null, lease_expires_at: null, updated_at: new Date().toISOString(),
  }).eq('id', job.id).eq('user_id', job.user_id).eq('lease_token', leaseToken).eq('status', 'persisting')
    .gt('lease_expires_at', new Date().toISOString()).select('id').maybeSingle();
  if (error) throw error;
  if (!data) throw new Error('Storage lease lost before upload commit');
}

export async function releaseVideoPersistence(job: VideoJob, leaseToken: string) {
  const { error } = await videoDb().from('video_generation_jobs').update({
    lease_token: null, lease_expires_at: null, updated_at: new Date().toISOString(),
  }).eq('id', job.id).eq('user_id', job.user_id).eq('lease_token', leaseToken).eq('status', 'persisting');
  if (error) throw error;
}
