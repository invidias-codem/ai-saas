jest.mock('next/server', () => ({ NextResponse: class extends Response {
  static json(data: unknown, init?: ResponseInit) { return new Response(JSON.stringify(data), init); }
} }));
jest.mock('@clerk/nextjs/server', () => ({ currentUser: jest.fn().mockResolvedValue({}) }));
jest.mock('@/lib/llm/conversationEngine', () => ({
  ConversationRequestSchema: { safeParse: (data: unknown) => ({ success: true, data }) },
  generateConversationReply: jest.fn().mockImplementation(async () => ({ stream: new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode('reply')); c.close(); } }) })),
}));
jest.mock('@/lib/security/apiAuth', () => ({ requireAuth: jest.fn().mockResolvedValue({ userId: 'test' }), handleAuthError: jest.fn(), getClientIP: () => '127.0.0.1' }));
jest.mock('@/lib/security/rateLimit', () => ({ limitApiEndpoint: jest.fn().mockResolvedValue({ success: true }) }));
jest.mock('@/lib/security/inputValidation', () => ({ promptSchema: { safeParse: () => ({ success: true }) }, validateRequestSize: jest.fn(), ValidationError: class extends Error {} }));
jest.mock('@/lib/ucol/runtimeContextResolver', () => ({ resolveRuntimeContext: jest.fn().mockResolvedValue({ mode: 'fast', ucolContext: { workspaceId: null } }) }));
jest.mock('@/lib/ucol/routing/decision', () => ({ buildInitialRoutingDecision: jest.fn() }));
jest.mock('@/lib/subscription/credits', () => ({ calculateInteractionCost: () => 0, getUserCredits: jest.fn().mockResolvedValue(10) }));
jest.mock('@/lib/entitlements/documents', () => ({ checkDocumentEntitlement: () => ({ allowed: true }) }));
jest.mock('@/lib/ucol/runtimeBridge', () => ({ runRuntimeBridge: jest.fn(async (options) => {
  const result = await options.execute({});
  if (result.failure === 'provider_unavailable') {
    return new Response(JSON.stringify({ error: 'AI provider unavailable' }), { status: 503 });
  }
  return new Response(result.stream);
}) }));
jest.mock('@/lib/logger', () => ({ logger: { warn: jest.fn(), error: jest.fn() } }));
jest.mock('@/lib/supabaseClient', () => ({ supabaseAdmin: null }));
jest.mock('@/lib/subscription/interaction-tracker', () => ({ trackFreeInteraction: jest.fn().mockResolvedValue({ shouldNudge: false }) }));
jest.mock('@/lib/telemetry', () => ({ logEvent: jest.fn() }));

import { POST } from '@/app/api/chat/route';
import { requireAuth } from '@/lib/security/apiAuth';
import { generateConversationReply } from '@/lib/llm/conversationEngine';
import { trackFreeInteraction } from '@/lib/subscription/interaction-tracker';
import { runRuntimeBridge } from '@/lib/ucol/runtimeBridge';
import { buildInitialRoutingDecision } from '@/lib/ucol/routing/decision';
import { resolveRuntimeContext } from '@/lib/ucol/runtimeContextResolver';
import { AuthorizedConversation } from '@/lib/ucol/routing/authorizedConversation';
import { REPRINT_HEADER, REPRINT_PROTOCOL } from '@/lib/ucol/reprintProtocol';
import type { UcolRoutingDecision, UcolExecutionMode } from '@/lib/ucol/routing/types';

function routingFixture(mode: UcolExecutionMode = 'respond'): UcolRoutingDecision {
  return {
    requestId: 'fixture-request',
    intent: { category: 'general_chat', confidence: 1 },
    capabilityRequirements: [],
    memoryPlan: {
      readScopes: ['conversation'], retrievalMode: 'light',
      usePreparedContext: true, useGraphRecall: false, useRecentTaskState: false,
    },
    executionPlan: {
      mode, syncOrAsync: 'sync', requiresUserConfirmation: false,
      createArtifact: false, createTaskRecord: false,
    },
    providerPlan: { selectionStrategy: 'single_model', preferredModelRefs: [] },
    toolPlan: { allowed: false, candidateTools: [] },
    writebackPlan: { memoryWrites: [], taskUpdate: 'none', telemetryRequired: true },
    debug: { rationale: [] },
  };
}

const request = (options: { authorized?: boolean; negotiated?: boolean } = {}) => {
  const raw = new Request('https://lattice.test/api/chat', {
    method: 'POST',
    headers: options.negotiated ? { [REPRINT_HEADER]: REPRINT_PROTOCOL } : undefined,
    body: JSON.stringify({ prompt: 'hello', ...(options.authorized || options.negotiated ? { conversationId: 'test-conversation' } : {}) }),
  });
  return options.authorized ? new AuthorizedConversation(raw, {
    owner: 'test', conversationId: 'test-conversation', workspaceId: 'test-workspace', profileId: null,
  }) : raw;
};

describe('chat route deadline wiring', () => {
  const savedReprintFlag = process.env.WEAVER_AUTOMATIC_REPRINT_ENABLED;
  beforeEach(() => {
    jest.useFakeTimers();
    jest.clearAllMocks();
    process.env.WEAVER_AUTOMATIC_REPRINT_ENABLED = 'false';
    (buildInitialRoutingDecision as jest.Mock).mockReturnValue(routingFixture());
  });
  afterEach(() => {
    if (savedReprintFlag === undefined) delete process.env.WEAVER_AUTOMATIC_REPRINT_ENABLED;
    else process.env.WEAVER_AUTOMATIC_REPRINT_ENABLED = savedReprintFlag;
    jest.useRealTimers();
  });

  test('returns a controlled 504 if authentication stalls past the shared deadline', async () => {
    (requireAuth as jest.Mock).mockImplementationOnce(() => new Promise(() => {}));
    const pending = POST(request());
    await jest.advanceTimersByTimeAsync(270_001);
    const response = await pending;
    expect(response.status).toBe(504);
    expect((await response.json()).error).toBe('Request timed out');
    expect(generateConversationReply).not.toHaveBeenCalled();
    expect(jest.getTimerCount()).toBe(0);
  });

  test('passes the shared signal and request ID to inference; optional tracking cannot hold the response', async () => {
    (trackFreeInteraction as jest.Mock).mockImplementationOnce(() => new Promise(() => {}));
    const pending = POST(request());
    await jest.advanceTimersByTimeAsync(1_001);
    const response = await pending;
    expect(await response.text()).toBe('reply');
    const options = (generateConversationReply as jest.Mock).mock.calls[0][1];
    expect(options.signal).toBeInstanceOf(AbortSignal);
    expect(options.requestId).toBe(response.headers.get('X-Lattice-Request-Id'));
    expect(jest.getTimerCount()).toBe(0);
  });

  test('provider exhaustion is passed as a failure and does not count as a free interaction', async () => {
    (generateConversationReply as jest.Mock).mockResolvedValueOnce({
      stream: new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode('provider diagnostic')); c.close(); } }),
      debug: { error: 'all_providers_exhausted' },
    });
    const response = await POST(request());
    expect(response.status).toBe(503);
    expect((await response.json()).error).toBe('AI provider unavailable');
    expect(runRuntimeBridge).toHaveBeenCalledTimes(1);
    expect(trackFreeInteraction).not.toHaveBeenCalled();
    expect(jest.getTimerCount()).toBe(0);
  });

  test('a stalled response body gets an interruption marker and upstream cancellation', async () => {
    const cancel = jest.fn();
    (generateConversationReply as jest.Mock).mockResolvedValueOnce({ stream: new ReadableStream({ cancel }) });
    const response = await POST(request());
    const text = response.text();
    await jest.advanceTimersByTimeAsync(270_001);
    expect(await text).toContain('__PROVIDER_ERROR_EVENT__');
    expect(cancel).toHaveBeenCalledTimes(1);
    expect((generateConversationReply as jest.Mock).mock.calls[0][1].signal.aborted).toBe(true);
    expect(jest.getTimerCount()).toBe(0);
  });

  test('legacy chat still completes with missing execution metadata when reprinting is disabled', async () => {
    // Preserve the exact incomplete routing object that previously caused HTTP 500.
    (buildInitialRoutingDecision as jest.Mock).mockReturnValueOnce({});
    const response = await POST(request());
    expect(response.status).toBe(200);
    expect(await response.text()).toBe('reply');
    expect(generateConversationReply).toHaveBeenCalledTimes(1);
    expect((generateConversationReply as jest.Mock).mock.calls[0][1].allowAutomaticReprint).toBe(false);
    expect((runRuntimeBridge as jest.Mock).mock.calls[0][0].automaticReprint).toBeUndefined();
    expect(jest.getTimerCount()).toBe(0);
  });

  test.each([
    { label: 'missing plan with flag on', enabled: true, authorized: true, negotiated: true, plan: undefined, expected: false },
    { label: 'feature disabled', enabled: false, authorized: true, negotiated: true, plan: 'respond', expected: false },
    { label: 'untrusted negotiation header', enabled: true, authorized: false, negotiated: true, plan: 'respond', expected: false },
    { label: 'legacy client without negotiation', enabled: true, authorized: true, negotiated: false, plan: 'respond', expected: false },
    { label: 'agentic plan', enabled: true, authorized: true, negotiated: true, plan: 'agent_run', expected: false },
    { label: 'tool execution plan', enabled: true, authorized: true, negotiated: true, plan: 'tool_run', expected: false },
    { label: 'durable task plan', enabled: true, authorized: true, negotiated: true, plan: 'durable_task', expected: false },
    { label: 'authorized prepared text', enabled: true, authorized: true, negotiated: true, plan: 'respond', expected: true },
    { label: 'authorized prepared retrieval', enabled: true, authorized: true, negotiated: true, plan: 'retrieve_then_respond', expected: true },
  ] as const)('reprint eligibility through the chat route: $label', async ({ enabled, authorized, negotiated, plan, expected }) => {
    process.env.WEAVER_AUTOMATIC_REPRINT_ENABLED = String(enabled);
    const fixture = routingFixture(plan ?? 'respond');
    (buildInitialRoutingDecision as jest.Mock).mockReturnValueOnce(plan === undefined
      ? { ...fixture, executionPlan: undefined } : fixture);
    if (authorized) {
      (resolveRuntimeContext as jest.Mock).mockResolvedValueOnce({
        mode: 'fast', ucolContext: { workspaceId: 'test-workspace' },
      });
    }

    const response = await POST(request({ authorized, negotiated }));
    expect(response.status).toBe(200);
    expect(await response.text()).toBe('reply');
    expect(generateConversationReply).toHaveBeenCalledTimes(1);
    expect(runRuntimeBridge).toHaveBeenCalledTimes(1);
    const inferenceOptions = (generateConversationReply as jest.Mock).mock.calls[0][1];
    const bridgeOptions = (runRuntimeBridge as jest.Mock).mock.calls[0][0];
    expect(inferenceOptions.allowAutomaticReprint).toBe(expected);
    if (expected) {
      expect(bridgeOptions.automaticReprint).toEqual({
        signal: inferenceOptions.signal, retryBefore: expect.any(Number),
      });
    } else {
      expect(bridgeOptions.automaticReprint).toBeUndefined();
    }
    expect(jest.getTimerCount()).toBe(0);
  });
});
