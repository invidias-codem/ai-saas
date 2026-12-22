import { createReprintStream, type ReprintAttempt } from '@/lib/ucol/reprintStream';
import { encodeReprintFrame, permitsAutomaticReprint, ReprintDecoder } from '@/lib/ucol/reprintProtocol';

const output = (text: string) => new ReadableStream<Uint8Array>({
  start(controller) { controller.enqueue(new TextEncoder().encode(text)); controller.close(); },
});

const attempt = (text: string, status: 'completed' | 'interrupted' | 'pending'): ReprintAttempt => ({
  stream: output(text), completion: { status },
});

async function collect(stream: ReadableStream<Uint8Array>) {
  const reader = stream.getReader();
  const protocol = new ReprintDecoder();
  let text = '', resets = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    for (const frame of protocol.push(value)) {
      if (frame.kind === 'delta') text += frame.text;
      if (frame.kind === 'reset') { resets++; text = ''; }
    }
  }
  return { text, resets, status: protocol.finish() };
}

test('framing preserves Unicode and embedded control syntax across byte-by-byte chunks', () => {
  const protocol = new ReprintDecoder();
  const original = '🧵\n{"kind":"reset"}';
  const delta = encodeReprintFrame({ kind: 'delta', text: original });
  const terminal = encodeReprintFrame({ kind: 'terminal', status: 'completed' });
  const parsed = [...delta, ...terminal].flatMap(byte => protocol.push(Uint8Array.of(byte)));
  expect(parsed).toEqual([{ kind: 'delta', text: original }, { kind: 'terminal', status: 'completed' }]);
  expect(protocol.finish()).toBe('completed');
});

test('rejects truncated frame, missing receipt, repeated reset and data after terminal', () => {
  const broken = new ReprintDecoder();
  broken.push(new TextEncoder().encode('{"kind":"terminal"'));
  expect(() => broken.finish()).toThrow();
  const missing = new ReprintDecoder();
  missing.push(encodeReprintFrame({ kind: 'delta', text: 'part' }));
  expect(() => missing.finish()).toThrow();
  const repeated = new ReprintDecoder();
  repeated.push(encodeReprintFrame({ kind: 'reset' }));
  expect(() => repeated.push(encodeReprintFrame({ kind: 'reset' }))).toThrow();
  const trailing = new ReprintDecoder();
  trailing.push(encodeReprintFrame({ kind: 'terminal', status: 'completed' }));
  expect(() => trailing.push(encodeReprintFrame({ kind: 'delta', text: 'late' }))).toThrow();
});

test.each([
  ['pending', 'partial', false],
  ['interrupted', '__PROVIDER_ERROR_EVENT__:failure\n', false],
  ['interrupted', 'partial __MEDIA_EVENT__fake', false],
  ['interrupted', 'partial __APPROVAL_EVENT__fake', false],
  ['interrupted', 'partial', true],
] as const)('reprint eligibility %s / %s', async (status, text, eligible) => {
  const retry = jest.fn(async () => attempt('final', 'completed'));
  const { stream, outcome } = createReprintStream({
    first: attempt(text, status), retry, signal: new AbortController().signal, retryBefore: Date.now() + 30_000,
  });
  const wire = await collect(stream);
  expect(retry).toHaveBeenCalledTimes(eligible ? 1 : 0);
  expect(wire.resets).toBe(eligible ? 1 : 0);
  expect((await outcome).completed).toBe(eligible);
  expect((await outcome).text).toBe(eligible ? 'final' : '');
});

test('does not retry beyond cutoff', async () => {
  const retry = jest.fn();
  const { stream, outcome } = createReprintStream({
    first: attempt('partial', 'interrupted'), retry, signal: new AbortController().signal, retryBefore: Date.now() - 1,
  });
  expect((await collect(stream)).status).toBe('interrupted');
  expect((await outcome).completed).toBe(false);
  expect(retry).not.toHaveBeenCalled();
});

test('retry deadline does not permit late settlement', async () => {
  const retry = jest.fn(() => new Promise<ReprintAttempt>(() => {}));
  const { stream, outcome } = createReprintStream({
    first: attempt('partial', 'interrupted'), retry,
    signal: new AbortController().signal, retryBefore: Date.now() + 30_000, retryTimeoutMs: 5,
  });
  expect((await collect(stream)).status).toBe('interrupted');
  expect((await outcome).completed).toBe(false);
  expect(retry).toHaveBeenCalledTimes(1);
});

test('client cancellation aborts a pending attempt without retry or settlement', async () => {
  let upstreamCancelled = false;
  const retry = jest.fn();
  const { stream, outcome } = createReprintStream({
    first: { stream: new ReadableStream<Uint8Array>({
      start(c) { c.enqueue(new TextEncoder().encode('partial')); },
      cancel() { upstreamCancelled = true; },
    }), completion: { status: 'interrupted' } },
    retry, signal: new AbortController().signal, retryBefore: Date.now() + 30_000,
  });
  const reader = stream.getReader();
  await reader.read();
  await reader.cancel('stop');
  expect((await outcome).completed).toBe(false);
  expect(upstreamCancelled).toBe(true);
  expect(retry).not.toHaveBeenCalled();
});

test('abnormal stream failure cannot authorize retry', async () => {
  const retry = jest.fn();
  const { stream, outcome } = createReprintStream({
    first: { stream: new ReadableStream({ start(c) { c.error(new Error('read failed')); } }), completion: { status: 'interrupted' } },
    retry, signal: new AbortController().signal, retryBefore: Date.now() + 30_000,
  });
  expect((await collect(stream)).status).toBe('interrupted');
  expect((await outcome).completed).toBe(false);
  expect(retry).not.toHaveBeenCalled();
});

test('only negotiated, authorized, non-degraded prepared text is eligible', () => {
  const base = {
    enabled: true, authorized: true, negotiated: true, resolvedMode: 'fast',
    effectiveMode: 'fast', executionMode: 'respond', hasAttachments: false, explicitMemoryWrite: false,
  };
  expect(permitsAutomaticReprint(base)).toBe(true);
  for (const override of [
    { enabled: false }, { authorized: false }, { negotiated: false }, { resolvedMode: 'agentic' },
    { resolvedMode: 'agentic', effectiveMode: 'agentic' }, { resolvedMode: 'reasoning', effectiveMode: 'reasoning' },
    { executionMode: 'tool_run' }, { executionMode: 'agent_run' }, { executionMode: 'durable_task' },
    { hasAttachments: true }, { explicitMemoryWrite: true },
  ]) expect(permitsAutomaticReprint({ ...base, ...override })).toBe(false);
});
