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
