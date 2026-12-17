// Exercise the installed Supabase SDK up to the HTTP boundary, with synthetic
// credentials only. No database, model or social network is contacted.
const mockLogin = jest.fn();
const mockGenerate = jest.fn();
jest.mock('@atproto/api', () => ({ BskyAgent: jest.fn(() => ({ login: mockLogin })) }));
jest.mock('@/lib/memory/embedding', () => ({ generateEmbedding: async () => [0.1] }));
jest.mock('@/lib/memory/vectorStore', () => ({}));
jest.mock('@/lib/memory/graphStore', () => ({}));
jest.mock('@/lib/agents/bluesky/nimGenerate', () => ({ nimGenerate: mockGenerate }));

const previousEnv = process.env;
const modern = 'sb_secret_fixture';
const legacy = 'legacy-server-fixture';
const publicKey = 'sb_publishable_fixture';
const requests: Array<{ path: string; key: string | null; method: string }> = [];
let deniedPath: string | undefined;

beforeEach(() => {
  jest.resetModules();
  jest.clearAllMocks();
  requests.length = 0;
  deniedPath = undefined;
  process.env = {
    NODE_ENV: 'test',
    NEXT_PUBLIC_SUPABASE_URL: 'https://fixture.supabase.co',
    NEXT_PUBLIC_SUPABASE_ANON_KEY: publicKey,
    BLUESKY_HANDLE: 'fixture.invalid',
    BLUESKY_APP_PASSWORD: 'synthetic-fixture',
  };
  jest.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const req = new Request(input, init);
    const path = new URL(req.url).pathname;
    requests.push({ path, key: req.headers.get('apikey'), method: req.method });
    if (path === deniedPath) {
      return Response.json({ code: '42501', message: 'permission denied' }, { status: 401 });
    }
    return Response.json([]);
  });
});

afterEach(() => {
  jest.restoreAllMocks();
  process.env = previousEnv;
});

it.each([
  ['modern only', modern, undefined, modern],
  ['modern preferred over a misplaced public key', modern, publicKey, modern],
  ['legacy only', undefined, legacy, legacy],
] as const)('uses one backend credential for storage and RPCs (%s)', async (_, secret, old, expected) => {
  if (secret) process.env.SUPABASE_SECRET_KEY = secret;
  if (old) process.env.SUPABASE_SERVICE_ROLE_KEY = old;

  const { MentionPoller } = await import('@/lib/agents/bluesky/MentionPoller');
  const { logProactiveBlueskyPost, updateBlueskyTopicState } = await import('@/lib/agents/bluesky/ProactivePostPlanner');
  const { BlueskyLearningLoop } = await import('@/lib/agents/bluesky/BlueskyLearningLoop');
  const { BlueskyEngagementInsights } = await import('@/lib/agents/bluesky/BlueskyEngagementInsights');
  const { findMatchingProcedure } = await import('@/lib/ucol/proceduralMemory');

  await new MentionPoller().saveLastCursor('cursor');
  await logProactiveBlueskyPost({
    lane: 'tech', text: 'fixture', topics: [], ctaMode: 'none', grounding: '', sourceKind: 'memory',
  });
  await updateBlueskyTopicState({ topic: 'test', lane: 'tech', posted: false });
  await new BlueskyLearningLoop().buildSnapshot();
  await new BlueskyEngagementInsights().getTopRecurringQuestions();
  await findMatchingProcedure('fixture', 'example');

  expect(requests.map(r => [r.method, r.path])).toEqual([
    ['POST', '/rest/v1/bluesky_poll_state'],
    ['POST', '/rest/v1/bluesky_proactive_posts'],
    ['GET', '/rest/v1/bluesky_topic_state'],
    ['POST', '/rest/v1/bluesky_topic_state'],
    ['GET', '/rest/v1/bluesky_interactions'],
    ['GET', '/rest/v1/bluesky_engagement_learning'],
    ['POST', '/rest/v1/rpc/match_procedural_memory'],
  ]);
  expect(new Set(requests.map(r => r.key))).toEqual(new Set([expected]));
});

it.each([
  ['missing', undefined, undefined],
  ['public', undefined, publicKey],
  ['other publishable', undefined, 'sb_publishable_other'],
  ['malformed modern with legacy present', 'invalid', legacy],
  ['blank modern with legacy present', '', legacy],
] as const)('stops before any network access with %s credentials', async (_, secret, old) => {
  if (secret !== undefined) process.env.SUPABASE_SECRET_KEY = secret;
  if (old) process.env.SUPABASE_SERVICE_ROLE_KEY = old;
  const { BlueskySafetyPolicy } = await import('@/lib/agents/bluesky/BlueskySafetyPolicy');
  const { planProactiveBlueskyPost } = await import('@/lib/agents/bluesky/ProactivePostPlanner');
  const { findMatchingProcedure } = await import('@/lib/ucol/proceduralMemory');
  expect(() => new BlueskySafetyPolicy()).toThrow('server-side Supabase credential');
  await expect(planProactiveBlueskyPost('tech')).rejects.toThrow('server-side Supabase credential');
  await expect(findMatchingProcedure('fixture', 'example')).resolves.toBeNull();
  expect(requests).toHaveLength(0);
  expect(mockGenerate).not.toHaveBeenCalled();
});

it.each(['bluesky_poll_state', 'bluesky_interactions'])('stops before login on denied %s', async table => {
  process.env.SUPABASE_SECRET_KEY = modern;
  deniedPath = '/rest/v1/' + table;
  const { MentionPoller } = await import('@/lib/agents/bluesky/MentionPoller');
  await expect(new MentionPoller().poll()).rejects.toThrow(/unavailable/);
  expect(mockLogin).not.toHaveBeenCalled();
  expect(requests.at(-1)?.path).toBe(deniedPath);
});

it('does not generate posts or retry with legacy credentials on an authorization error', async () => {
  process.env.SUPABASE_SECRET_KEY = modern;
  process.env.SUPABASE_SERVICE_ROLE_KEY = legacy;
  deniedPath = '/rest/v1/bluesky_proactive_posts';
  const { planProactiveBlueskyPost, planDistributionBlueskyPost } = await import('@/lib/agents/bluesky/ProactivePostPlanner');
  await expect(planProactiveBlueskyPost('ai')).rejects.toThrow('posting history unavailable');
  await expect(planDistributionBlueskyPost({
    title: 'test', summary: 'test', url: 'https://example.org',
  })).rejects.toThrow('posting history unavailable');
  expect(mockGenerate).not.toHaveBeenCalled();
  expect(requests.map(r => r.key)).toEqual([modern, modern]);
});
