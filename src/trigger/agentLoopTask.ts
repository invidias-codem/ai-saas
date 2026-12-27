import { task } from '@trigger.dev/sdk';
import { z } from 'zod';
import { agentJob, claimWeaverJob, assertJobOwner } from '@/lib/trigger/weaverJobs';
import { NIM_MODEL_CODE } from '@/lib/llm/weaverModels';
import { styleGuidance } from '@/lib/ucol/routing/weaverStyle';
import { encodeApprovalEvent, encodeMediaEvent, hasMediaEnvelope, type MediaEnvelope } from '@/lib/media/envelope';
import { calculateInteractionCost, getUserCredits } from '@/lib/subscription/credits';
import { hasUnlimitedUsageAccess, spendCreditsAtomic } from '@/lib/credits';
import { supabaseAdmin } from '@/lib/supabaseClient';
import { budgetKillSwitch } from '@/lib/budget/redisKillSwitch';

export const agentLoopPayloadSchema = agentJob;

export const agentLoopTask = task({
  id: 'agent-loop',
  retry: { maxAttempts: 1 },
  run: async (payload: z.infer<typeof agentJob>) => {
    const job = agentJob.parse(payload);
    const { userId, workspaceId, conversationId, requestId } = job;
    const scope = { userId, workspaceId, conversationId, requestId };
    const key = await claimWeaverJob(job);
    const cost = calculateInteractionCost({ mode: 'agentic', hasAttachments: false });
    const included = await hasUnlimitedUsageAccess(userId);
    if (!supabaseAdmin || (!included && await getUserCredits(userId) < cost)
      || !(await budgetKillSwitch.checkBudget(userId)).allowed) throw new Error('Agent unavailable');

    const { runNimReactLoop } = await import('@/lib/agents/core/nimReactLoop');
    const { buildAgenticRuntime } = await import('./_registry');
    const { getAgenticContext } = await import('./_context');
    const runtime = await buildAgenticRuntime(scope);
    const context = await getAgenticContext({ userId, workspaceId, conversationId });
    const result = await runNimReactLoop(job.userQuery, context, runtime.registry, NIM_MODEL_CODE,
      runtime.systemInstruction + styleGuidance(job.style));
    await assertJobOwner(scope);
    if (result.status === 'halted_for_approval' && result.approvalRequest) {
      return { ...scope, text: encodeApprovalEvent(result.approvalRequest) + '\n' + result.answer };
    }
    if (result.status !== 'success' || !result.answer.trim()) throw new Error('Agent did not finish');

    const media: MediaEnvelope[] = [];
    for (const step of result.trajectory) {
      const data = step.observation?.data;
      if (hasMediaEnvelope(data) && data._media) media.push(data._media);
    }
    const now = Date.now();
    const { error } = await supabaseAdmin.from('messages').insert([
      { conversation_id: conversationId, role: 'user', content: job.userQuery, created_at: new Date(now).toISOString() },
      { conversation_id: conversationId, role: 'bot', content: result.answer, created_at: new Date(now + 1).toISOString(),
        metadata: { requestId, model: NIM_MODEL_CODE, ...(media.length ? { weaverMedia: media[0] } : {}) } },
    ]);
    if (error) throw new Error('Could not save agent answer');
    if (!included) {
      const debit = await spendCreditsAtomic(userId, cost, key, 'Weaver agent answer', { requestId });
      if (!debit?.success || debit.error) console.error('[WEAVER_AGENT_SETTLEMENT_PENDING]', { requestId });
    }
    return { ...scope, text: [...media.map(encodeMediaEvent), result.answer].join('\n') };
  },
});
