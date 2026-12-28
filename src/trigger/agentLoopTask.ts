import { resolveRuntimeContext } from '@/lib/ucol/runtimeContextResolver';
import { task } from '@trigger.dev/sdk';
import type { z } from 'zod';
import { agentJob, analysisJob, claimWeaverJob, assertJobOwner } from '@/lib/trigger/weaverJobs';
import { NIM_MODEL_CODE } from '@/lib/llm/weaverModels';
import { styleGuidance } from '@/lib/ucol/routing/weaverStyle';
import { encodeApprovalEvent, encodeMediaEvent, hasMediaEnvelope, type MediaEnvelope } from '@/lib/media/envelope';
import { calculateInteractionCost, getUserCredits } from '@/lib/subscription/credits';
import { hasUnlimitedUsageAccess, spendCreditsAtomic } from '@/lib/credits';
import { supabaseAdmin } from '@/lib/supabaseClient';
import { budgetKillSwitch } from '@/lib/budget/redisKillSwitch';

export const agentLoopPayloadSchema = agentJob;
type AgentJob = z.infer<typeof agentJob>;
type AnalysisJob = z.infer<typeof analysisJob>;

async function runTurn(job: AgentJob | AnalysisJob) {
  const { userId, workspaceId, conversationId, requestId } = job;
  const scope = { userId, workspaceId, conversationId, requestId };
  const key = await claimWeaverJob(job);
  const resolved = await resolveRuntimeContext({
    userId, workspaceId, conversationId, strictValidation: true, surface: 'background-agent',
  });
  if (resolved.error || resolved.workspaceId !== workspaceId) throw new Error('Inactive job scope');
  if (job.kind === 'agent-loop' && (resolved.mode !== 'agentic' ||
      resolved.profile?.allow_agentic_runs === false || resolved.profile?.tool_use_level === 'none')) {
    throw new Error('Agent permission changed');
  }
  const cost = calculateInteractionCost({ mode: job.kind === 'agent-loop' ? 'agentic' : 'quality', hasAttachments: false });
  const included = await hasUnlimitedUsageAccess(userId);
  if (!supabaseAdmin || (!included && await getUserCredits(userId) < cost)
    || !(await budgetKillSwitch.checkBudget(userId)).allowed) throw new Error('Worker unavailable');

  const { getAgenticContext } = await import('./_context');
  const context = await getAgenticContext({ userId, workspaceId, conversationId });
  const media: MediaEnvelope[] = [];
  let answer: string;
  let model: string;
  if (job.kind === 'weaver-analysis') {
    // Costly text analysis stays on the regular conversation engine. The
    // request has no tool registry, agent mode, or serialized credentials.
    const { analyzeTurn } = await import('./_analysis');
    ({ answer, model } = await analyzeTurn(job, context.history, resolved));
  } else {
    const { runNimReactLoop } = await import('@/lib/agents/core/nimReactLoop');
    const { buildAgenticRuntime } = await import('./_registry');
    const runtime = await buildAgenticRuntime(scope);
    model = NIM_MODEL_CODE;
    const result = await runNimReactLoop(job.userQuery, context, runtime.registry, model,
      runtime.systemInstruction + styleGuidance(job.style));
    if (result.status === 'halted_for_approval' && result.approvalRequest) {
      await assertJobOwner(scope);
      return { ...scope, text: encodeApprovalEvent(result.approvalRequest) + '\n' + result.answer };
    }
    if (result.status !== 'success' || !result.answer.trim()) throw new Error('Agent did not finish');
    answer = result.answer;
    for (const step of result.trajectory) {
      const data = step.observation?.data;
      if (hasMediaEnvelope(data) && data._media) media.push(data._media);
    }
  }
  await assertJobOwner(scope);
  const now = Date.now();
  const { error } = await supabaseAdmin.from('messages').insert([
    { conversation_id: conversationId, role: 'user', content: job.userQuery, created_at: new Date(now).toISOString() },
    { conversation_id: conversationId, role: 'bot', content: answer, created_at: new Date(now + 1).toISOString(),
      metadata: { requestId, model, ...(media.length ? { weaverMedia: media[0] } : {}) } },
  ]);
  if (error) throw new Error('Could not save worker answer');
  if (!included) {
    const debit = await spendCreditsAtomic(userId, cost, key, 'Weaver background answer', { requestId });
    if (!debit?.success || debit.error) console.error('[WEAVER_AGENT_SETTLEMENT_PENDING]', { requestId });
  }
  return { ...scope, text: [...media.map(encodeMediaEvent), answer].join('\n') };
}

export const agentLoopTask = task({
  id: 'agent-loop',
  retry: { maxAttempts: 1 },
  run: async (payload: AgentJob) => runTurn(agentJob.parse(payload)),
});

export const weaverAnalysisTask = task({
  id: 'weaver-analysis',
  retry: { maxAttempts: 1 },
  run: async (payload: AnalysisJob) => runTurn(analysisJob.parse(payload)),
});
