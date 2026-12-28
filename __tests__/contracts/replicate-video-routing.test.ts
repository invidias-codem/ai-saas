import sharp from 'sharp';
import { GIF_IMAGE_PREFIX, adaptiveTask, GIF_IMAGE_BYTES } from '@/lib/ucol/routing/adaptiveGeneration';
import { spendCreditsAtomic } from '@/lib/credits';
import { POST } from '@/app/api/video/route';
import { createVideoPrediction } from '@/lib/media/video';
import { advanceVideoJob } from '@/lib/media/videoArtifact';
import { reserveVideoJob, type VideoJob } from '@/lib/media/videoStore';
import { generationRequest, routeGeneration } from '@/lib/ucol/routing/generation';
import { planGeneration, type VideoPlan } from '@/lib/ucol/routing/adaptiveGeneration';

jest.mock('@clerk/nextjs/server', () => ({ auth: async () => ({ userId: 'owner' }) }));
jest.mock('@/lib/security/apiAuth', () => ({ getClientIP: () => '127.0.0.1' }));
jest.mock('@/lib/security/rateLimit', () => ({ limitApiEndpoint: async () => ({ success: true }) }));
jest.mock('@/lib/security/urlValidator', () => ({ validateExternalUrl: jest.fn() }));
jest.mock('@/lib/env', () => ({ env: { TRIGGER_SECRET_KEY: 'worker' } }));
jest.mock('@/lib/credits', () => ({
  CREDIT_COSTS: { VIDEO_GENERATION: 30 }, spendCreditsAtomic: jest.fn(async () => ({ success: true })),
}));
jest.mock('@/lib/analytics/track', () => ({ trackAIGeneration: jest.fn(), trackCreditsDeducted: jest.fn() }));
jest.mock('@/lib/media/videoDispatch', () => ({ dispatchVideoCompletion: jest.fn() }));
jest.mock('@/lib/media/videoStore', () => ({
  reserveVideoJob: jest.fn(async () => ({ created: true, job: { id: 'job' } })),
  attachVideoPrediction: async () => ({ id: 'job' }), toVideoPrediction: () => ({ id: 'pred' }),
}));

const { env } = jest.requireMock('@/lib/env');
const gif = { format: 'gif', prompt: 'Looping waves', aspectRatio: '9:16', resolution: '480p' } as const;
const video = { ...gif, format: 'video', aspectRatio: '16:9', duration: '4', resolution: '720p', audio: 'sound' } as const;
const pricing = { included: false, creditsPerDollar: 100 };
const job = { status: 'processing', prediction_id: 'pred' } as VideoJob;

// Let the real Replicate SDK construct its request. Intercept only the transport.
let network: jest.SpyInstance;
beforeEach(() => {
  jest.clearAllMocks();
  Object.assign(env, { REPLICATE_API_TOKEN: 'base', REPLICATE_API_TOKEN_GIF: 'wan', REPLICATE_API_TOKEN_VIDEO: 'veo' });
  network = jest.spyOn(global, 'fetch').mockImplementation(async () => Response.json({ id: 'pred', status: 'starting' }));
});
afterEach(() => network.mockRestore());

function verifyRequest(path: string, auth: string, method = 'POST') {
  expect(network).toHaveBeenCalledTimes(1);
  const [url, init] = network.mock.calls[0];
  expect(String(url)).toBe('https://api.replicate.com/v1/' + path);
  expect(init.method).toBe(method);
  expect(new Headers(init.headers).get('authorization')).toBe('Bearer ' + auth);
  return init.body && JSON.parse(init.body).input;
}

const legacy = async (task: unknown) => {
  const parsed = generationRequest.parse({
    conversationId: '5c8377b6-114c-43a7-a755-47bd6e4cfdca', confirmed: true, task,
  });
  const { input } = routeGeneration(parsed.task);
  return POST(new Request('https://example.org/api/video', { method: 'POST', body: JSON.stringify(input) }));
};

test.each(['gif', 'meme'])('legacy %s reaches only Wan with fixed frames', async format => {
  expect((await legacy({ ...gif, format, resolution: '720p', duration: '4' })).status).toBe(200);
  expect(verifyRequest('models/wan-video/wan-2.2-5b-fast/predictions', 'base')).toEqual({
    prompt: gif.prompt, aspect_ratio: '9:16', resolution: '720p', num_frames: 81, frames_per_second: 16, go_fast: true,
  });
  expect(reserveVideoJob).toHaveBeenCalledWith('owner', expect.any(String), expect.any(String), 'shared');
});

test('legacy video retains its Veo endpoint and duration', async () => {
  expect((await legacy({ ...gif, format: 'video', duration: '4', resolution: '720p' })).status).toBe(200);
  expect(verifyRequest('models/google/veo-3-fast/predictions', 'veo').duration).toBe(4);
});

test('adaptive video uses Veo 3.1 even with a GIF token available', async () => {
  await createVideoPrediction({ prompt: video.prompt }, 'owner', 'key', planGeneration(video, pricing) as VideoPlan);
  expect(verifyRequest('models/google/veo-3.1-fast/predictions', 'veo').generate_audio).toBe(true);
});

test('adaptive GIF uses the shared token even with a legacy GIF secret present', async () => {
  await createVideoPrediction(gif, 'owner', 'key', planGeneration(gif, pricing) as VideoPlan);
  verifyRequest('models/wan-video/wan-2.2-5b-fast/predictions', 'base');
  expect(reserveVideoJob).toHaveBeenCalledWith('owner', 'key', expect.any(String), 'shared');
});

test.each([['gif', 'wan'], ['shared', 'base'], [null, 'veo']] as const)(
  'worker follows persisted selector %s even after configuration changes', async (selector, auth) => {
    await advanceVideoJob({ ...job, reaction_credential: selector });
    verifyRequest('predictions/pred', auth, 'GET');
  });

test('missing GIF override on worker cannot switch accounts', async () => {
  delete env.REPLICATE_API_TOKEN_GIF;
  await expect(advanceVideoJob({ ...job, reaction_credential: 'gif' })).rejects.toThrow('not configured');
  expect(network).not.toHaveBeenCalled();
});

test('a video credential alone cannot submit a GIF', async () => {
  delete env.REPLICATE_API_TOKEN_GIF;
  delete env.REPLICATE_API_TOKEN;
  await expect(createVideoPrediction(gif, 'owner', 'key')).rejects.toThrow('not configured');
  expect(reserveVideoJob).not.toHaveBeenCalled();
  expect(network).not.toHaveBeenCalled();
});

test('invalid GIF input cannot fall through to Veo', async () => {
  for (const patch of [{ resolution: '1080p' }, { model: 'google/veo-3-fast' }, { format: 'unknown' }]) {
    const result = await POST(new Request('https://example.org/api/video', {
      method: 'POST', body: JSON.stringify({ ...gif, resolution: '720p', ...patch }),
    }));
    expect(result.status).toBe(400);
  }
  expect(reserveVideoJob).not.toHaveBeenCalled();
  expect(network).not.toHaveBeenCalled();
});

test('inconsistent provider plan fails before reservation', async () => {
  const plan = planGeneration(gif, pricing) as VideoPlan;
  await expect(createVideoPrediction(gif, 'owner', 'key', planGeneration(video, pricing) as VideoPlan))
    .rejects.toThrow('mismatch');
  await expect(createVideoPrediction({ prompt: video.prompt }, 'owner', 'key', plan)).rejects.toThrow('mismatch');
  await expect(createVideoPrediction(gif, 'owner', 'key',
    { ...plan, model: 'google/veo-3.1-fast' })).rejects.toThrow('mismatch');
  expect(reserveVideoJob).not.toHaveBeenCalled();
  expect(network).not.toHaveBeenCalled();
});

async function makePhoto(background: string) {
  const bytes = await sharp({ create: { width: 120, height: 90, channels: 3, background } })
    .withMetadata().jpeg().toBuffer();
  return GIF_IMAGE_PREFIX + bytes.toString('base64');
}

test.each(['adaptive', 'legacy'])('%s photo reaches Wan as a clean JPEG with shared authentication', async path => {
  const task = { ...gif, image: await makePhoto('orange') };
  const plan = planGeneration(task, pricing) as VideoPlan;
  expect(plan.quote).toEqual(planGeneration(gif, pricing).quote);
  if (path === 'legacy') expect((await legacy(task)).status).toBe(200);
  else await createVideoPrediction(task, 'owner', 'key', plan);
  const input = verifyRequest('models/wan-video/wan-2.2-5b-fast/predictions', 'base');
  expect(input.image.startsWith(GIF_IMAGE_PREFIX)).toBe(true);
  const metadata = await sharp(Buffer.from(input.image.slice(GIF_IMAGE_PREFIX.length), 'base64')).metadata();
  expect(metadata).toMatchObject({ format: 'jpeg', width: 120, height: 90 });
  expect(metadata.exif).toBeUndefined();
  expect(input).toMatchObject({ num_frames: 81, frames_per_second: 16, go_fast: true });
  expect(reserveVideoJob).toHaveBeenCalledWith('owner', expect.any(String), expect.stringMatching(/^[0-9a-f]{64}$/), 'shared');
});

test('image content is bound to the request hash', async () => {
  for (const color of ['orange', 'blue']) {
    await createVideoPrediction({ ...gif, image: await makePhoto(color) }, 'owner', 'key');
  }
  const calls = jest.mocked(reserveVideoJob).mock.calls;
  expect(calls[0][2]).not.toEqual(calls[1][2]);
});

test('untrusted or corrupted photo inputs never start a job, spend credits or reach Replicate', async () => {
  const images = ['https://example.org/private.jpg', 'data:image/svg+xml;base64,AAAA',
    GIF_IMAGE_PREFIX + '/9j/2Q==', GIF_IMAGE_PREFIX + '/9j/' + 'A'.repeat(GIF_IMAGE_BYTES * 4 / 3)];
  for (const image of images) {
    const response = await POST(new Request('https://example.org/api/video', {
      method: 'POST', body: JSON.stringify({ ...gif, image }),
    }));
    expect(response.status).toBe(400);
  }
  expect(reserveVideoJob).not.toHaveBeenCalled();
  expect(spendCreditsAtomic).not.toHaveBeenCalled();
  expect(network).not.toHaveBeenCalled();
});

test('photo is limited to GIF requests', async () => {
  const image = await makePhoto('blue');
  expect(adaptiveTask.safeParse({ ...gif, image }).success).toBe(true);
  expect(adaptiveTask.safeParse({ ...gif, image, format: 'meme' }).success).toBe(false);
  expect(adaptiveTask.safeParse({ ...video, image }).success).toBe(false);
});
