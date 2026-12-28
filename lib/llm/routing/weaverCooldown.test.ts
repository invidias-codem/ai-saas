import { checkCircuit, recordCircuitFailure, resetCircuit } from './circuitBreaker';
import { throttleDelay } from './fallbackRouter';

test('cooldown skips only the exhausted endpoint until Retry-After elapses', async () => {
  jest.useFakeTimers({ now: new Date('2026-12-27T00:00:00Z') });
  jest.replaceProperty(process, 'env', { ...process.env, UPSTASH_REDIS_REST_URL: '' });
  try {
    const delay = throttleDelay('Sun, 27 Dec 2026 00:00:20 GMT');
    expect(delay).toBe(20000);
    expect(throttleDelay('invalid')).toBe(10000);
    expect(throttleDelay('9000')).toBe(300000);
    await recordCircuitFailure('test:lightning', delay);
    expect(await checkCircuit('test:lightning')).toBe(false);
    expect(await checkCircuit('test:ultra')).toBe(true);
    jest.advanceTimersByTime(delay);
    expect(await checkCircuit('test:lightning')).toBe(true);
  } finally {
    await resetCircuit('test:lightning');
    jest.restoreAllMocks();
    jest.useRealTimers();
  }
});
