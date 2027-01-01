import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { BuildProgressView } from '@/components/chat/BuildProgressView';
import { fetchBuildStatus } from '@/components/chat/GenerationCard';
import { buildArchive, confirmProposal, deliverGeneration } from '@/components/weaver-genesis/deliverGeneration';
import { proposeGeneration } from '@/lib/ucol/routing/chatGeneration';
import { restoreMedia } from '@/lib/ucol/routing/generation';
import { InlineMediaCard } from '@/components/chat/InlineMediaCard';
jest.mock('@/components/media/GenerationStates', () => ({}));
jest.mock('@/components/media/VideoResult', () => ({}));
jest.mock('@/components/weaver-genesis/GifExport', () => ({}));
const id = '5c8377b6-114c-43a7-a755-47bd6e4cfdca';
const ref = { requestId: id, buildId: '2113d39a-8af5-4720-b282-f728d016267a' };
afterEach(() => { jest.restoreAllMocks(); });

test('HTML requests never silently become a ZIP, an adaptive run, or a legacy video price', () => {
  for (const pricing of [null, 'unavailable' as const, { creditsPerDollar: 100, included: false }]) {
    for (const prompt of ['/html create a calculator', 'Can you generate a .html file for a gig generator using a mock API for simulation', 'Build an HTML calculator app']) {
      expect(proposeGeneration(prompt, pricing)).toMatchObject({ kind: 'review', format: 'html' });
    }
  }
});

test('stored HTML and build files are escaped text, with no active preview', () => {
  const content = '<script>alert(1)</script>';
  const media = restoreMedia({ type: 'html', htmlContent: content });
  if (!media) throw new Error('Missing media');
  for (const view of [<InlineMediaCard key="html" envelope={media} />,
    <BuildProgressView key="code" snapshot={{ status: 'running', phase: 'generating', available: false,
      progress: 75, plan: { appName: 'Test' }, files: [{ path: 'index.html', content }] }} />]) {
    const markup = renderToStaticMarkup(view);
    expect(markup).toContain('&lt;script&gt;');
    expect(markup).not.toMatch(/<(?:script|iframe)\b/);
  }
});

test('a full build is submitted once and progress, reopen and archive reads are status only', async () => {
  const proposal = proposeGeneration('Build an app in full mode', null);
  if (proposal?.kind !== 'ready') throw new Error('Missing proposal');
  const send = jest.spyOn(globalThis, 'fetch')
    .mockResolvedValueOnce(Response.json(ref, { status: 202 }))
    .mockImplementation(async () => Response.json({}));
  const queued = await deliverGeneration(confirmProposal(proposal, id, id), new AbortController().signal);
  expect(queued).toEqual({ kind: 'queued', reference: ref });
  const restored = JSON.parse(JSON.stringify(ref));
  for (const details of [true, false, true, undefined]) await fetchBuildStatus(id, restored, details);
  expect(send.mock.calls.map(([, opts]) => new Headers(opts?.headers).get('X-Weaver-Operation')))
    .toEqual(['generate', 'status', 'status', 'status', 'status']);
  expect(JSON.parse(String(send.mock.calls[1][1]?.body))).toEqual({
    conversationId: id, requestId: id, observe: { buildId: ref.buildId, details: true },
  });
});

test('a mismatched receipt cannot bind an unrelated build', async () => {
  const proposal = proposeGeneration('/code full build of a calculator', null);
  if (proposal?.kind !== 'ready') throw new Error('Missing proposal');
  jest.spyOn(globalThis, 'fetch').mockResolvedValueOnce(Response.json({ ...ref, requestId: ref.buildId }, { status: 202 }));
  await expect(deliverGeneration(confirmProposal(proposal, id, id), new AbortController().signal)).rejects.toThrow('Mismatched');
});

test('the completed stream produces a ZIP whose inner UTF-8 file bytes match the artifact', async () => {
  const JSZip = (await import('jszip')).default;
  const file = { path: 'src/index.ts', content: 'export const sky = "🌌";\n' };
  const response = new Response('event: file-generated\ndata: ' + JSON.stringify(file) + '\n\nevent: done\ndata: {}\n\n');
  const archive = await buildArchive(response);
  const reopened = await JSZip.loadAsync(await archive.arrayBuffer());
  expect(await reopened.file(file.path)?.async('uint8array')).toEqual(new TextEncoder().encode(file.content));
});
