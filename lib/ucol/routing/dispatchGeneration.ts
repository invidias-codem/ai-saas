import { unavailableHtml } from './htmlGate';
import { saveGeneration } from '@/lib/media/saveGeneration';
import { POST as image } from '@/app/api/image/route';
import { POST as music } from '@/app/api/music/route';
import { POST as video } from '@/app/api/video/route';
import { GET as code } from '@/app/api/code-builder/stream/route';
import { routeGeneration, restoreMedia, type Generation } from './generation';

const mediaHandlers = { image, music, video };

// Called only after the caller has authorized this specific thread. Use the
// same handlers as the dashboards so rate limits and credit checks stay intact.
export async function dispatchGeneration(request: Request, conversationId: string, task: Generation, requestId?: string) {
  const route = routeGeneration(task);
  if (route.target === 'html') return unavailableHtml();
  const headers = new Headers(request.headers);
  headers.delete('content-length');
  headers.set('content-type', 'application/json');
  headers.set('idempotency-key', task.format === 'gif' && requestId
    ? `weaver:gif:${conversationId}:${requestId}` : crypto.randomUUID());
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
    : { type: route.target, predictionId: result.id, format: task.format });
  if (!media) return Response.json({ error: 'Could not confirm generation' }, { status: 502 });

  const summary = route.target === 'image' ? 'Generated your image selection.' :
    route.target === 'music' ? 'Submitted your music request.' :
    task.format === 'gif' ? 'Your GIF will appear here when it’s ready.' :
    task.format === 'meme' ? 'Creating your video meme.' : 'Submitted your video request.';
  return saveGeneration(conversationId, task.prompt, media, summary);
}
