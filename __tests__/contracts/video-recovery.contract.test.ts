import { GET, POST } from '@/app/api/video/predictions/[id]/route';
import { recoverVideoOnce, recoveryState, watchUndispatchedVideo } from '@/lib/media/videoRecovery';
import { restoreMedia } from '@/lib/ucol/routing/generation';

jest.mock('@clerk/nextjs/server', () => ({ auth: jest.fn() }));
jest.mock('@/lib/media/videoReadAuth', () => ({ limitVideoRead: jest.fn() }));
jest.mock('@/lib/media/videoArtifact', () => ({ advanceVideoJob: jest.fn() }));
jest.mock('@/lib/supabaseClient', () => ({ supabaseAdmin: null }));
jest.mock('@/lib/media/videoStore', () => ({
  ...jest.requireActual('@/lib/media/videoStore'), getOwnedVideoJob: jest.fn(), videoDb: jest.fn(),
}));
const { auth } = jest.requireMock('@clerk/nextjs/server');
const { limitVideoRead } = jest.requireMock('@/lib/media/videoReadAuth');
const { getOwnedVideoJob, videoDb } = jest.requireMock('@/lib/media/videoStore');
const { advanceVideoJob } = jest.requireMock('@/lib/media/videoArtifact');
const ctx = { params: Promise.resolve({ id: 'pred' }) };
const request = (origin = 'https://app.test') => new Request('https://app.test/api/video/predictions/pred', {
  method: 'POST', headers: { Origin: origin, 'X-Video-Recovery': '1' },
});
const pending = {
  user_id: 'owner', id: 'job', status: 'starting' as const, prediction_id: 'pred',
  object_path: null, byte_size: null, error_message: null,
  created_at: new Date(Date.now() - 60_000).toISOString(), updated_at: new Date(Date.now() - 30_000).toISOString(),
};
const query = {
  update: jest.fn().mockReturnThis(), eq: jest.fn().mockReturnThis(), is: jest.fn().mockReturnThis(),
  or: jest.fn().mockReturnThis(), select: jest.fn().mockReturnThis(), maybeSingle: jest.fn(),
};
beforeEach(() => {
  jest.clearAllMocks();
  auth.mockResolvedValue({ userId: 'owner' });
  limitVideoRead.mockResolvedValue(null);
  getOwnedVideoJob.mockResolvedValue(pending);
  query.maybeSingle.mockResolvedValue({ data: pending });
  videoDb.mockReturnValue({ from: () => query });
});
afterEach(() => { jest.useRealTimers(); });

test('GET reports the recovery option without advancing a job', async () => {
  const result = await GET(new Request('https://app.test'), ctx);
  expect(await result.json()).toEqual({ id: 'pred', status: 'starting', recovery: 'available' });
  expect(videoDb).not.toHaveBeenCalled();
  expect(advanceVideoJob).not.toHaveBeenCalled();
});

test('same-origin owner POST advances the stored prediction and returns only committed URLs', async () => {
  getOwnedVideoJob.mockResolvedValueOnce(pending).mockResolvedValueOnce({
    ...pending, status: 'succeeded', object_path: 'job/video.mp4', byte_size: 99,
  });
  const result = await POST(request(), ctx);
  expect(await result.json()).toEqual({ id: 'pred', status: 'succeeded',
    output: '/api/video/artifacts/job/preview', downloadUrl: '/api/video/artifacts/job/download' });
  expect(getOwnedVideoJob).toHaveBeenCalledTimes(2);
  expect(getOwnedVideoJob).toHaveBeenCalledWith('owner', 'pred');
  expect(query.eq).toHaveBeenCalledWith('user_id', 'owner');
  expect(query.eq).toHaveBeenCalledWith('updated_at', pending.updated_at);
  expect(query.is).toHaveBeenCalledWith('trigger_run_id', null);
  expect(advanceVideoJob).toHaveBeenCalledWith(pending);
});

test('reject foreign origins, unauthenticated, throttled and unowned checks before any write', async () => {
  expect((await POST(request('https://elsewhere.test'), ctx)).status).toBe(403);
  auth.mockResolvedValueOnce({ userId: null });
  expect((await POST(request(), ctx)).status).toBe(401);
  limitVideoRead.mockResolvedValueOnce(new Response(null, { status: 429 }));
  expect((await POST(request(), ctx)).status).toBe(429);
  getOwnedVideoJob.mockResolvedValueOnce(null);
  expect((await POST(request(), ctx)).status).toBe(404);
  expect(videoDb).not.toHaveBeenCalled();
  expect(advanceVideoJob).not.toHaveBeenCalled();
});

test('a concurrent tab losing the conditional write does no provider work', async () => {
  query.maybeSingle.mockResolvedValueOnce({ data: null });
  await recoverVideoOnce(pending);
  expect(advanceVideoJob).not.toHaveBeenCalled();
});

test('acknowledged, leased, recently checked, expired and terminal jobs are skipped', async () => {
  const future = new Date(Date.now() + 60_000).toISOString();
  const expired = { ...pending, created_at: new Date(Date.now() - 45 * 60_000).toISOString() };
  expect(recoveryState(expired)).toBe('expired');
  for (const patch of [expired, { trigger_run_id: 'run' }, { status: 'failed' as const },
    { updated_at: new Date().toISOString() }, { lease_expires_at: future },
    { dispatch_lease_expires_at: future }, { prediction_id: null }]) {
    await recoverVideoOnce({ ...pending, ...patch });
  }
  expect(videoDb).not.toHaveBeenCalled();
});

test('background checks stop after acknowledgement or twelve attempts', async () => {
  jest.useFakeTimers();
  getOwnedVideoJob.mockResolvedValueOnce({ ...pending, trigger_run_id: 'run' });
  const first = watchUndispatchedVideo('owner', 'job');
  await jest.runAllTimersAsync();
  await first;
  expect(advanceVideoJob).not.toHaveBeenCalled();
  const second = watchUndispatchedVideo('owner', 'job');
  await jest.runAllTimersAsync();
  await second;
  expect(advanceVideoJob).toHaveBeenCalledTimes(12);
  expect(getOwnedVideoJob).toHaveBeenCalledWith('owner', 'job', 'id');
});

test('only a GIF video retains GIF intent and polling always uses the local route', () => {
  const data = { predictionId: 'pred', format: 'gif', pollUrl: 'https://other.test' };
  expect(restoreMedia({ ...data, type: 'video' })).toEqual({
    type: 'video', format: 'gif', predictionId: 'pred', status: 'pending', pollUrl: '/api/video/predictions/pred',
  });
  expect(restoreMedia({ ...data, type: 'music' })?.format).toBeUndefined();
  expect(restoreMedia({ ...data, type: 'video', format: 'meme' })?.format).toBeUndefined();
});
