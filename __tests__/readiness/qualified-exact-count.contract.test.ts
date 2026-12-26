import { qualifiedExactCount } from '@/lib/qualifiedExactCount';
import { BlueskySafetyPolicy } from '@/lib/agents/bluesky/BlueskySafetyPolicy';
import { countRawEvidence } from '@/lib/acquisition/store/acquisitionStore';
import { indexChannel } from '@/lib/slack/channelIndexer';

const mockResult = jest.fn();
const mockFrom = jest.fn();
const mockGetSlackConfig = jest.fn();
jest.mock('@supabase/supabase-js', () => ({
  createClient: () => ({ from: (...args: unknown[]) => mockFrom(...args) }),
}));
jest.mock('@/lib/supabaseClient', () => ({
  supabaseAdmin: { from: (...args: unknown[]) => mockFrom(...args) },
}));
jest.mock('@/lib/slack/tokenManager', () => ({
  getSlackConfig: (...args: unknown[]) => mockGetSlackConfig(...args),
}));
jest.mock('@/lib/memory/embedding', () => ({
  generateEmbeddingWithMetadata: jest.fn(),
}));

const ok = (count: number) => ({ count, error: null, status: 200 });
const unknownResults = [
  { count: null, error: null, status: 200 },
  { count: null, error: null, status: 204 },
  { count: 0, error: null, status: 404 },
  { count: 0, error: { message: 'denied' }, status: 401 },
  { count: -1, error: null, status: 200 },
  { count: 0.5, error: null, status: 200 },
  { count: NaN, error: null, status: 200 },
];

describe('Exact count qualification', () => {
  it.each(unknownResults)('rejects unqualified count %j', result => {
    expect(qualifiedExactCount(result)).toBeNull();
  });
  it.each([0, 1, 1000])('accepts observed exact count %i', count => {
    expect(qualifiedExactCount(ok(count))).toBe(count);
    expect(qualifiedExactCount({ ...ok(count), status: 206 })).toBe(count);
  });
});

describe('Fail closed at count-dependent boundaries', () => {
  const oldEnv = process.env;
  beforeEach(() => {
    process.env = { ...oldEnv, NEXT_PUBLIC_SUPABASE_URL: 'https://example.supabase.co',
      SUPABASE_SERVICE_ROLE_KEY: 'synthetic-key', BLUESKY_MAX_POSTS_PER_DAY: '3',
      BLUESKY_MAX_LIKES_PER_DAY: '20', BLUESKY_MAX_REPLIES_PER_DAY: '8' };
    mockResult.mockReset();
    mockFrom.mockReset().mockImplementation(() => ({
      select: () => ({
        eq: () => {
          const promise = mockResult();
          return Object.assign(Promise.resolve(promise), { gte: () => promise });
        },
      }),
    }));
    mockGetSlackConfig.mockReset().mockResolvedValue({ botToken: 'fixture' });
  });
  afterEach(() => { process.env = oldEnv; });

  it.each(unknownResults)('denies all Bluesky actions when the count is unknown: %j', async result => {
    mockResult.mockResolvedValue(result);
    const policy = new BlueskySafetyPolicy();
    for (const decision of [await policy.canPost(), await policy.canLike(), await policy.canReply()]) {
      expect(decision).toEqual({ allowed: false, reason: 'budget_count_unavailable' });
    }
  });
  it('denies a combined budget if only one route has unknown evidence', async () => {
    mockResult.mockResolvedValueOnce(ok(0)).mockResolvedValueOnce(unknownResults[1]);
    expect(await new BlueskySafetyPolicy().canLike()).toEqual({ allowed: false, reason: 'budget_count_unavailable' });
  });
  it('allows observed zero but denies a verified exhausted budget', async () => {
    mockResult.mockResolvedValue(ok(0));
    const policy = new BlueskySafetyPolicy();
    expect(await policy.canPost()).toEqual({ allowed: true });
    mockResult.mockResolvedValue(ok(3));
    expect(await policy.canPost()).toEqual({ allowed: false, reason: 'post_budget_exceeded' });
  });
  it.each(unknownResults)('refuses acquisition reconciliation on unknown count %j', async result => {
    mockResult.mockResolvedValue(result);
    await expect(countRawEvidence('fixture-run')).rejects.toThrow('unqualified exact count');
  });
  it('preserves a qualified empty acquisition', async () => {
    mockResult.mockResolvedValue(ok(0));
    await expect(countRawEvidence('fixture-run')).resolves.toBe(0);
  });
  it.each(unknownResults)('does not proceed to Slack fetch when the rate count is unknown %j', async result => {
    mockResult.mockResolvedValue(result);
    await expect(indexChannel('fixture-team', 'fixture-channel', 'fixture')).resolves.toEqual({ indexed: 0, errors: 0, skipped: 0 });
    expect(mockFrom.mock.calls).toEqual([['slack_indexed_messages']]);
  });
});
