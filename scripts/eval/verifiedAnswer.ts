import type { ConversationEngineResult } from "../../lib/llm/conversationEngine";
import { PROVIDER_ERROR_EVENT_PREFIX } from "../../lib/media/envelope";

// Check the provider-owned state only after the stream drains. HTTP success
// and a nonempty diagnostic message are insufficient to score a candidate.
export async function verifiedAnswer(reply: ConversationEngineResult) {
  const body = await new Response(reply.stream).text();
  if (reply.debug?.error || !reply.actualModelId || reply.completion?.status !== 'completed' ||
      body.includes(PROVIDER_ERROR_EVENT_PREFIX)) return null;
  const text = body.replace(/__MODEL_SWITCH_EVENT__:[^\n]*\n?/g, '')
    .replace(/<thought_signature>[\s\S]*?<\/thought_signature>/gi, '').trim();
  return text ? { text, model: reply.actualModelId } : null;
}
