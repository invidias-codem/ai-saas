jest.mock('@/lib/env', () => ({ nvidiaNimConfig: () => ({ apiKey: 'test', baseUrl: 'https://nim.test/v1' }) }));
jest.mock('@/lib/logger', () => ({ logger: { warn: jest.fn(), info: jest.fn(), error: jest.fn() } }));
import { NvidiaNimProvider } from './nvidiaNim';

const encode = (text: string) => new TextEncoder().encode(text);
const frame = (content: string) => `data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\n`;
const originalFetch = global.fetch;
afterEach(() => { global.fetch = originalFetch; });

function upstream(chunks: string[], cancel = jest.fn()) {
  let index = 0;
  return new ReadableStream<Uint8Array>({
    pull(c) { if (index < chunks.length) c.enqueue(encode(chunks[index++])); },
    cancel,
  });
}

describe('NIM SSE stream progress', () => {
  test('reads past role-only and fragmented frames without waiting for another downstream pull', async () => {
    const data = frame('hello');
    const cancel = jest.fn();
    global.fetch = jest.fn().mockResolvedValue(new Response(upstream([
      'data: {"choices":[{"delta":{"role":"assistant"}}]}\n\n', data.slice(0, 16), data.slice(16), 'data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\n', 'data: [DONE]\n\n',
    ], cancel)));
    const result = await new NvidiaNimProvider().generateStream([]);
    const reader = result.stream.getReader();
    expect(new TextDecoder().decode((await reader.read()).value)).toBe('hello');
    expect((await reader.read()).done).toBe(true);
    expect(cancel).toHaveBeenCalledTimes(1);
  });

  test('parses a final frame without a trailing newline at EOF', async () => {
    global.fetch = jest.fn().mockResolvedValue(new Response(new ReadableStream({
      start(c) { c.enqueue(encode(frame('final').trimEnd())); c.close(); },
    })));
    const result = await new NvidiaNimProvider().generateStream([]);
    expect(await new Response(result.stream).text()).toContain('final__PROVIDER_ERROR_EVENT__:');
    expect(result.completion?.status).toBe('interrupted');
  });

  test('consumer cancellation aborts the HTTP request and cancels the body', async () => {
    const cancel = jest.fn();
    const fetchMock = jest.fn().mockResolvedValue(new Response(upstream([frame('hi')], cancel)));
    global.fetch = fetchMock;
    const result = await new NvidiaNimProvider().generateStream([]);
    await result.stream.cancel('disconnect');
    expect(fetchMock.mock.calls[0][1].signal.aborted).toBe(true);
    expect(cancel).toHaveBeenCalledTimes(1);
  });
});

describe('NIM completion classification', () => {
  afterEach(() => { global.fetch = originalFetch; });

  test('bare EOF without [DONE] is interrupted, never verified', async () => {
    global.fetch = jest.fn().mockResolvedValue(new Response(new ReadableStream({
      start(c) {
        c.enqueue(new TextEncoder().encode('data: {"choices":[{"delta":{"content":"partial"}}]}\n\n'));
        c.close(); // bare EOF, no [DONE]
      },
    })));
    const result = await new NvidiaNimProvider().generateStream([]);
    expect(result.completion?.status).toBe('pending');
    await new Response(result.stream).text();
    await new Promise(r => setTimeout(r, 0));
    expect(result.completion?.status).toBe('interrupted');
  });

  test('[DONE] without a provider stop reason remains interrupted', async () => {
    global.fetch = jest.fn().mockResolvedValue(new Response(new ReadableStream({
      start(c) {
        c.enqueue(new TextEncoder().encode('data: {"choices":[{"delta":{"content":"done"}}]}\n\n'));
        c.enqueue(new TextEncoder().encode('data: [DONE]\n\n'));
        c.close();
      },
    })));
    const result = await new NvidiaNimProvider().generateStream([]);
    expect(result.completion?.status).toBe('pending');
    await new Response(result.stream).text();
    await new Promise(r => setTimeout(r, 0));
    expect(result.completion?.status).toBe('interrupted');
  });

  test('finish_reason length (token-limit truncation) at choice level is interrupted', async () => {
    global.fetch = jest.fn().mockResolvedValue(new Response(new ReadableStream({
      start(c) {
        c.enqueue(new TextEncoder().encode(
          'data: {"choices":[{"delta":{"content":"truncated"},"finish_reason":"length"}]}\n\n',
        ));
        c.enqueue(new TextEncoder().encode('data: [DONE]\n\n'));
        c.close();
      },
    })));
    const result = await new NvidiaNimProvider().generateStream([]);
    expect(result.completion?.status).toBe('pending');
    await new Response(result.stream).text();
    await new Promise(r => setTimeout(r, 0));
    expect(result.completion?.status).toBe('interrupted');
  });

  test('finish_reason stop with [DONE] is verified completion', async () => {
    global.fetch = jest.fn().mockResolvedValue(new Response(new ReadableStream({
      start(c) {
        c.enqueue(new TextEncoder().encode(
          'data: {"choices":[{"delta":{"content":"complete"},"finish_reason":"stop"}]}\n\n',
        ));
        c.enqueue(new TextEncoder().encode('data: [DONE]\n\n'));
        c.close();
      },
    })));
    const result = await new NvidiaNimProvider().generateStream([]);
    expect(result.completion?.status).toBe('pending');
    await new Response(result.stream).text();
    await new Promise(r => setTimeout(r, 0));
    expect(result.completion?.status).toBe('completed');
  });

  test('empty response with [DONE] is interrupted (no billable output)', async () => {
    global.fetch = jest.fn().mockResolvedValue(new Response(new ReadableStream({
      start(c) {
        c.enqueue(new TextEncoder().encode('data: {"choices":[{"delta":{}}]}\n\n'));
        c.enqueue(new TextEncoder().encode('data: [DONE]\n\n'));
        c.close();
      },
    })));
    const result = await new NvidiaNimProvider().generateStream([]);
    await new Response(result.stream).text();
    await new Promise(r => setTimeout(r, 0));
    expect(result.completion?.status).toBe('interrupted');
  });

  test('provider error mid-stream is interrupted', async () => {
    global.fetch = jest.fn().mockResolvedValue(new Response(new ReadableStream({
      start(c) {
        c.enqueue(new TextEncoder().encode(
          'data: {"choices":[{"delta":{"content":"partial"}}]}\n\n',
        ));
        c.enqueue(new TextEncoder().encode(
          'data: {"error":{"message":"upstream failed"}}\n\n',
        ));
        c.close();
      },
    })));
    const result = await new NvidiaNimProvider().generateStream([]);
    await new Response(result.stream).text().catch(() => {});
    await new Promise(r => setTimeout(r, 0));
    expect(result.completion?.status).toBe('interrupted');
  });

  test('ambiguous completion evidence defaults to interrupted (no charge)', async () => {
    // Stream closes without [DONE] and without explicit error — ambiguous,
    // ineligible for settlement.
    global.fetch = jest.fn().mockResolvedValue(new Response(new ReadableStream({
      start(c) {
        c.enqueue(new TextEncoder().encode('data: {"choices":[{"delta":{"content":"partial"}}]}\n\n'));
        c.close(); // bare EOF, no [DONE]
      },
    })));
    const result = await new NvidiaNimProvider().generateStream([]);
    await new Response(result.stream).text();
    await new Promise(r => setTimeout(r, 0));
    expect(result.completion?.status).toBe('interrupted');
  });
});
