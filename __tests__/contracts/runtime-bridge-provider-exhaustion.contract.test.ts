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
jest.mock('@/lib/logger', () => ({ logger: { info: jest.fn(), error: jest.fn() } }));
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
import { MiniMaxM1Provider } from '@/lib/llm/providers/minimaxM1';
import { runPostGenerationPipeline } from '@/lib/ucol/postGenerationPipeline';
import { calculateInteractionCost, deductUserCredits, getUserCredits } from '@/lib/subscription/credits';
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
      stream: output('genuine answer'), completion: { status: 'completed' }, modelId: 'fixture-model',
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

describe('default code billing with a limited balance', () => {
  beforeEach(() => jest.clearAllMocks());

  test.each([NaN, Infinity, -1])('rejects invalid balance %s before execution', async balance => {
    jest.mocked(getUserCredits).mockResolvedValueOnce(balance);
    jest.mocked(calculateInteractionCost).mockReturnValueOnce(1);
    const execute = jest.fn(async () => ({ text: 'output', completion: { status: 'completed' as const } }));
    const options = requestOptions(execute);
    delete options.billing;
    const response = await runRuntimeBridge({ ...options, surface: 'code', featureType: 'code' });
    await settleBackground();
    expect(response.status).toBe(402);
    expect(await response.json()).toMatchObject({ remaining: 0 });
    expect(execute).not.toHaveBeenCalled();
    expect(deductUserCredits).not.toHaveBeenCalled();
  });

  test.each([
    { balance: 0, cost: 1, receipt: 'completed', status: 402 },
    { balance: 4, cost: 5, receipt: 'completed', status: 402 },
    { balance: 1, cost: 1, receipt: 'completed', status: 200 },
    { balance: 5, cost: 5, receipt: 'completed', status: 200 },
    { balance: 9, cost: 5, receipt: 'completed', status: 200 },
    { balance: 10, cost: 5, receipt: 'completed', status: 200 },
    { balance: 5, cost: 5, receipt: 'interrupted', status: 502 },
    { balance: 5, cost: 5, receipt: 'pending', status: 502 },
  ] as const)('balance $balance, cost $cost, receipt $receipt', async ({ balance, cost, receipt, status }) => {
    jest.mocked(getUserCredits).mockResolvedValueOnce(balance);
    jest.mocked(calculateInteractionCost).mockReturnValueOnce(cost);
    const execute = jest.fn(async () => ({ text: 'output', completion: { status: receipt } }));
    const options = requestOptions(execute);
    // The code route uses the default balance lookup. The chat fixture overrides it.
    delete options.billing;
    const response = await runRuntimeBridge({ ...options, surface: 'code', featureType: 'code' });
    await settleBackground();

    expect(response.status).toBe(status);
    expect(execute).toHaveBeenCalledTimes(status === 402 ? 0 : 1);
    expect(deductUserCredits).toHaveBeenCalledTimes(status === 200 ? 1 : 0);
    expect(emitInteractionAudit).toHaveBeenCalledTimes(status === 200 ? 1 : 0);
    if (status === 200) {
      expect(deductUserCredits).toHaveBeenCalledWith('synthetic-owner', balance, cost);
    } else if (status === 402) {
      expect(await response.json()).toMatchObject({ remaining: balance });
    }
  });
});

describe('explicit terminal receipts', () => {
  beforeEach(() => jest.clearAllMocks());

  test.each([['stop', 1], [undefined, 0]] as const)(
    'settles the MiniMax reply only with a verified stop (finish_reason=%s)', async (reason, charges) => {
      const env = jest.replaceProperty(process, 'env', { ...process.env, OPENROUTER_API_KEY: 'fixture' });
      const frame = { choices: [{ delta: { content: 'answer' }, finish_reason: reason }] };
      const upstream = jest.spyOn(global, 'fetch').mockResolvedValueOnce(
        new Response('data: ' + JSON.stringify(frame) + '\n\ndata: [DONE]\n\n')
      );
      try {
        const response = await runRuntimeBridge(requestOptions(() => new MiniMaxM1Provider().generateStream([])));
        expect(await response.text()).toContain('answer');
        await settleBackground();
        expect(deductUserCredits).toHaveBeenCalledTimes(charges);
        expect(runPostGenerationPipeline).toHaveBeenCalledTimes(charges);
        expect(emitInteractionAudit).toHaveBeenCalledTimes(charges);
        expect(logRoutingTelemetry).toHaveBeenCalledWith(expect.objectContaining({
          outcome: charges ? 'success' : 'failed',
        }));
      } finally {
        upstream.mockRestore();
        env.restore();
      }
    });

  test('an abort after stream start prevents a later completion from settling', async () => {
    const request = new AbortController();
    const completion: import('@/lib/llm/types').StreamCompletionState = { status: 'pending' };
    let upstream!: ReadableStreamDefaultController<Uint8Array>;
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        upstream = controller;
        controller.enqueue(new TextEncoder().encode('partial'));
      },
    });
    const response = await runRuntimeBridge({
      ...requestOptions(async () => ({ stream, completion })),
      signal: request.signal,
    });
    expect(response.status).toBe(200);
    request.abort();
    completion.status = 'completed';
    upstream.close();
    await response.text();
    await settleBackground();
    expect(deductUserCredits).not.toHaveBeenCalled();
    expect(runPostGenerationPipeline).not.toHaveBeenCalled();
    expect(emitInteractionAudit).not.toHaveBeenCalled();
  });

  test.each(['partial answer', '<thought>private</thought>', '<thinking>private</thinking>'])(
    'does not charge an unverified or invisible stream %s', async text => {
      const res = await runRuntimeBridge(requestOptions(async () => ({
        stream: output(text), completion: text.startsWith('<') ? { status: 'completed' } : undefined,
      })));
      await res.text();
      await settleBackground();
      expect(deductUserCredits).not.toHaveBeenCalled();
      expect(runPostGenerationPipeline).not.toHaveBeenCalled();
    });

  test.each([
    ['answer', undefined, false, 502], ['answer', 'pending', false, 502],
    ['partial', 'interrupted', false, 502], ['  ', 'completed', false, 502],
    ['<thinking>private</thinking>', 'completed', false, 502], ['ok', 'completed', true, 502],
    ['ok', 'completed', false, 200],
  ] as const)('JSON %s, receipt %s, cancelled %s', async (text, status, cancelled, expected) => {
    const res = await runRuntimeBridge({
      ...requestOptions(async () => ({ text, completion: status ? { status } : undefined })),
      signal: cancelled ? AbortSignal.abort() : undefined, surface: 'code', featureType: 'code',
    });
    await settleBackground();
    expect(res.status).toBe(expected);
    expect(deductUserCredits).toHaveBeenCalledTimes(expected === 200 ? 1 : 0);
    expect(emitInteractionAudit).toHaveBeenCalledTimes(expected === 200 ? 1 : 0);
  });
});
