import { MiniMaxM1Provider } from '@/lib/llm/providers/minimaxM1';
import { GeminiProvider } from '@/lib/llm/providers/gemini';
import { NvidiaNimProvider } from '@/lib/llm/providers/nvidiaNim';
import { executeAgentLoop } from '@/lib/harness/AgentExecutor';
import { CODE_MODELS } from '@/lib/llm/codeModels';

const mockSend = jest.fn();
jest.mock('@google/generative-ai', () => ({
  GoogleGenerativeAI: jest.fn(() => ({ getGenerativeModel: () => ({
    startChat: () => ({ sendMessageStream: mockSend }),
  }) })),
}));
jest.mock('@/lib/gemini', () => ({ sanitizeHistory: (h: unknown) => h }));
jest.mock('@/lib/gcp/storage', () => ({}));
jest.mock('@/lib/env', () => ({ nvidiaNimConfig: () => ({ apiKey: 'fixture', baseUrl: 'https://fixture.invalid' }) }));
jest.mock('@/lib/logger', () => ({ logger: { info: jest.fn(), debug: jest.fn(), warn: jest.fn(), error: jest.fn() } }));
jest.mock('@/lib/ragMemory', () => ({ estimateTokenCount: () => 1 }));
jest.mock('@/lib/context/HistoryPruner', () => ({ pruneHistory: () => [] }));

beforeEach(() => {
  jest.replaceProperty(process, 'env', { ...process.env, OPENROUTER_API_KEY: 'fixture' });
});
afterEach(() => jest.restoreAllMocks());

it.each([['STOP', 'completed'], ['MAX_TOKENS', 'interrupted'], ['SAFETY', 'interrupted'], [undefined, 'interrupted']])(
  'uses the Gemini candidate finish reason %s', async (finishReason, status) => {
    mockSend.mockResolvedValue({ stream: [{ candidates: [{ content: { parts: [{ text: 'answer' }] }, finishReason }] }] });
    const result = await new GeminiProvider('fixture').generateStream([{ role: 'user', text: 'question' }]);
    await new Response(result.stream).text();
    expect(result.completion?.status).toBe(status);
  });

it.each([['stop', true, 'completed'], ['stop', false, 'interrupted'], ['length', true, 'interrupted'],
  [undefined, true, 'interrupted'], [null, true, 'interrupted'],
  ['content_filter', true, 'interrupted']] as const)('enforces %s with DONE=%s across SSE providers', async (reason, done, expected) => {
    const payload = { choices: [{ delta: { content: 'answer' }, finish_reason: reason }] };
    const bytes = 'data: ' + JSON.stringify(payload) + '\n\n' + (done ? 'data: [DONE]\n\n' : '');
    jest.spyOn(global, 'fetch').mockImplementation(async () => new Response(bytes));
    for (const provider of [new MiniMaxM1Provider(), new NvidiaNimProvider()]) {
      const result = await provider.generateStream([]);
      await new Response(result.stream).text();
      expect(result.completion?.status).toBe(expected);
    }
  });

describe('MiniMax text stream', () => {
  const frame = (choice: unknown) => 'data: ' + JSON.stringify({ choices: [choice] }) + '\n\n';
  const answer = frame({ delta: { content: 'answer' } });
  const stop = frame({ delta: {}, finish_reason: 'stop' });
  const done = 'data: [DONE]\n\n';

  it.each([
    ['empty response', stop],
    ['reasoning only', frame({ delta: { reasoning: 'private' } }) + stop],
    ['post-stop content', answer + stop + answer],
    ['malformed payload', answer + 'data: {bad-json}\n\n' + stop],
    ['invalid choice', answer + frame({ index: 1 }) + stop],
    ['tool request', answer + frame({ delta: { tool_calls: [{}] } }) + stop],
    ['upstream failure', answer + 'data: {"error":{"message":"private"}}\n\n' + stop],
  ])('rejects %s even with DONE', async (_label, body) => {
    jest.spyOn(global, 'fetch').mockResolvedValueOnce(new Response(body + done));
    const result = await new MiniMaxM1Provider().generateStream([]);
    const text = await new Response(result.stream).text();
    expect(text).not.toContain('private');
    expect(result.completion?.status).toBe('interrupted');
  });

  it('reads through metadata and split UTF-8, including a final DONE without a newline', async () => {
    const bytes = new TextEncoder().encode(': keepalive\n\n' + frame({ delta: { role: 'assistant' } }) +
      frame({ delta: { content: 'café' } }) + stop + 'data: {"choices":[],"usage":{}}\n\ndata: [DONE]');
    const upstream = new ReadableStream<Uint8Array>({
      start(controller) {
        for (const byte of bytes) controller.enqueue(Uint8Array.of(byte));
        controller.close();
      },
    });
    jest.spyOn(global, 'fetch').mockResolvedValueOnce(new Response(upstream));
    const result = await new MiniMaxM1Provider().generateStream([]);
    expect(await new Response(result.stream).text()).toBe('café');
    expect(result.completion?.status).toBe('completed');
  });

  it('interrupts a pending upstream read on request abort', async () => {
    const cancel = jest.fn();
    const upstream = new ReadableStream<Uint8Array>({
      start(controller) { controller.enqueue(new TextEncoder().encode(answer)); }, cancel,
    });
    const abort = new AbortController();
    jest.spyOn(global, 'fetch').mockResolvedValueOnce(new Response(upstream));
    const result = await new MiniMaxM1Provider().generateStream([], undefined, { signal: abort.signal });
    const reader = result.stream.getReader();
    expect(new TextDecoder().decode((await reader.read()).value)).toBe('answer');
    const pending = reader.read();
    abort.abort();
    expect(new TextDecoder().decode((await pending).value)).toContain('__PROVIDER_ERROR_EVENT__');
    expect((await reader.read()).done).toBe(true);
    expect(result.completion?.status).toBe('interrupted');
    expect(cancel).toHaveBeenCalledTimes(1);
  });
});

it.each([['partial', 'interrupted'], ['<tool_call>{}</tool_call>', 'completed'], ['answer', 'completed']] as const)(
  'preserves receipt and refuses unauthorized code tools for %s', async (text, status) => {
    const completion = { status };
    jest.spyOn(NvidiaNimProvider.prototype, 'generateStream').mockResolvedValue({
      stream: new Response(text).body!, completion,
    });
    const result = executeAgentLoop({
      dynamicHistory: [], enhancedPromptText: 'test', systemInstruction: 'fixture',
      modelConfig: { ...CODE_MODELS.fast, provider: 'nvidia-nim' },
    });
    if (text === 'answer') await expect(result).resolves.toEqual({ responseText: text, completion });
    else await expect(result).rejects.toThrow();
  });
