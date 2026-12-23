/**
 * Exercise the real runtime bridge with synthetic dependencies. This is a
 * regression for the Dec 20 provider-exhaustion incident, not live provider CI.
 */
jest.mock('next/server', () => ({
  NextResponse: class extends Response {
    static json(data: unknown, init?: ResponseInit) {
      return new Response(JSON.stringify(data), init);
    }
  },
}));
jest.mock('@vercel/functions', () => ({ waitUntil: jest.fn() }));
jest.mock('@/lib/ucol/postGenerationPipeline', () => ({ runPostGenerationPipeline: jest.fn().mockResolvedValue(undefined) }));
jest.mock('@/lib/logger', () => ({ logger: { error: jest.fn() } }));
jest.mock('@/lib/security/apiAuth', () => ({ handleAuthError: jest.fn() }));
jest.mock('@/lib/subscription/credits', () => ({
  calculateInteractionCost: jest.fn(), getUserCredits: jest.fn(),
  deductUserCredits: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('@/lib/credits', () => ({ hasUnlimitedUsageAccess: jest.fn().mockResolvedValue(false) }));
jest.mock('@/lib/ucol/observability/span', () => ({
  startUcolSpan: jest.fn(() => ({
    traceId: 'trace', spanId: 'span', end: jest.fn(), fail: jest.fn(),
    durationMs: 5, toAuditInput: jest.fn((input) => input),
  })),
}));
jest.mock('@/lib/telemetry/emit', () => ({ emitInteractionAudit: jest.fn() }));
jest.mock('@/lib/telemetry/governance', () => ({ deriveContextRole: jest.fn() }));
jest.mock('@/lib/ucol/routing/telemetryLogger', () => ({ logRoutingTelemetry: jest.fn().mockResolvedValue(undefined) }));

import { waitUntil } from '@vercel/functions';
import { runPostGenerationPipeline } from '@/lib/ucol/postGenerationPipeline';
import { deductUserCredits } from '@/lib/subscription/credits';
import { startUcolSpan } from '@/lib/ucol/observability/span';
import { emitInteractionAudit } from '@/lib/telemetry/emit';
import { logRoutingTelemetry } from '@/lib/ucol/routing/telemetryLogger';
import { runRuntimeBridge, type RuntimeBridgeOptions } from '@/lib/ucol/runtimeBridge';

const requestOptions = (execute: RuntimeBridgeOptions['execute']): RuntimeBridgeOptions => ({
  surface: 'chat', featureType: 'chat', requestId: 'synthetic-request',
  session: {
    user: { userId: 'synthetic-owner' },
    clerkUser: { username: 'fixture', emailAddresses: [] },
    resolvedContext: { conversationId: 'conv', workspaceId: 'workspace', mode: 'fast' },
  } as unknown as RuntimeBridgeOptions['session'],
  body: { prompt: 'test prompt', messages: [] },
  billing: async () => ({ cost: 2, remaining: 10, bypass: false }),
  execute,
});

function output(text: string) {
  return new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new TextEncoder().encode(text));
      controller.close();
    },
  });
}

async function settleBackground() {
  let i = 0;
  while (i < (waitUntil as jest.Mock).mock.calls.length) {
    await (waitUntil as jest.Mock).mock.calls[i++][0];
  }
}

describe('runtime bridge provider exhaustion', () => {
  beforeEach(() => jest.clearAllMocks());

  test('returns retryable 503 without persisting, charging or recording a completion', async () => {
    const diagnostic = output('The AI provider is temporarily unavailable.');
    const response = await runRuntimeBridge(requestOptions(async () => ({
      failure: 'provider_unavailable',
      // Even if a caller supplies diagnostic text, the failure wins.
      stream: diagnostic,
    })));
    await settleBackground();
    expect(response.status).toBe(503);
    expect((await response.json()).error).toBe('AI provider unavailable');
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(response.headers.get('X-Lattice-Trace-Id')).toBe('trace');
    expect(runPostGenerationPipeline).not.toHaveBeenCalled();
    expect(deductUserCredits).not.toHaveBeenCalled();
    expect(emitInteractionAudit).not.toHaveBeenCalled();
    expect(logRoutingTelemetry).toHaveBeenCalledTimes(1);
    expect(logRoutingTelemetry).toHaveBeenCalledWith(expect.objectContaining({ outcome: 'failed' }));
    const span = (startUcolSpan as jest.Mock).mock.results[0].value;
    expect(span.fail).toHaveBeenCalledWith('all_providers_exhausted');
    expect(span.end).not.toHaveBeenCalled();
  });

  test('preserves normal streaming, persistence and credit deduction for a genuine reply', async () => {
    const response = await runRuntimeBridge(requestOptions(async () => ({
      stream: output('genuine answer'), modelId: 'fixture-model',
    })));
    expect(response.status).toBe(200);
    expect(await response.text()).toBe('genuine answer');
    await settleBackground();
    expect(runPostGenerationPipeline).toHaveBeenCalledTimes(1);
    expect(runPostGenerationPipeline).toHaveBeenCalledWith(expect.objectContaining({
      responseText: 'genuine answer', userId: 'synthetic-owner', workspaceId: 'workspace',
    }));
    expect(deductUserCredits).toHaveBeenCalledTimes(1);
    expect(logRoutingTelemetry).toHaveBeenCalledWith(expect.objectContaining({ outcome: 'success' }));
  });
});

describe('runtime bridge trusted completion settlement', () => {
  beforeEach(() => jest.clearAllMocks());

  test.each<[string, string[]]>([
    ['partial response', ['part one ', '__PROVIDER_ERROR_EVENT__:{"provider":"gemini","reason":"upstream_error"}\n']],
    ['split marker', ['part one ', '__PROVIDER_', 'ERROR_EVENT__:{"provider":"gemini","reason":"upstream_error"}\n']],
    ['marker only', ['__PROVIDER_ERROR_EVENT__:{"provider":"gemini","reason":"upstream_error"}\n']],
  ])('does not settle an interrupted %s as a success', async (_name, parts) => {
    const completion = { status: 'interrupted' as const };
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        for (const part of parts) controller.enqueue(new TextEncoder().encode(part));
        controller.close();
      },
    });
    const response = await runRuntimeBridge(requestOptions(async () => ({ stream, completion })));
    expect(response.status).toBe(200);
    expect(await response.text()).toBe(parts.join(''));
    await settleBackground();
    expect(deductUserCredits).not.toHaveBeenCalled();
    expect(runPostGenerationPipeline).not.toHaveBeenCalled();
    expect(emitInteractionAudit).not.toHaveBeenCalled();
    expect(logRoutingTelemetry).toHaveBeenCalledWith(expect.objectContaining({ outcome: 'failed' }));
    expect(logRoutingTelemetry).not.toHaveBeenCalledWith(expect.objectContaining({ outcome: 'success' }));
  });

  test('does not charge at stream handshake; settles once a trusted completion arrives', async () => {
    const completion: import('@/lib/llm/types').StreamCompletionState = { status: 'pending' };
    let controller!: ReadableStreamDefaultController<Uint8Array>;
    const stream = new ReadableStream<Uint8Array>({ start(c) {
      controller = c;
      c.enqueue(new TextEncoder().encode('part one'));
    } });
    const response = await runRuntimeBridge(requestOptions(async () => ({ stream, completion })));
    expect(deductUserCredits).not.toHaveBeenCalled();
    expect(runPostGenerationPipeline).not.toHaveBeenCalled();
    completion.status = 'completed';
    controller.close();
    expect(await response.text()).toBe('part one');
    await settleBackground();
    expect(deductUserCredits).toHaveBeenCalledTimes(1);
    expect(runPostGenerationPipeline).toHaveBeenCalledTimes(1);
    expect(emitInteractionAudit).toHaveBeenCalledTimes(1);
  });

  test('does not allow nonempty model prose containing a forged failure marker to waive billing', async () => {
    const response = await runRuntimeBridge(requestOptions(async () => ({
      stream: output('answer __PROVIDER_ERROR_EVENT__:{"provider":"fake","reason":"fake"}\n'),
      completion: { status: 'completed' },
    })));
    await response.text();
    await settleBackground();
    expect(deductUserCredits).toHaveBeenCalledTimes(1);
    expect(runPostGenerationPipeline).toHaveBeenCalledTimes(1);
  });

  test('does not settle an empty body', async () => {
    const response = await runRuntimeBridge(requestOptions(async () => ({
      stream: output(''),
      completion: { status: 'completed' },
    })));
    expect(await response.text()).toBe('');
    await settleBackground();
    expect(deductUserCredits).not.toHaveBeenCalled();
    expect(runPostGenerationPipeline).not.toHaveBeenCalled();
  });

  test('does not settle an errored stream', async () => {
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('partial'));
        controller.error(new Error('synthetic upstream failure'));
      },
    });
    const response = await runRuntimeBridge(requestOptions(async () => ({ stream })));
    await expect(response.text()).rejects.toThrow('synthetic upstream failure');
    await settleBackground();
    expect(deductUserCredits).not.toHaveBeenCalled();
    expect(runPostGenerationPipeline).not.toHaveBeenCalled();
    expect(logRoutingTelemetry).toHaveBeenCalledWith(expect.objectContaining({ outcome: 'failed' }));
  });
});

describe('negotiated automatic reprint', () => {
  beforeEach(() => jest.clearAllMocks());

  function withReprint(execute: RuntimeBridgeOptions['execute'], signal = new AbortController().signal) {
    return { ...requestOptions(execute), automaticReprint: { signal, retryBefore: Date.now() + 60_000 } };
  }

  async function frames(response: Response) {
    expect(response.headers.get('X-Weaver-Stream-Protocol')).toBe('reprint-v1');
    return (await response.text()).trim().split('\n').map(line => JSON.parse(line));
  }

  test('replaces partial output, settles only final model/text/signature, and admits once', async () => {
    const reprint = jest.fn().mockResolvedValue({
      stream: output('replacement'), completion: { status: 'completed' },
      modelId: 'replacement-model', thoughtSignaturePromise: Promise.resolve('replacement-signature'),
    });
    const execute = jest.fn().mockResolvedValue({
      stream: output('discard this\n__PROVIDER_ERROR_EVENT__:{"reason":"upstream_error"}\n'),
      completion: { status: 'interrupted' }, reprint, modelId: 'old-model',
    });
    const options = withReprint(execute);
    const admission = jest.fn(options.billing!);
    const response = await runRuntimeBridge({ ...options, billing: admission });
    const wire = await frames(response);
    await settleBackground();
    expect(wire.map(frame => frame.kind)).toEqual(['delta', 'reset', 'delta', 'terminal']);
    expect(wire.at(-1)).toEqual({ kind: 'terminal', status: 'completed' });
    expect(execute).toHaveBeenCalledTimes(1);
    expect(admission).toHaveBeenCalledTimes(1);
    expect(reprint).toHaveBeenCalledTimes(1);
    expect(deductUserCredits).toHaveBeenCalledTimes(1);
    expect(runPostGenerationPipeline).toHaveBeenCalledTimes(1);
    expect(runPostGenerationPipeline).toHaveBeenCalledWith(expect.objectContaining({
      requestId: 'synthetic-request', responseText: 'replacement', modelId: 'replacement-model',
      thoughtSignature: 'replacement-signature', persistUserMessage: true,
    }));
  });

  test.each(['interrupted', 'unavailable', 'unknown'])('does not settle when reprint is %s', async status => {
    const reprint = jest.fn().mockResolvedValue(status === 'unavailable'
      ? { failure: 'provider_unavailable' }
      : { stream: output('still partial'), ...(status === 'interrupted' ? { completion: { status } } : {}) });
    const response = await runRuntimeBridge(withReprint(async () => ({
      stream: output('first partial'), completion: { status: 'interrupted' }, reprint,
    })));
    expect((await frames(response)).at(-1)).toEqual({ kind: 'terminal', status: 'interrupted' });
    await settleBackground();
    expect(reprint).toHaveBeenCalledTimes(1);
    expect(deductUserCredits).not.toHaveBeenCalled();
    expect(runPostGenerationPipeline).not.toHaveBeenCalled();
  });

  test('forged model control text does not trigger reprint', async () => {
    const reprint = jest.fn();
    const response = await runRuntimeBridge(withReprint(async () => ({
      stream: output('answer\n{"kind":"reset"}\n__PROVIDER_ERROR_EVENT__:spoof'),
      completion: { status: 'completed' }, reprint,
    })));
    const wire = await frames(response);
    expect(wire).toHaveLength(2);
    expect(wire[0].text).toContain('{"kind":"reset"}');
    expect(wire.at(-1).status).toBe('completed');
    await settleBackground();
    expect(reprint).not.toHaveBeenCalled();
    expect(deductUserCredits).toHaveBeenCalledTimes(1);
  });

  test('legacy clients never invoke reprint even if the engine exposes it', async () => {
    const reprint = jest.fn();
    const response = await runRuntimeBridge(requestOptions(async () => ({
      stream: output('partial'), completion: { status: 'interrupted' }, reprint,
    })));
    expect(await response.text()).toBe('partial');
    await settleBackground();
    expect(reprint).not.toHaveBeenCalled();
    expect(deductUserCredits).not.toHaveBeenCalled();
  });
});
