import { task, schedules, wait } from '@trigger.dev/sdk';
import { z } from 'zod';
import {
  failVideoJob,
  getOwnedVideoJob,
  listDispatchExhaustedJobs,
  listInterruptedVideoUploads,
  listUndispatchedVideoJobs,
  markDispatchExhausted,
  type VideoJob,
} from '@/lib/media/videoStore';
import { advanceVideoJob } from '@/lib/media/videoArtifact';
import { dispatchVideoCompletion } from '@/lib/media/videoDispatch';

const payloadSchema = z.object({ jobId: z.string().uuid(), userId: z.string().min(1) }).strict();

const MAX_COMPLETION_ATTEMPTS = 24; // bounded: ~4 minutes of polling at 10s intervals
const MAX_JOB_AGE_MS = 45 * 60_000;

async function timeoutResult(job: VideoJob, message: string) {
  // A competing uploader may still complete, or its object may need recovery.
  if (job.status !== 'persisting') await failVideoJob(job, message);
  const current = await getOwnedVideoJob(job.user_id, job.id, 'id');
  if (!current) throw new Error('Video job not found after timeout');
  return { status: current.status };
}

async function recoverUpload(job: VideoJob) {
  try {
    // The existing persisting path claims a lease and checks the bucket first.
    await advanceVideoJob(job);
  } catch {
    console.warn('[VIDEO_STORAGE_RECOVERY_FAILED]', { jobId: job.id });
    if (Date.now() - Date.parse(job.created_at) >= MAX_JOB_AGE_MS) {
      await failVideoJob(job, 'The video could not be saved before the recovery deadline.');
    }
  }
}

export const videoCompletionTask = task({
  id: 'video-completion',
  maxDuration: 3600,
  retry: { maxAttempts: 3, factor: 2, minTimeoutInMs: 1000, maxTimeoutInMs: 60_000 },
  run: async (input: z.infer<typeof payloadSchema>) => {
    const payload = payloadSchema.parse(input);
    let attempts = 0;
    for (;;) {
      const job = await getOwnedVideoJob(payload.userId, payload.jobId, 'id');
      if (!job) throw new Error('Video job not found');
      if (['succeeded', 'failed', 'canceled'].includes(job.status)) return { status: job.status };
      if (Date.now() - new Date(job.created_at).getTime() > MAX_JOB_AGE_MS) {
        return timeoutResult(job, 'Video completion timed out. Please try again.');
      }
      if (attempts >= MAX_COMPLETION_ATTEMPTS) {
        return timeoutResult(job, 'Video completion exceeded the maximum number of polling attempts.');
      }
      await advanceVideoJob(job);
      attempts += 1;
      await wait.for({ seconds: 10 });
    }
  },
  onFailure: async ({ payload: input }) => {
    const payload = payloadSchema.parse(input);
    const job = await getOwnedVideoJob(payload.userId, payload.jobId, 'id');
    if (job && job.status !== 'persisting') await failVideoJob(job, 'The video could not be completed and saved. Please try again.');
  },
});

// A persisted prediction is an outbox entry until dispatch is recorded.
// This repairs a failed dispatch even when the user has closed the page.
export const videoCompletionRecoveryTask = schedules.task({
  id: 'video-completion-recovery',
  cron: '*/2 * * * *',
  run: async () => {
    // First, terminally fail any jobs whose dispatch attempts are exhausted.
    const exhausted = await listDispatchExhaustedJobs();
    let failed = 0;
    for (const job of exhausted) {
      if (await markDispatchExhausted(job)) failed += 1;
    }

    // Then attempt dispatch for remaining undispatched jobs.
    // dispatchVideoCompletion manages its own dispatch lease — single
    // authoritative path, no separate claim/release needed here.
    const jobs = await listUndispatchedVideoJobs();
    const results = await Promise.allSettled(jobs.map(async (job) => {
      const result = await dispatchVideoCompletion(job);
      return { jobId: job.id, dispatched: result.dispatched, runId: result.runId };
    }));
    const dispatched = results.filter(
      (r) => r.status === 'fulfilled' && (r.value as { dispatched?: boolean }).dispatched === true,
    ).length;
    const uploads = await listInterruptedVideoUploads();
    await Promise.all(uploads.map(recoverUpload));
    return { checked: jobs.length, dispatched, exhausted: failed };
  },
});
