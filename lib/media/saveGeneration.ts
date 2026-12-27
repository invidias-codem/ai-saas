import type { MediaEnvelope } from '@/lib/media/envelope';
import { supabaseAdmin } from '@/lib/supabaseClient';

export async function saveGeneration(conversationId: string, prompt: string, media: MediaEnvelope,
  summary: string, details?: { format: string; route: string; micros: number; credits: number }) {
  let saved = false;
  try {
    if (supabaseAdmin) {
      const now = Date.now();
      const { error } = await supabaseAdmin.from('messages').insert([
        { conversation_id: conversationId, role: 'user', content: prompt, created_at: new Date(now).toISOString() },
        { conversation_id: conversationId, role: 'bot', content: summary, created_at: new Date(now + 1).toISOString(),
          metadata: { weaverMedia: media, ...(details ? { generation: details } : {}) } },
      ]);
      saved = !error;
    }
  } catch {
    // A failed transcript write must never re-submit a paid provider request.
  }
  return Response.json({ media, summary, saved });
}
