import { awaitWeaverResult, conversationEndpoint, operationHeaders } from '@/lib/ucol/routing/weaverTransport';
import { adaptiveRequest, type AdaptiveRequest } from '@/lib/ucol/routing/adaptiveGeneration';
import { generationRequest, restoreMedia } from '@/lib/ucol/routing/generation';
import type { Proposal } from '@/lib/ucol/routing/chatGeneration';
import { readBuild } from './buildStream';

export function confirmProposal(proposal: Proposal, conversationId: string, requestId: string) {
  const request = { conversationId, requestId, confirmed: true, task: proposal.task };
  return proposal.adaptive ? adaptiveRequest.parse({ ...request, quote: proposal.quote }) : generationRequest.parse(request);
}

// Both entry points use the same authenticated transport. A 202 receipt is
// polled, never posted a second time, even if the user navigates away.
export async function deliverGeneration(data: AdaptiveRequest | ReturnType<typeof generationRequest.parse>, signal: AbortSignal) {
  const { task, conversationId } = data;
  const fullBuild = task.format === 'code' && task.mode === 'full';
  const submitted = await fetch(conversationEndpoint, {
    signal, method: 'POST', headers: { 'Content-Type': 'application/json', ...operationHeaders('generate') },
    body: JSON.stringify(data),
  });
  const response = ('quote' in data && task.format === 'image') || fullBuild
    ? await awaitWeaverResult(submitted, conversationId, signal, fullBuild ? 620 : 160) : submitted;
  if (!response.ok) {
    const { status } = response;
    const error = status === 400 && task.format === 'gif' && task.image ? 'Check the photo and GIF settings, then try again.' :
      status === 409 ? 'This request was submitted or the price changed. Check history before starting a new request.' :
      status === 402 ? 'You need more credits for this request.' :
      status === 429 ? 'Too many requests. Wait a moment and try again.' :
      status === 403 ? 'Your plan does not allow this request.' :
      'Could not verify this request. Check your history before trying again.';
    return { kind: 'error', error, status, upgrade: response.headers.get('X-Weaver-Access') === 'premium-required' } as const;
  }
  if (task.format === 'code') {
    const files = await readBuild(response);
    const JSZip = (await import('jszip')).default;
    const zip = new JSZip();
    for (const [path, content] of files) zip.file(path, content);
    return { kind: 'code', archive: await zip.generateAsync({ type: 'blob' }) } as const;
  }
  const result = await response.json();
  const media = restoreMedia(result?.media);
  const expected = task.format === 'gif' || task.format === 'meme' ? 'video' : task.format;
  if (!media || media.type !== expected || typeof result.summary !== 'string') throw new Error('Invalid generation receipt');
  const summary = result.summary + (result.saved ? '' : ' Save this result now. History could not be updated.');
  return { kind: 'media', media, summary } as const;
}
