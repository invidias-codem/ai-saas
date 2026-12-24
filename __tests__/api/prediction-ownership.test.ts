import { GET as raw } from '@/app/api/replicate/[id]/route';
import { GET as image } from '@/app/api/image/predictions/[id]/route';
import { GET as music } from '@/app/api/music/predictions/[id]/route';
import { createMusicPrediction } from '@/lib/media/music';
import { MUSICGEN_VERSION } from '@/lib/media/weaverMusic';
import { spendCreditsAtomic, refundCredits } from '@/lib/credits';

const mockGet = jest.fn();
const mockCreate = jest.fn();
const mockRead = jest.fn();
const mockWrite = jest.fn();
const mockAuth = jest.fn();
jest.mock('@clerk/nextjs/server', () => ({ auth: () => mockAuth() }));
jest.mock('replicate', () => jest.fn(() => ({ predictions: {
  get: (...args: unknown[]) => mockGet(...args), create: (...args: unknown[]) => mockCreate(...args),
} })));
jest.mock('@upstash/redis', () => ({ Redis: { fromEnv: () => ({ get: mockRead, set: mockWrite }) } }));
jest.mock('@/lib/credits', () => ({ spendCreditsAtomic: jest.fn(), refundCredits: jest.fn(), CREDIT_COSTS: { MUSIC_GENERATION: 5 } }));
jest.mock('@/lib/env', () => ({ env: { REPLICATE_API_TOKEN_MUSIC: 'fixture' } }));
jest.mock('@/lib/analytics/track', () => ({ trackAIGeneration: jest.fn(), trackCreditsDeducted: jest.fn() }));
jest.mock('@/lib/security/apiAuth', () => ({ getClientIP: () => '127.0.0.1' }));
jest.mock('@/lib/security/rateLimit', () => ({ limitApiEndpoint: async () => ({ success: true }) }));

const poll = (id: string) => music(new Request('https://example.test'), { params: Promise.resolve({ id }) });
const submit = () => createMusicPrediction({ prompt: 'fixture' }, 'owner', 'key');

beforeEach(() => {
  jest.clearAllMocks();
  mockAuth.mockReturnValue({ userId: 'owner' });
  mockCreate.mockResolvedValue({ id: 'provider-id', status: 'starting', input: 'private' });
  mockWrite.mockResolvedValue('OK');
  (spendCreditsAtomic as jest.Mock).mockResolvedValue({ success: true });
});

it('does not resolve raw IDs for any identity', async () => {
  expect((await image()).status).toBe(404);
  expect((await raw()).status).toBe(404);
  expect((await poll('provider-id')).status).toBe(404);
  mockAuth.mockReturnValue({});
  expect((await poll('provider-id')).status).toBe(401);
  expect(mockGet).not.toHaveBeenCalled();
  expect(mockRead).not.toHaveBeenCalled();
});

it('binds the agent and route result to one owner and a verified version', async () => {
  const result = await submit();
  const id = result.predictionId;
  expect(id).toMatch(/^wvr_/);
  expect(JSON.stringify(result)).not.toContain('provider-id');
  expect(result.prediction).toEqual({ id, status: 'starting' });
  const [key, row] = mockWrite.mock.calls[0];
  expect(key).toBe('weaver:audio:owner:' + id);
  mockRead.mockImplementation((lookup: string) => lookup === key ? row : null);
  mockAuth.mockReturnValue({ userId: 'foreign' });
  expect((await poll(id)).status).toBe(404);
  expect(mockGet).not.toHaveBeenCalled();
  mockAuth.mockReturnValue({ userId: 'owner' });
  const output = 'https://replicate.delivery/sample.wav';
  mockGet.mockResolvedValueOnce({ version: 'other' })
    .mockResolvedValueOnce({ version: MUSICGEN_VERSION, status: 'succeeded', output: 'https://example.test' })
    .mockResolvedValueOnce({ version: MUSICGEN_VERSION, status: 'succeeded', output, input: 'private' });
  expect((await poll(id)).status).toBe(404);
  expect((await poll(id)).status).toBe(404);
  expect(await (await poll(id)).json()).toEqual({ status: 'succeeded', output });
});

it('never resubmits a duplicate debit or compensates a bypass', async () => {
  (spendCreditsAtomic as jest.Mock).mockResolvedValueOnce({ success: true, duplicate: true })
    .mockResolvedValueOnce({ success: true, bypassed: true });
  await expect(submit()).rejects.toThrow();
  expect(mockCreate).not.toHaveBeenCalled();
  mockWrite.mockResolvedValue(null);
  await expect(submit()).rejects.toThrow();
  expect(refundCredits).not.toHaveBeenCalled();
  await expect(submit()).rejects.toThrow();
  expect(refundCredits).toHaveBeenCalledTimes(1);
});

it('preserves the insufficient-credit signal without starting a job', async () => {
  (spendCreditsAtomic as jest.Mock).mockResolvedValueOnce({ success: false, error: 'Insufficient funds', remaining: 0 });
  await expect(submit()).rejects.toMatchObject({ remaining: 0 });
  expect(mockCreate).not.toHaveBeenCalled();
});
