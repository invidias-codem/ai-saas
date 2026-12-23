/** Automatic retry must not inherit the normal request's fail-open budget path. */
describe('reprint budget ledger', () => {
  const saved = { ...process.env };
  const mockGet = jest.fn();
  const mockIncr = jest.fn();
  const mockTtl = jest.fn();

  beforeEach(() => {
    jest.resetModules();
    jest.clearAllMocks();
    process.env.ENABLE_LLM_BUDGET_ENFORCEMENT = 'true';
    process.env.LLM_BUDGET_PER_USER_USD = '5';
    process.env.LLM_BUDGET_GLOBAL_USD = '500';
    process.env.UPSTASH_REDIS_REST_URL = 'https://fixture.invalid';
    process.env.UPSTASH_REDIS_REST_TOKEN = 'fixture';
    mockGet.mockResolvedValue('0');
    mockIncr.mockResolvedValue('0.1');
    mockTtl.mockResolvedValue(100);
    jest.doMock('@upstash/redis', () => ({
      Redis: jest.fn(() => ({ get: mockGet, incrbyfloat: mockIncr, ttl: mockTtl })),
    }));
  });
  afterEach(() => { process.env = { ...saved }; });

  const loadBudget = async () => {
    const { RedisKillSwitch } = await import('@/lib/budget/redisKillSwitch');
    return new RedisKillSwitch();
  };

  test('normal chat remains fail-open, automatic retry rejects disabled enforcement', async () => {
    process.env.ENABLE_LLM_BUDGET_ENFORCEMENT = 'false';
    const budget = await loadBudget();
    expect((await budget.checkBudget('owner')).allowed).toBe(true);
    await expect(budget.checkBudget('owner', true)).rejects.toThrow('requires budget enforcement');
  });

  test('failed or missing spend ledger prevents retry', async () => {
    delete process.env.UPSTASH_REDIS_REST_URL;
    const budget = await loadBudget();
    expect((await budget.checkBudget('owner')).allowed).toBe(true);
    await expect(budget.checkBudget('owner', true)).rejects.toThrow('ledger unavailable');
    await expect(budget.recordSpend('owner', 100, 100, 'gemini-2.5-flash', true)).rejects.toThrow('ledger unavailable');
  });

  test('read and write errors are not treated as successful strict ledger operations', async () => {
    const budget = await loadBudget();
    mockGet.mockRejectedValue(new Error('read refused'));
    mockIncr.mockRejectedValue(new Error('write refused'));
    expect((await budget.checkBudget('owner')).allowed).toBe(true);
    await expect(budget.checkBudget('owner', true)).rejects.toThrow('read refused');
    await expect(budget.recordSpend('owner', 100, 100, 'gemini-2.5-flash', true)).rejects.toThrow('write refused');
  });

  test('recorded spend and over-budget rejection', async () => {
    const budget = await loadBudget();
    await expect(budget.recordSpend('owner', 100, 100, 'gemini-2.5-flash', true))
      .resolves.toEqual(expect.objectContaining({ costUSD: expect.any(Number) }));
    expect(mockIncr).toHaveBeenCalledTimes(2);
    mockGet.mockResolvedValueOnce('5').mockResolvedValueOnce('0');
    expect((await budget.checkBudget('owner', true)).allowed).toBe(false);
    mockGet.mockResolvedValueOnce('invalid').mockResolvedValueOnce('0');
    await expect(budget.checkBudget('owner', true)).rejects.toThrow('Invalid reprint budget ledger');
  });
});
