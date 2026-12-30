import { suggestFormat } from '@/lib/ucol/routing/generation';
import { env } from '@/lib/env';
import { adaptiveTask, adaptiveRequest, planGeneration, type AdaptiveRequest, type AdaptiveTask } from '@/lib/ucol/routing/adaptiveGeneration';
import { executeAdaptive, executeQueuedImage } from '@/lib/ucol/routing/executeAdaptive';
import { readMusic } from '@/lib/media/weaverMusic';
import { generationPricing } from '@/lib/ucol/routing/generationPolicy';
import { saveGeneration } from '@/lib/media/saveGeneration';
import { spendCreditsAtomic, hasUnlimitedUsageAccess, refundCredits } from '@/lib/credits';

const mockQueue = jest.fn();
jest.mock('@/lib/trigger/weaverJobs', () => ({ enqueueWeaverJob: (...args: unknown[]) => mockQueue(...args) }));
const mockRun = jest.fn();
const mockCreate = jest.fn();
const mockGet = jest.fn();
const mockSet = jest.fn();
const mockLookup = jest.fn();
jest.mock('replicate', () => jest.fn().mockImplementation(() => ({
  run: mockRun, predictions: { create: mockCreate, get: mockGet },
})));
jest.mock('@upstash/redis', () => ({ Redis: { fromEnv: () => ({ set: mockSet, get: mockLookup }) } }));
jest.mock('@/lib/env', () => ({ env: { REPLICATE_API_TOKEN: 'fixture', TRIGGER_SECRET_KEY: 'fixture' } }));
jest.mock('@/lib/security/apiAuth', () => ({ getClientIP: () => '127.0.0.1' }));
jest.mock('@/lib/security/rateLimit', () => ({ limitApiEndpoint: jest.fn(async () => ({ success: true })) }));
jest.mock('@/lib/analytics/track', () => ({ trackAIGeneration: jest.fn(), trackCreditsDeducted: jest.fn() }));
jest.mock('@/lib/credits', () => ({
  hasUnlimitedUsageAccess: jest.fn(), spendCreditsAtomic: jest.fn(), refundCredits: jest.fn(),
}));
jest.mock('@/lib/media/saveGeneration', () => ({ saveGeneration: jest.fn() }));
jest.mock('@/lib/media/videoStore', () => ({
  reserveVideoJob: jest.fn(async () => ({ created: true, job: { id: 'one' } })),
  attachVideoPrediction: jest.fn(async () => ({ id: 'one' })), failVideoJob: jest.fn(),
  toVideoPrediction: () => ({ id: 'prediction' }),
}));
jest.mock('@/lib/media/videoDispatch', () => ({ dispatchVideoCompletion: jest.fn() }));

const pricing = { creditsPerDollar: 100, included: false };
const image = { format: 'image', prompt: 'blue sky', design: 'auto', amount: '1', resolution: '1:1' } as const;
const gif = { format: 'gif', prompt: 'a surprised cat', resolution: '480p', aspectRatio: '9:16' } as const;
const video = { format: 'video', prompt: 'rain', duration: '4', audio: 'sound', resolution: '720p', aspectRatio: '16:9' } as const;
const music = { format: 'music', prompt: 'light piano', duration: '30' } as const;
const id = '5c8377b6-114c-43a7-a755-47bd6e4cfdca';
const make = (task: AdaptiveTask, included = false): AdaptiveRequest => ({
  requestId: id, conversationId: id, confirmed: true, task,
  quote: planGeneration(task, { ...pricing, included }).quote,
});
const execute = async (data: AdaptiveRequest) => {
  const response = await executeAdaptive(new Request('https://localhost'), 'owner', data, 'workspace');
  if (response.status !== 202) return response;
  expect(mockQueue).toHaveBeenLastCalledWith({ userId: 'owner', requestId: data.requestId,
    workspaceId: 'workspace', conversationId: data.conversationId, kind: 'weaver-image', data });
  return executeQueuedImage('owner', data);
};
const original = process.env;
beforeEach(() => {
  process.env = { ...original, WEAVER_ADAPTIVE_GENERATION: 'true', WEAVER_GENERATION_CREDITS_PER_USD: '100',
    UPSTASH_REDIS_REST_URL: 'fixture', UPSTASH_REDIS_REST_TOKEN: 'fixture' };
  jest.clearAllMocks();
  mockQueue.mockResolvedValue(id);
  mockSet.mockResolvedValue('OK');
  mockRun.mockResolvedValue(['https://replicate.delivery/art.jpg']);
  mockCreate.mockResolvedValue({ id: 'prediction', status: 'starting' });
  (hasUnlimitedUsageAccess as jest.Mock).mockResolvedValue(false);
  (spendCreditsAtomic as jest.Mock).mockResolvedValue({ success: true, duplicate: false });
  (refundCredits as jest.Mock).mockResolvedValue(true);
  (saveGeneration as jest.Mock).mockImplementation(async () => new Response('saved'));
});
afterEach(() => { process.env = original; });

test('flag defaults off and invalid rates do not enable generation', async () => {
  delete process.env.WEAVER_ADAPTIVE_GENERATION;
  expect(await generationPricing('owner')).toBeNull();
  process.env.WEAVER_ADAPTIVE_GENERATION = 'true';
  for (const rate of ['', '0', '1.5', 'NaN', '-1', '1000000']) {
    process.env.WEAVER_GENERATION_CREDITS_PER_USD = rate;
    expect((await execute(make(image))).status).toBe(503);
  }
  expect(mockSet).not.toHaveBeenCalled();
});

test('unsupported settings and provider overrides fail closed', () => {
  for (const task of [{ ...gif, duration: '8' }, { ...gif, resolution: '1080p' }, { ...video, aspectRatio: '1:1' },
    { ...video, resolution: '1080p' }, { ...image, model: 'custom' }, { ...image, amount: '5' },
    { ...music, duration: '15' }, { ...music, prompt: '  ' }]) expect(adaptiveTask.safeParse(task).success).toBe(false);
  for (const patch of [{ confirmed: false }, { requestId: '' }, { userId: 'other' }, { price: 0 }]) {
    expect(adaptiveRequest.safeParse({ ...make(image), ...patch }).success).toBe(false);
  }
});

test('recompute model, estimate and charge before reserving', async () => {
  const data = make(video);
  for (const quote of [{ ...data.quote, credits: 0 }, { ...data.quote, micros: 1 }, make(gif).quote]) {
    expect((await execute({ ...data, quote })).status).toBe(409);
  }
  expect(spendCreditsAtomic).not.toHaveBeenCalled();
  expect(mockSet).not.toHaveBeenCalled();
});

test('image routing uses explicit focus before inferred typography, with no model fallback', async () => {
  const poster = { ...image, prompt: 'Holiday dinner poster', amount: '3' } as const;
  expect(make(poster).quote).toMatchObject({ route: 'poster', credits: 9 });
  expect(make({ ...poster, design: 'illustration' }).quote).toMatchObject({ route: 'flux', credits: 1 });
  await execute(make(poster));
  expect(mockRun).toHaveBeenCalledTimes(3);
  expect(mockRun).toHaveBeenCalledWith('ideogram-ai/ideogram-v3-turbo',
    { input: { aspect_ratio: '1:1', prompt: poster.prompt } });
  await execute(make(image));
  expect(mockRun).toHaveBeenCalledWith('black-forest-labs/flux-schnell',
    { input: { aspect_ratio: '1:1', prompt: image.prompt, output_format: 'jpg', num_outputs: 1 } });
});

test.each(['gif', 'meme'] as const)('%s uses Wan and preserves original intent', async format => {
  const data = make({ ...gif, format });
  expect(data.quote).toMatchObject({ credits: 2, micros: 12500 });
  expect((await execute(data)).ok).toBe(true);
  expect(mockCreate).toHaveBeenCalledWith({ model: 'wan-video/wan-2.2-5b-fast',
    input: { prompt: gif.prompt, resolution: '480p', aspect_ratio: '9:16', num_frames: 81, frames_per_second: 16, go_fast: true } });
  expect(spendCreditsAtomic).toHaveBeenCalledWith('owner', 2, expect.any(String), 'Video generation');
  expect((saveGeneration as jest.Mock).mock.calls[0][4].format).toBe(format);
});

test('Veo prices audio and duration explicitly', async () => {
  expect(make(video).quote.credits).toBe(60);
  const data = make({ ...video, resolution: '1080p', audio: 'silent', duration: '8' });
  expect(data.quote.credits).toBe(80);
  await execute(data);
  expect(mockCreate).toHaveBeenCalledWith({ model: 'google/veo-3.1-fast',
    input: { prompt: video.prompt, resolution: '1080p', aspect_ratio: '16:9', generate_audio: false, duration: 8 } });
});

test('Lyria uses prompt only and the polling handle is linked to the owner', async () => {
  await execute(make(music));
  expect(mockCreate).toHaveBeenCalledWith({ model: 'google/lyria-2', input: { prompt: music.prompt } });
  const handle = (saveGeneration as jest.Mock).mock.calls[0][2].predictionId;
  expect(handle).toMatch(/^wvr_/);
  mockLookup.mockImplementation(async (key: string) => key === 'weaver:audio:owner:' + handle ? { prediction: 'prediction' } : null);
  expect((await readMusic('other', handle)).status).toBe(404);
  expect(mockGet).not.toHaveBeenCalled();
  mockGet.mockResolvedValueOnce({ model: 'google/lyria-2', status: 'succeeded', output: 'https://replicate.delivery/clip.wav', input: 'private' });
  expect(await (await readMusic('owner', handle)).json()).toEqual({ status: 'succeeded', output: 'https://replicate.delivery/clip.wav' });
});

test('a replay cannot spend, even on included plans', async () => {
  (hasUnlimitedUsageAccess as jest.Mock).mockResolvedValue(true);
  mockSet.mockResolvedValueOnce('OK').mockResolvedValueOnce(null);
  mockRun.mockRejectedValueOnce(new Error('provider'));
  const data = make(image, true);
  expect((await execute(data)).status).toBe(502);
  expect((await execute(data)).status).toBe(409);
  expect(mockSet.mock.calls[0][0]).toEqual(mockSet.mock.calls[1][0]);
  expect(mockRun).toHaveBeenCalledTimes(1);
  expect(spendCreditsAtomic).not.toHaveBeenCalled();
  expect(refundCredits).not.toHaveBeenCalled();
});

test('partial images refund only missing outputs and reject foreign URLs', async () => {
  mockRun.mockResolvedValueOnce('https://example.org/file');
  await execute(make({ ...image, design: 'typography', amount: '2' }));
  expect(refundCredits).toHaveBeenCalledWith('owner', 3, expect.any(String), expect.anything());
  expect((saveGeneration as jest.Mock).mock.calls[0][2].urls).toHaveLength(1);
});

test('no provider call on duplicate spend, insufficient credits or missing credentials', async () => {
  (spendCreditsAtomic as jest.Mock).mockResolvedValueOnce({ duplicate: true }).mockResolvedValueOnce({ success: false });
  expect((await execute(make(image))).status).toBe(409);
  expect((await execute(make(music))).status).toBe(402);
  delete process.env.UPSTASH_REDIS_REST_TOKEN;
  expect((await execute(make(video))).status).toBe(503);
  expect(mockRun).not.toHaveBeenCalled();
  expect(mockCreate).not.toHaveBeenCalled();
});

test('a requested reaction takes precedence over an earlier media noun', () => {
  expect(suggestFormat('Turn this video into a reaction GIF')).toBe('gif');
  expect(suggestFormat('Turn this GIF into a video')).toBe('video');
  expect(suggestFormat('Convert this photo into a GIF', true)).toBe('gif');
  expect(suggestFormat('Animate this photo', true)).toBe('gif');
  expect(suggestFormat('Animate this photo as a video', true)).toBe('video');
  expect(suggestFormat('Describe this photo', true)).toBeNull();
  expect(suggestFormat('Make a video meme about deadlines')).toBe('meme');
  expect(suggestFormat('What makes a video meme funny?')).toBeNull();
  expect(suggestFormat('/video make a video meme')).toBe('video');
});

test('partial refunds round the delivered batch only once', async () => {
  process.env.WEAVER_GENERATION_CREDITS_PER_USD = '110';
  const data = make({ ...image, amount: '4' });
  data.quote = planGeneration(data.task, { creditsPerDollar: 110, included: false }).quote;
  expect(data.quote.credits).toBe(2);
  mockRun.mockRejectedValueOnce(new Error('failed'));
  expect((await execute(data)).status).toBe(200);
  expect(refundCredits).toHaveBeenCalledWith('owner', 1, expect.any(String), expect.anything());
  expect((saveGeneration as jest.Mock).mock.calls[0][4].credits).toBe(1);
});

test('missing Replicate credentials stop every provider before reservation', async () => {
  const token = jest.replaceProperty(env, 'REPLICATE_API_TOKEN', '');
  try {
    for (const task of [image, video, music]) expect((await execute(make(task))).status).toBe(503);
    expect(mockSet).not.toHaveBeenCalled();
    expect(spendCreditsAtomic).not.toHaveBeenCalled();
  } finally { token.restore(); }
});

test('malformed ledger responses stop paid dispatch', async () => {
  (spendCreditsAtomic as jest.Mock).mockResolvedValue(null);
  for (const task of [image, gif, music]) expect((await execute(make(task))).status).toBe(503);
  expect(mockRun).not.toHaveBeenCalled();
  expect(mockCreate).not.toHaveBeenCalled();
});

test('never refund a bypassed debit after a provider failure', async () => {
  (spendCreditsAtomic as jest.Mock).mockResolvedValue({ success: true, bypassed: true });
  mockRun.mockRejectedValueOnce(new Error('provider'));
  expect((await execute(make(image))).status).toBe(502);
  expect(refundCredits).not.toHaveBeenCalled();
});

it('never falls back to inline generation or a debit after missing queue admission', async () => {
  mockQueue.mockResolvedValueOnce(null);
  expect((await execute(make(image))).status).toBe(503);
  expect(mockRun).not.toHaveBeenCalled();
  expect(spendCreditsAtomic).not.toHaveBeenCalled();
});
