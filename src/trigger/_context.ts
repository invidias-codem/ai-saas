import { supabaseAdmin } from '@/lib/supabaseClient';
import type { AgentContext } from '@/lib/agents/core/types';

/**
 * Builds the minimal AgentContext required by `runNimReactLoop` on the Trigger.dev
 * worker. The worker has no Clerk request/session, so the context is assembled
 * after claimWeaverJob has verified the user, workspace and thread. Keep prior
 * text out of the Trigger payload and never restore tool or approval state.
 */
export async function getAgenticContext(args: {
  userId: string;
  workspaceId: string;
  conversationId?: string;
}): Promise<AgentContext> {
  if (!supabaseAdmin || !args.conversationId) throw new Error('Missing agent context');
  const { data, error } = await supabaseAdmin.from('messages')
    .select('role, content').eq('conversation_id', args.conversationId)
    .order('created_at', { ascending: false }).limit(12);
  if (error) throw new Error('Conversation history unavailable');
  const history = (data ?? []).reverse().flatMap(row => {
    if (!['bot', 'assistant', 'user'].includes(row.role) || typeof row.content !== 'string') return [];
    const content = row.content.replace(/<thought_signature>[\s\S]*?<\/thought_signature>/gi, '').trim().slice(0, 4000);
    return content ? [{ role: row.role === 'user' ? 'user' : 'assistant', content }] : [];
  });
  return {
    userId: args.userId,
    sessionId: args.conversationId,
    workspaceId: args.workspaceId,
    userRole: 'user',
    history,
    enableTelemetry: true,
    operatorApprovalMode: 'non-interactive',
  };
}
