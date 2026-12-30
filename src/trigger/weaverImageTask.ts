import { task } from '@trigger.dev/sdk';
import type { z } from 'zod';
import { claimWeaverJob, imageJob } from '@/lib/trigger/weaverJobs';

export const weaverImageTask = task({
  id: 'weaver-image',
  retry: { maxAttempts: 1 },
  run: async (input: z.infer<typeof imageJob>) => {
    const job = imageJob.parse(input);
    await claimWeaverJob(job);
    const { userId, workspaceId, conversationId, requestId, data } = job;
    const { executeQueuedImage } = await import('@/lib/ucol/routing/executeAdaptive');
    const response = await executeQueuedImage(userId, data);
    return { userId, workspaceId, conversationId, requestId, status: response.status, body: await response.json() };
  },
});
