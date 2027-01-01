import { advance, readProgress, showInvitation, type Progress } from '@/components/weaver-genesis/discovery';
import { generationRequest, restoreMedia, suggestFormat } from '@/lib/ucol/routing/generation';
import { readBuild } from '@/components/weaver-genesis/buildStream';
import { gifWriter } from '@/components/weaver-genesis/gif';

test('three distinct discoveries invite once and never grant access', () => {
  let progress: Progress = { seen: [], dismissed: false };
  progress = advance(advance(advance(progress, 'Explore'), 'Explore'), 'Sense');
  expect(showInvitation(progress, false)).toBe(false);
  progress = advance(progress, 'Studio');
  expect(showInvitation(progress, false)).toBe(true);
  expect(showInvitation(progress, true)).toBe(false);
  expect(showInvitation(advance(advance(progress, 'dismiss'), 'Reframe'), false)).toBe(false);
});

test('discard forged or malformed discovery state', () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const getItem = jest.fn().mockReturnValueOnce('invalid').mockReturnValueOnce(
    '{"seen":["Play","Play","admin"],"premium":true,"dismissed":"true"}');
  Object.defineProperty(globalThis, 'localStorage', { value: { getItem }, configurable: true });
  try {
    expect(readProgress('account')).toEqual({ seen: [], dismissed: false });
    expect(readProgress('account')).toEqual({ seen: ['Play'], dismissed: false });
  } finally {
    if (original) Object.defineProperty(globalThis, 'localStorage', original);
    else Reflect.deleteProperty(globalThis, 'localStorage');
  }
});

test.each([
  ['Create a poster for our Christmas dinner', 'image'],
  ['Can you make a funny meme about our conversation?', 'meme'],
  ['Make a GIF of our last joke', 'gif'],
  ['Generate a short video', 'video'],
  ['Compose a soundtrack', 'music'],
  ['Build an app that streams music', 'code'],
  ['/music gentle piano', 'music'],
  ['/html a gig generator page', 'html'],
  ['Create a webpage for my gig generator', 'html'],
  ['Generate an html file for simulation', 'html'],
  ['How do I make a GIF?', null],
  ['Do not generate an image', null],
  ['Review this code', null],
  ['Save this as a file', null],
  ['Download this page as PDF', null],
])('suggests a reversible choice for %s', (input, format) => expect(suggestFormat(input!)).toBe(format));

const request = {
  conversationId: '5c8377b6-114c-43a7-a755-47bd6e4cfdca',
  confirmed: true,
  task: { format: 'gif', prompt: 'surprised cat', aspectRatio: '9:16', duration: '4', resolution: '720p' },
};

test('require confirmation and reject unsupported settings, routing and account overrides', () => {
  const valid = (change: object) => generationRequest.safeParse({ ...request, ...change }).success;
  expect(valid({})).toBe(true);
  expect(valid({ confirmed: false })).toBe(false);
  expect(valid({ userId: 'other' })).toBe(false);
  for (const change of [{ duration: '30' }, { format: 'unknown' }, { prompt: ' ' }, { endpoint: '/api/code' }]) {
    expect(valid({ task: { ...request.task, ...change } })).toBe(false);
  }
});

test('restore only known local media references', () => {
  expect(restoreMedia({ type: 'image', urls: ['https://example.org'] })).toBeUndefined();
  expect(restoreMedia({ type: 'video', predictionId: '../admin' })).toBeUndefined();
  expect(restoreMedia({ type: 'video', predictionId: 'job', pollUrl: '/arbitrary' })?.pollUrl)
    .toBe('/api/video/predictions/job');
});

test('consume split builder frames and reject incomplete or unsafe archives', async () => {
  const file = 'event: file-generated\ndata: {"path":"src/app.ts","content":"hello"}\n\n';
  const done = 'event: done\ndata: {}\n\n';
  const source = new ReadableStream({ start(controller) {
    for (const part of [file.slice(0, 20), file.slice(20) + done]) controller.enqueue(new TextEncoder().encode(part));
    controller.close();
  } });
  expect((await readBuild(new Response(source))).get('src/app.ts')).toBe('hello');
  await expect(readBuild(new Response(file))).rejects.toThrow('Incomplete');
  await expect(readBuild(new Response(file.replace('src/', '../') + done))).rejects.toThrow('Invalid file');
});

test('export a looping GIF with a valid header and trailer', async () => {
  const writer = gifWriter(1, 1);
  writer.add(new Uint8ClampedArray([255, 0, 0, 255]));
  writer.add(new Uint8ClampedArray([0, 0, 255, 255]));
  const bytes = Buffer.from(await writer.finish().arrayBuffer());
  expect(bytes.subarray(0, 6).toString()).toBe('GIF89a');
  expect(bytes.includes('NETSCAPE2.0')).toBe(true);
  expect(bytes.at(-1)).toBe(59);
});
