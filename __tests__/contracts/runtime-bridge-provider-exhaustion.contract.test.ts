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
