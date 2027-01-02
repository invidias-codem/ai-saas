import { needsFormatSuggestion, proposeGeneration } from '@/lib/ucol/routing/chatGeneration';
import { confirmProposal, deliverGeneration } from '@/components/weaver-genesis/deliverGeneration';
import { adaptiveRequest } from '@/lib/ucol/routing/adaptiveGeneration';

const pricing = { creditsPerDollar: 100, included: false };
const id = '5c8377b6-114c-43a7-a755-47bd6e4cfdca';
function ready(prompt: string, price: typeof pricing | null = pricing) {
  const proposal = proposeGeneration(prompt, price);
  if (proposal?.kind !== 'ready') throw new Error('Expected a proposal for ' + prompt);
  return proposal;
}

test.each([
  ['Generate a poster for Sky', { format: 'image', amount: '1', resolution: '3:4', design: 'auto' }, 3],
  ['Make 3 vertical posters for Sky', { amount: '3', resolution: '9:16' }, 9],
  ['Create a poster of a bird, image count: 2', { amount: '2', resolution: '3:4' }, 6],
  ['Make three beautiful 16:9 images of a lake', { amount: '3', resolution: '16:9' }, 1],
  ['Make a poster for Sky, do not include words', { amount: '1', resolution: '3:4' }, 3],
  ['Draw a picture of two cats', { amount: '1', resolution: '1:1' }, 1],
  ['Generate a GIF of a dancing bird', { format: 'gif', aspectRatio: '9:16', resolution: '480p' }, 2],
  ['Make a meme about deadlines', { format: 'meme', aspectRatio: '9:16', resolution: '480p' }, 2],
  ['Generate a video of snow', { format: 'video', resolution: '720p', duration: '4', audio: 'sound' }, 60],
  ['Create a silent 1080p 9:16 video of rain', { aspectRatio: '9:16', duration: '8', audio: 'silent' }, 80],
  ['Compose a music track for studying', { format: 'music', duration: '30' }, 6],
] as const)('quotes the validated adaptive request for %s', (prompt, fields, cost) => {
  const proposal = ready(prompt);
  expect(proposal.task).toMatchObject(fields);
  expect(proposal.cost).toBe(cost);
  expect(proposal).not.toHaveProperty('confirmed');
  expect(adaptiveRequest.parse(confirmProposal(proposal, id, id)).quote.credits).toBe(cost);
  expect(ready(prompt, { ...pricing, included: true }).cost).toBe(0);
});

test('legacy defaults, model, mode, explicit counts and quoted copy', () => {
  expect(ready('/music piano', null).task).toMatchObject({ duration: '8' });
  expect(ready('Create a poster "4 images" of a waterfall', null)).toMatchObject({
    cost: 10, task: { amount: '1', model: 'flux-schnell', resolution: '3:4' },
  });
  expect(ready('Make four images of apples using SDXL', null)).toMatchObject({
    cost: 40, task: { amount: '4', model: 'sdxl' },
  });
  expect(ready('Build a music app in full mode').task).toMatchObject({ format: 'code', mode: 'full' });
  expect(ready('/code stopwatch').task).toMatchObject({ format: 'code', mode: 'fast' });
  expect(ready('/video a bird', null).task).not.toHaveProperty('audio');
});

test.each(['How do I generate an image?', 'Write a prompt to generate an image', 'Do not create a poster',
  'Review this code', 'Write a great prompt that generates an image', 'Explain what a video meme is', 'Write a script for a video'])('stays in chat for %s', prompt => {
  expect(proposeGeneration(prompt, pricing)).toBeNull();
  expect(needsFormatSuggestion(prompt)).toBe(false);
});

test.each(['Generate 5 images of a boat', 'Make vertical 16:9 images', 'Create a square horizontal video', 'Make two unusual abstract images', 'Make an image and a video', 'Generate a square GIF',
  'Compose a 15 second track', 'Make a 6s 1080p video', 'Create an image in 21:9', '/image',
  'Make a GIF from our conversation', 'Generate two videos', 'Make a 15s meme', 'Generate a video in 4k',
  'Make a video in 16:9 or 9:16'])('requires review for %s', prompt => {
  expect(proposeGeneration(prompt, pricing)?.kind).toBe('review');
});

test('no legacy fallback when pricing is unavailable or when a setting is unsupported', () => {
  expect(proposeGeneration('Generate a poster', 'unavailable')?.kind).toBe('review');
  expect(proposeGeneration('Generate a silent video', null)?.kind).toBe('review');
  expect(proposeGeneration('Create a watercolor of the bay', pricing, 'image')?.kind).toBe('ready');
});

afterEach(() => { jest.restoreAllMocks(); jest.useRealTimers(); });

test('adaptive receipt polls status without resubmission and restores a local image card', async () => {
  jest.useFakeTimers();
  const send = jest.spyOn(globalThis, 'fetch')
    .mockResolvedValueOnce(Response.json({ requestId: id }, { status: 202 }))
    .mockResolvedValueOnce(Response.json({ saved: true, summary: 'Ready', media: {
      type: 'image', urls: ['/api/image-proxy?url=fixture'],
    } }));
  const request = confirmProposal(ready('Create a poster for Sky'), id, id);
  const pending = deliverGeneration(request, new AbortController().signal);
  await jest.advanceTimersByTimeAsync(2100);
  expect(await pending).toMatchObject({ kind: 'media', media: { status: 'succeeded', type: 'image' } });
  expect(send.mock.calls.map(([, opts]) => new Headers(opts?.headers).get('X-Weaver-Operation')))
    .toEqual(['generate', 'status']);
});

test('music receipt restores a scoped polling path and warns if history failed', async () => {
  jest.spyOn(globalThis, 'fetch').mockResolvedValueOnce(Response.json({
    summary: 'Composing', saved: false, media: { type: 'music', predictionId: 'song', pollUrl: 'https://invalid.test' },
  }));
  const result = await deliverGeneration(confirmProposal(ready('Compose a song'), id, id), new AbortController().signal);
  expect(result).toMatchObject({ kind: 'media', summary: expect.stringContaining('History'),
    media: { pollUrl: '/api/music/predictions/song' } });
});

test('a failed submission or malformed receipt never restarts generation', async () => {
  const send = jest.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response(null, { status: 402 }))
    .mockResolvedValueOnce(Response.json({ media: { type: 'image', urls: ['https://invalid.test'] } }));
  const data = confirmProposal(ready('Create a poster for Sky'), id, id);
  const signal = new AbortController().signal;
  expect(await deliverGeneration(data, signal)).toMatchObject({ kind: 'error', status: 402 });
  await expect(deliverGeneration(data, signal)).rejects.toThrow('Invalid generation receipt');
  expect(send).toHaveBeenCalledTimes(2);
});
