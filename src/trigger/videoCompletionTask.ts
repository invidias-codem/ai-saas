import { task, schedules, wait } from '@trigger.dev/sdk';
import { z } from 'zod';
import {
  claimVideoDispatch,
  failVideoJob,
  getOwnedVideoJob,
  listDispatchExhaustedJobs,
  listUndispatchedVideoJobs,
  markDispatchExhausted,
  recordDispatchFailure,
  recordVideoDispatch,
  releaseVideoDispatch,
  type VideoJob,
} from '@/lib/media/videoStore';
import { advanceVideoJob } from '@/lib/media/videoArtifact';
import { dispatchVideoCompletion } from '@/lib/media/videoDispatch';

const payloadSchema = z.object({ jobId: z.string().uuid(), userId: z.string().min(1) }).strict();

const MAX_COMPLETION_ATTEMPTS = 24; // bounded: ~4 minutes of polling at 10s intervals
const STORAGE_LEASE_TTL_MS = 240_000; // must not exceed completion polling budget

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
      if (Date.now() - new Date(job.created_at).getTime() > 45 * 60_000) {
        await failVideoJob(job, 'Video completion timed out. Please try again.');
        return { status: 'failed' };
      }
      if (attempts >= MAX_COMPLETION_ATTEMPTS) {
        await failVideoJob(job, 'Video completion exceeded the maximum number of polling attempts.');
        return { status: 'failed' };
      }
      await advanceVideoJob(job);
      attempts += 1;
      await wait.for({ seconds: 10 });
    }
  },
  onFailure: async ({ payload: input }) => {
    const payload = payloadSchema.parse(input);
    const job = await getOwnedVideoJob(payload.userId, payload.jobId, 'id');
    if (job) await failVideoJob(job, 'The video could not be completed and saved. Please try again.');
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
    for (const job of exhausted) {
      await markDispatchExhausted(job);
    }

    // Then attempt dispatch for remaining undispatched jobs.
    const jobs = await listUndispatchedVideoJobs();
    const results = await Promise.allSettled(jobs.map(async (job) => {
      const leaseToken = await claimVideoDispatch(job);
      if (!leaseToken) return { jobId: job.id, dispatched: false, reason: 'lease_held' };
      try {
        const result = await dispatchVideoCompletion(job);
        if (!result.dispatched && result.errorClass && result.errorMessage) {
          await recordDispatchFailure(job, leaseToken, result.errorClass, result.errorMessage);
        }
        if (result.dispatched) {
          await recordVideoDispatch(job, result.runId!, leaseToken);
        }
        return { jobId: job.id, dispatched: result.dispatched, runId: result.runId };
      } finally {
        await releaseVideoDispatch(job, leaseToken);
      }
    }));
    const dispatched = results.filter(
      (r) => r.status === 'fulfilled' && (r.value as { dispatched?: boolean }).dispatched === true,
    ).length;
    return { checked: jobs.length, dispatched, exhausted: exhausted.length };
  },
});
