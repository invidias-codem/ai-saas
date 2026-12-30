import type { RuntimeContextResult } from '@/lib/ucol/runtimeContextResolver';
import { buildMemoryPlan } from '@/lib/ucol/routing/decision';
import type { z } from 'zod';
import type { analysisJob } from '@/lib/trigger/weaverJobs';
import { generateConversationReply } from '@/lib/llm/conversationEngine';
import { createPersonaSession } from '@/lib/consultant/personaSession';
import { supabaseAdmin } from '@/lib/supabaseClient';
import { budgetKillSwitch } from '@/lib/budget/redisKillSwitch';

export async function analyzeTurn(job: z.infer<typeof analysisJob>,
  history: Array<{ role: 'user' | 'assistant'; content: string }>, resolved: Pick<RuntimeContextResult, 'ucolContext' | 'profile'>) {
  const { workspaceId, conversationId, userId, requestId, userQuery } = job;
  if (!supabaseAdmin) throw new Error('Workspace unavailable');
  const { data, error } = await supabaseAdmin.from('workspace_personas').select('content')
    .eq('workspace_id', workspaceId).order('created_at', { ascending: false }).limit(1).maybeSingle();
  if (error) throw new Error('Workspace persona unavailable');
  const messages = history.map(({ role, content }) => ({ role, text: content }));
  messages.push({ role: 'user', text: userQuery });
  const reply = await generateConversationReply({
    userId, clerkUser: null, conversationId, request: { messages, workspaceId, mode: 'quality' },
  }, {
    memoryPlan: buildMemoryPlan({
      context: resolved.ucolContext, agentMode: 'quality',
      signals: { hasAttachments: false, messageHistoryCount: history.length, profile: resolved.profile },
    }),
    requestId, responseStyle: job.style, weaverEffort: 'extended',
    personaSession: data?.content ? createPersonaSession('custom', conversationId, data.content) : undefined,
    // The worker explicitly awaits its own spend and persistence below.
    disableSideEffects: true,
  });
  const raw = await new Response(reply.stream).text();
  const answer = raw.replace(/__MODEL_SWITCH_EVENT__:[^\n]*\n?/g, '')
    .replace(/<thought_signature>[\s\S]*?<\/thought_signature>/gi, '').trim();
  const model = reply.actualModelId;
  if (model) {
    const inputTokens = Math.ceil(messages.reduce((n, m) => n + m.text.length, 0) / 4);
    await budgetKillSwitch.recordSpend(userId, inputTokens, Math.ceil(answer.length / 4), model)
      .catch(() => console.warn('[WEAVER_ANALYSIS_SPEND_PENDING]', { requestId }));
  }
  if (!model || reply.completion?.status !== 'completed' || !answer || raw.includes('__PROVIDER_ERROR_EVENT__:')) {
    throw new Error('Analysis did not finish');
  }
  return { model, answer };
}
