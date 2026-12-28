import { resolveProviderForMode } from '@/lib/ucol/routing/providerResolver';
import { GEMINI_FALLBACK, GEMINI_FAST, NIM_MODEL_LIGHTNING, NIM_MODEL_NEMOTRON_ULTRA, NIM_MODEL_OMNI, NIM_MODEL_SUPER_VL } from '../weaverModels';
import { executeWithFallback, buildFallbackChain } from './fallbackRouter';
import { verifyGeminiAccess } from '../providers/geminiAccess';
import { NvidiaNimProvider } from '../providers/nvidiaNim';
import { GeminiProvider } from '../providers/gemini';

jest.mock('@/lib/logger', () => ({ logger: { info: jest.fn(), debug: jest.fn(), warn: jest.fn(), error: jest.fn() } }));
jest.mock('@/lib/gemini', () => ({ sanitizeHistory: () => ({ sanitizedHistory: [] }) }));
jest.mock('./circuitBreaker', () => ({
  checkCircuit: jest.fn().mockResolvedValue(true), recordCircuitFailure: jest.fn(), recordCircuitSuccess: jest.fn(),
}));
const mockSend = jest.fn();
const mockStart = jest.fn(() => ({ sendMessageStream: mockSend }));
jest.mock('@google/generative-ai', () => ({
  GoogleGenerativeAI: jest.fn(() => ({ getGenerativeModel: () => ({
    startChat: mockStart,
  }) })),
}));
const upstream = (content: string, reason = 'stop', done = true) =>
  new Response('data: ' + JSON.stringify({ choices: [{ delta: { content }, finish_reason: reason }] })
    + '\n\n' + (done ? 'data: [DONE]\n\n' : ''));
const primary = (modelId: string) => ({
  modelId, providerId: 'nvidia-nim', provider: new NvidiaNimProvider('fixture', 'https://nim.test/v1'),
});
const messages = [{ role: 'user' as const, text: 'hello' }];
const photo = { mimeType: 'image/png', base64Data: 'aGVsbG8=' };
afterEach(() => { jest.restoreAllMocks(); jest.clearAllMocks(); });

test.each([
  ['fast', false, NIM_MODEL_LIGHTNING], ['quality', false, NIM_MODEL_NEMOTRON_ULTRA],
  ['reasoning', false, NIM_MODEL_NEMOTRON_ULTRA], ['agentic', false, NIM_MODEL_NEMOTRON_ULTRA],
  ['fast', true, NIM_MODEL_SUPER_VL],
] as const)('%s with media=%s selects a real NIM endpoint', (mode, hasAttachments, model) => {
  const result = resolveProviderForMode({ mode, hasAttachments });
  expect(result.providerId).toBe('nvidia-nim');
  expect(result.execution.modelId).toBe(model);
});

test('retired vendor stays out and no Google hop is possible without a key', () => {
  jest.replaceProperty(process, 'env', { ...process.env, GOOGLE_API_KEY: ' ', OPENROUTER_API_KEY: 'fixture' });
  expect(buildFallbackChain(primary(NIM_MODEL_LIGHTNING)).map(h => h.modelId))
    .toEqual([NIM_MODEL_LIGHTNING, NIM_MODEL_NEMOTRON_ULTRA]);
});

test('production regression: 429 then 404 reaches checked Gemini and does not echo provider errors', async () => {
  const http = jest.spyOn(global, 'fetch').mockResolvedValueOnce(new Response('sensitive', { status: 429 }))
    .mockResolvedValueOnce(new Response('sensitive', { status: 404 }))
    .mockResolvedValueOnce(Response.json({ name: 'models/' + GEMINI_FALLBACK, supportedGenerationMethods: ['generateContent'] }));
  mockSend.mockResolvedValue({ stream: [{ candidates: [{ finishReason: 'STOP', content: { parts: [{ text: 'reply' }] } }] }] });
  const result = await executeWithFallback({ primary: primary(NIM_MODEL_NEMOTRON_ULTRA), messages, googleKey: 'fixture' });
  const body = await new Response(result.stream).text();
  expect(body).toContain('reply');
  expect(body).not.toContain('sensitive');
  expect(result).toMatchObject({ actualModelId: GEMINI_FALLBACK, systemProvider: 'gemini', switched: true, completion: { status: 'completed' } });
  expect(http.mock.calls.map(c => c[1]?.body && JSON.parse(String(c[1].body)).model))
    .toEqual([NIM_MODEL_NEMOTRON_ULTRA, NIM_MODEL_LIGHTNING, undefined]);
  expect(http.mock.calls[2][0]).not.toContain('fixture');
});

test('invalid or missing Gemini model access never transmits the prompt', async () => {
  jest.spyOn(global, 'fetch').mockResolvedValueOnce(new Response('denied', { status: 403 }))
    .mockResolvedValueOnce(Response.json({ name: 'models/' + GEMINI_FALLBACK, supportedGenerationMethods: [] }));
  await expect(new GeminiProvider('key', true).generateStream(messages)).rejects.toThrow('unavailable');
  await expect(verifyGeminiAccess('key')).rejects.toThrow('unavailable');
  expect(mockSend).not.toHaveBeenCalled();
});

test('unknown Gemini models fail before any credential-bearing request', async () => {
  const http = jest.spyOn(global, 'fetch').mockRejectedValue(new Error('unexpected request'));
  // @ts-expect-error Prove the runtime boundary independently of the model union.
  await expect(verifyGeminiAccess('fixture', undefined, 'unsupported-model')).rejects.toThrow('unavailable');
  expect(http).not.toHaveBeenCalled();
});

test('both visual hops receive the identical ordered bytes', async () => {
  const http = jest.spyOn(global, 'fetch').mockResolvedValueOnce(new Response('', { status: 410 }))
    .mockResolvedValueOnce(upstream('seen'));
  const result = await executeWithFallback({ primary: primary(NIM_MODEL_SUPER_VL),
    messages: [{ ...messages[0], attachments: [photo, { ...photo, base64Data: 'Yg==' }] }] });
  expect(await new Response(result.stream).text()).toContain('seen');
  const requests = http.mock.calls.map(c => JSON.parse(String(c[1]?.body)));
  expect(requests.map(r => r.model)).toEqual([NIM_MODEL_SUPER_VL, NIM_MODEL_OMNI]);
  for (const req of requests) expect(req.messages[0].content.slice(1).map((p: { image_url: { url: string } }) => p.image_url.url))
    .toEqual(['data:image/png;base64,aGVsbG8=', 'data:image/png;base64,Yg==']);
});

test.each([upstream('partial', 'length'), upstream('partial', 'stop', false)])('an interrupted reply is never retried or marked complete', async response => {
  const http = jest.spyOn(global, 'fetch').mockResolvedValueOnce(response);
  const result = await executeWithFallback({ primary: primary(NIM_MODEL_LIGHTNING), messages });
  expect(await new Response(result.stream).text()).toContain('partial');
  expect(result.completion?.status).toBe('interrupted');
  expect(http).toHaveBeenCalledTimes(1);
});

test('bad payloads do not fan out to the other providers', async () => {
  const http = jest.spyOn(global, 'fetch').mockResolvedValueOnce(new Response('invalid', { status: 400 }));
  await expect(executeWithFallback({ primary: primary(NIM_MODEL_LIGHTNING), messages, googleKey: 'key' })).rejects.toThrow();
  expect(http).toHaveBeenCalledTimes(1);
});

test.each(['length', undefined, 'content_filter'])('agent never settles an incomplete reply (%s)', async finish_reason => {
  jest.spyOn(global, 'fetch').mockResolvedValueOnce(Response.json({
    choices: [{ message: { content: 'partial answer' }, finish_reason }],
  }));
  await expect(new NvidiaNimProvider('fixture').chatWithTools([])).rejects.toThrow(/incomplete/);
});

test('NIM 429 honors model-specific Retry-After and the quick fallback does not enable thinking', async () => {
  const { recordCircuitFailure } = await import('./circuitBreaker');
  const http = jest.spyOn(global, 'fetch').mockResolvedValueOnce(new Response('', { status: 429,
    headers: { 'Retry-After': '12' } })).mockResolvedValueOnce(upstream('reply'));
  const reply = await executeWithFallback({ primary: primary(NIM_MODEL_LIGHTNING), messages });
  expect(await new Response(reply.stream).text()).toContain('reply');
  expect(recordCircuitFailure).toHaveBeenCalledWith('primary:' + NIM_MODEL_LIGHTNING, 12000);
  expect(http).toHaveBeenCalledTimes(2);
  expect(JSON.parse(String(http.mock.calls[1][1]?.body))).toMatchObject({
    model: NIM_MODEL_NEMOTRON_ULTRA, chat_template_kwargs: { enable_thinking: false },
  });
});

test('complex turns request internal reasoning but do not expose thinking to users', async () => {
  const response = new Response('data: {"choices":[{"delta":{"reasoning_content":"private"}}]}\n\n'
    + 'data: {"choices":[{"delta":{"content":"reply"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n');
  const http = jest.spyOn(global, 'fetch').mockResolvedValueOnce(response);
  const result = await executeWithFallback({ primary: primary(NIM_MODEL_NEMOTRON_ULTRA), messages,
    options: { enableThinking: true } });
  expect(await new Response(result.stream).text()).toBe('reply');
  expect(JSON.parse(String(http.mock.calls[0][1]?.body)).chat_template_kwargs.enable_thinking).toBe(true);
});

describe('provider completion evidence', () => {
  test.each([
    ['missing_stop', '{"choices":[{"delta":{}}]}'],
    ['token_limit', '{"choices":[{"delta":{},"finish_reason":"length"}]}'],
    ['invalid_frame', '{bad'],
    ['unexpected_finish', '{"choices":[{"delta":{},"finish_reason":"tool_calls"}]}'],
  ])('a partial answer with %s stays visible, flagged and never replayed', async (reason, tail) => {
    const body = 'data: {"choices":[{"delta":{"content":"partial"}}]}\n\ndata: ' + tail + '\n\ndata: [DONE]\n\n';
    const http = jest.spyOn(global, 'fetch').mockResolvedValueOnce(new Response(body));
    const result = await executeWithFallback({ primary: primary(NIM_MODEL_LIGHTNING), messages });
    const answer = await new Response(result.stream).text();
    expect(answer).toContain('partial__PROVIDER_ERROR_EVENT__:');
    expect(answer).toContain('"reason":"' + reason + '"');
    expect(result.completion?.status).toBe('interrupted');
    expect(http).toHaveBeenCalledTimes(1);
  });

  test('private-only output is a miss even with a stop, and falls back before display', async () => {
    const body = 'data: {"choices":[{"delta":{"reasoning_content":"secret","content":"  "},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n';
    jest.spyOn(global, 'fetch').mockResolvedValueOnce(new Response(body)).mockResolvedValueOnce(upstream('answer'));
    const result = await executeWithFallback({ primary: primary(NIM_MODEL_LIGHTNING), messages });
    const answer = await new Response(result.stream).text();
    expect(answer).not.toContain('secret');
    expect(answer).toContain('answer');
    expect(result.actualModelId).toBe(NIM_MODEL_NEMOTRON_ULTRA);
    expect(result.completion?.status).toBe('completed');
  });

  test.each([
    ['STOP', true, 'empty_output'], ['MAX_TOKENS', false, 'token_limit'], [undefined, false, 'missing_stop'],
  ] as const)('Gemini finish %s, hidden %s, yields %s', async (finishReason, thought, outcome) => {
    const { logger } = await import('@/lib/logger');
    mockSend.mockResolvedValueOnce({ stream: [{ candidates: [{ finishReason,
      content: { parts: [{ text: 'private fixture', thought }] } }] }] });
    const response = await new GeminiProvider('fixture').generateStream(messages);
    const body = await new Response(response.stream).text();
    if (thought) expect(body).toBe('');
    else expect(body).toContain('__PROVIDER_ERROR_EVENT__:');
    expect(response.completion?.status).toBe('interrupted');
    expect(logger.info).toHaveBeenCalledWith('[LLM] reply outcome', expect.objectContaining({
      outcome, firstVisibleMs: thought ? null : expect.any(Number), elapsedMs: expect.any(Number),
    }));
    expect(JSON.stringify((logger.info as jest.Mock).mock.calls)).not.toContain('private fixture');
  });
});

test.each([
  [NIM_MODEL_LIGHTNING, false, GEMINI_FAST, 'MINIMAL'],
  [NIM_MODEL_SUPER_VL, false, GEMINI_FALLBACK, 'LOW'],
  [NIM_MODEL_NEMOTRON_ULTRA, true, GEMINI_FALLBACK, 'MEDIUM'],
] as const)('%s verifies the right Gemini fallback and thinking level', async (id, enableThinking, expected, thinkingLevel) => {
  const http = jest.spyOn(global, 'fetch').mockResolvedValueOnce(new Response('', { status: 401 }))
    .mockResolvedValueOnce(Response.json({ name: 'models/' + expected, supportedGenerationMethods: ['generateContent'] }));
  mockSend.mockResolvedValueOnce({ stream: [{ candidates: [{ finishReason: 'STOP', content: { parts: [{ text: 'Done' }] } }] }] });
  const result = await executeWithFallback({ primary: primary(id), messages,
    googleKey: 'fixture', options: { enableThinking, temperature: 0.9, maxTokens: 2048 } });
  expect(await new Response(result.stream).text()).toContain('Done');
  expect(result.actualModelId).toBe(expected);
  expect(http.mock.calls[1][0]).toBe('https://generativelanguage.googleapis.com/v1beta/models/' + expected);
  expect(mockStart).toHaveBeenCalledWith({
    history: [], generationConfig: { maxOutputTokens: 2048, thinkingConfig: { thinkingLevel } },
  });
});
