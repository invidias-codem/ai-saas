import { advanceVideoJob } from './videoArtifact';
import { getOwnedVideoJob, videoDb, type VideoJob } from './videoStore';

const WINDOW_MS = 45 * 60_000;
const CHECK_MS = 10_000;

/** Only an attached prediction without an acknowledged worker needs this fallback. */
export function recoveryState(job: VideoJob, now = Date.now()) {
  if (!job.prediction_id || job.trigger_run_id ||
      !['starting', 'processing', 'persisting'].includes(job.status)) return;
  const created = Date.parse(job.created_at);
  if (!Number.isFinite(created) || now < created) return;
  if (now - created >= WINDOW_MS) return 'expired';
  if (job.lease_expires_at && !(Date.parse(job.lease_expires_at) < now)) return;
  if (job.dispatch_lease_expires_at && !(Date.parse(job.dispatch_lease_expires_at) < now)) return;
  if (job.updated_at && Date.parse(job.updated_at) <= now - CHECK_MS) return 'available';
}

/**
 * Throttle across tabs and background checks with a conditional write. This
 * never consumes a dispatch attempt, submits inference, or changes billing.
 * The existing storage lease still arbitrates a race with a late worker.
 */
export async function recoverVideoOnce(job: VideoJob) {
  const now = Date.now();
  if (recoveryState(job, now) !== 'available' || !job.updated_at || !job.prediction_id) return;
  const stamp = new Date(now).toISOString();
  const { data, error } = await videoDb().from('video_generation_jobs')
    .update({ updated_at: stamp })
    .eq('id', job.id).eq('user_id', job.user_id).eq('prediction_id', job.prediction_id)
    .eq('status', job.status).eq('updated_at', job.updated_at).is('trigger_run_id', null)
    .or(`dispatch_lease_expires_at.is.null,dispatch_lease_expires_at.lt.${stamp}`)
    .or(`lease_expires_at.is.null,lease_expires_at.lt.${stamp}`)
    .select('*').maybeSingle();
  if (error) throw error;
  if (data) await advanceVideoJob(data as VideoJob);
}

/** Best effort even if the tab closes. Leave time for the last download/upload. */
export async function watchUndispatchedVideo(owner: string, id: string) {
  const deadline = Date.now() + 150_000;
  for (let i = 0; i < 12; i++) {
    await new Promise(resolve => setTimeout(resolve, CHECK_MS + 500));
    if (Date.now() >= deadline) return;
    try {
      const job = await getOwnedVideoJob(owner, id, 'id');
      if (!job || job.trigger_run_id || !['starting', 'processing', 'persisting'].includes(job.status)
          || recoveryState(job) === 'expired') return;
      await recoverVideoOnce(job);
    } catch {
      console.warn('[VIDEO_FALLBACK_CHECK_FAILED]', { attempt: i + 1 });
    }
  }
}
