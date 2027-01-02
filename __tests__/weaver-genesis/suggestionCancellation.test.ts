import { suggestGenerationTool } from '@/lib/ucol/routing/suggestGenerationTool';

jest.mock('@/lib/env', () => ({ nvidiaNimConfig: () => ({ apiKey: 'test', baseUrl: 'https://nim.invalid/v1' }) }));
jest.mock('@/lib/logger', () => ({ logger: { warn: jest.fn(), info: jest.fn(), error: jest.fn() } }));
jest.mock('@/lib/telemetry/opikExporter', () => ({ exportTaskTraceToOpik: jest.fn() }));

afterEach(() => { jest.restoreAllMocks(); });

test.each(['cancel', 'deadline'])('a format suggestion propagates %s to upstream fetch', async reason => {
  const caller = new AbortController();
  const deadline = new AbortController();
  const timeout = jest.spyOn(AbortSignal, 'timeout').mockReturnValue(deadline.signal);
  const upstream = jest.spyOn(global, 'fetch').mockImplementation(async (_url, options) => {
    if (reason === 'cancel') caller.abort();
    else deadline.abort();
    if (options?.signal?.aborted) throw new Error('aborted');
    return Response.json({ choices: [{ finish_reason: 'tool_calls', message: { tool_calls: [
      { id: 'a', type: 'function', function: { name: 'suggest_generation', arguments: '{"format":"image"}' } },
    ] } }] });
  });
  const result = await suggestGenerationTool('Create a watercolor of the coast', 'test', caller.signal);
  expect(upstream).toHaveBeenCalledTimes(1);
  expect(upstream.mock.calls[0][1]?.signal?.aborted).toBe(true);
  expect(timeout).toHaveBeenCalledWith(4500);
  expect(result).toBeNull();
});
