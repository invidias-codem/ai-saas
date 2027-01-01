import { z } from 'zod';
import { awaitWeaverResult, conversationEndpoint, operationHeaders } from '@/lib/ucol/routing/weaverTransport';
import { adaptiveRequest, type AdaptiveRequest } from '@/lib/ucol/routing/adaptiveGeneration';
import { generationRequest, restoreMedia } from '@/lib/ucol/routing/generation';
import type { Proposal } from '@/lib/ucol/routing/chatGeneration';
import { readBuild } from './buildStream';

export function confirmProposal(proposal: Proposal, conversationId: string, requestId: string) {
  const request = { conversationId, requestId, confirmed: true, task: proposal.task };
  return proposal.adaptive ? adaptiveRequest.parse({ ...request, quote: proposal.quote }) : generationRequest.parse(request);
}

export const buildReference = z.object({ requestId: z.string().uuid(), buildId: z.string().uuid() }).strict();
export type BuildReference = z.infer<typeof buildReference>;

export async function buildArchive(response: Response) {
  const files = await readBuild(response);
  const JSZip = (await import('jszip')).default;
  const zip = new JSZip();
  for (const [path, content] of files) zip.file(path, content);
  return zip.generateAsync({ type: 'blob' });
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
  if (fullBuild && submitted.status === 202) {
    const reference = buildReference.parse(await submitted.json());
    if (reference.requestId !== data.requestId) throw new Error('Mismatched build reference');
    return { kind: 'queued', reference } as const;
  }
  const response = 'quote' in data && task.format === 'image'
    ? await awaitWeaverResult(submitted, conversationId, signal, 160) : submitted;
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
    return { kind: 'code', archive: await buildArchive(response) } as const;
  }
  const result = await response.json();
  const media = restoreMedia(result?.media);
  const expected = task.format === 'gif' || task.format === 'meme' ? 'video' : task.format;
  if (!media || media.type !== expected || typeof result.summary !== 'string') throw new Error('Invalid generation receipt');
  const summary = result.summary + (result.saved ? '' : ' Save this result now. History could not be updated.');
  return { kind: 'media', media, summary } as const;
}
