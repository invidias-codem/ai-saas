import type { MediaEnvelope } from '@/lib/media/envelope';
import { POST as image } from '@/app/api/image/route';
import { POST as music } from '@/app/api/music/route';
import { POST as video } from '@/app/api/video/route';
import { GET as code } from '@/app/api/code-builder/stream/route';
import { supabaseAdmin } from '@/lib/supabaseClient';
import { routeGeneration, restoreMedia, type Generation } from './generation';

const mediaHandlers = { image, music, video };

// Called only after the caller has authorized this specific thread. Use the
// same handlers as the dashboards so rate limits and credit checks stay intact.
export async function dispatchGeneration(request: Request, conversationId: string, task: Generation) {
  const route = routeGeneration(task);
  const headers = new Headers(request.headers);
  headers.delete('content-length');
  headers.set('content-type', 'application/json');
  headers.set('idempotency-key', crypto.randomUUID());
  if (route.target === 'code') {
    // Internal adapter only. No network request, external prompt URL, or
    // forwarding arbitrary user query parameters into the builder.
    const url = new URL('/api/code-builder/stream', request.url);
    url.search = new URLSearchParams({ prompt: route.input.prompt, mode: route.input.mode }).toString();
    return code(new Request(url, { headers, signal: request.signal }));
  }
  const response = await mediaHandlers[route.target](new Request(new URL('/api/' + route.target, request.url), {
    method: 'POST', headers, body: JSON.stringify(route.input), signal: request.signal,
  }));
  if (!response.ok) {
    return Response.json({ error: 'Generation unavailable' }, { status: response.status });
  }
  const result = await response.json();
  const media = restoreMedia(route.target === 'image'
    ? { type: 'image', urls: result.images }
    : { type: route.target, predictionId: result.id });
  if (!media) return Response.json({ error: 'Could not confirm generation' }, { status: 502 });

  const summary = route.target === 'image' ? 'Generated your image selection.' :
    route.target === 'music' ? 'Submitted your music request.' : 'Submitted your video request.';
  return saveGeneration(conversationId, task.prompt, media, summary);
}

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
