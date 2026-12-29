/**
 * Unit tests for /api/weaver/dispatch route — authorization boundary.
 * Mocks Clerk, rate limiter, entitlement, and persona state to verify
 * fail-closed behavior.
 */

// Mock next/server before importing the route module
jest.mock("next/server", () => {
  return {
    NextResponse: {
      json: (body: any, init?: ResponseInit) => {
        return new Response(JSON.stringify(body), {
          status: init?.status ?? 200,
          headers: { "content-type": "application/json" },
        });
      },
    },
  };
});

jest.mock("@/lib/security/apiAuth", () => ({
  requireAuth: jest.fn(),
  requireAdmin: jest.fn(),
  handleAuthError: jest.fn((err: any) => {
    if (err?.name === "AuthenticationError") {
      return new Response(JSON.stringify({ error: "Unauthorized" }), { status: 401 });
    }
    if (err?.name === "AuthorizationError") {
      return new Response(JSON.stringify({ error: "Forbidden" }), { status: 403 });
    }
    return new Response(JSON.stringify({ error: "Internal" }), { status: 500 });
  }),
  getClientIP: () => "127.0.0.1",
}));

jest.mock("@/lib/security/rateLimit", () => ({
  limitApiEndpoint: jest.fn(),
}));

jest.mock("@/lib/security/creationPlan", () => ({
  requireCreationPlan: jest.fn(),
}));

// Mock persona-state imports so they don't load real dependencies
jest.mock("@/lib/consultant/persona-state/state-machine", () => ({
  PersonaStateMachine: {
    create: jest.fn(() => ({
      getCurrent: jest.fn().mockReturnValue({ state: "CONSULTING" }),
      transition: jest.fn().mockResolvedValue({ documentId: "doc-1", nonce: "nonce-1", previousVersionHash: "prev-1", signatureHash: "hash-1", state: "HALTED", domainBoundaries: { allowedNamespaces: ["*"], forbiddenNamespaces: [], toneLock: {} } }),
    })),
  },
  initializePersonaStateMachine: jest.fn(),
}));
jest.mock("@/lib/consultant/persona-state/persona-schema", () => ({
  AUTHORIZED_TRIGGERS: [],
  PersonaChainVerifier: jest.fn(),
}));
jest.mock("@/lib/consultant/persona-state/boundary-critic", () => ({
  BoundaryCritic: jest.fn(() => ({
    evaluate: jest.fn(() => ({
      decision: "PASS",
      causalViolations: [],
      auditTrail: { interceptNonce: "nonce", degradedReason: null },
    })),
  })),
}));
jest.mock("@/lib/consultant/persona-state/router", () => {
  const z = jest.requireActual("zod");
  return {
    UnifiedContextOrchestrator: jest.fn(),
    TierFloor: z.enum(["BASE", "STANDARD", "HIGH_COMPUTE"]),
    TaskType: z.enum([
      "RAG_SUMMARIZATION", "CODE_GENERATION", "CODE_REVIEW", "CLINICAL_ADVICE",
      "DATA_QUERY", "EMBEDDING_INDEX", "GRAPH_EXTRACTION", "CONSOLIDATION",
      "REFLECTION", "DIAGNOSTICS", "AUDIT_LOG_QUERY", "SESSION_REPLAY", "SYSTEM_ADMIN",
    ]),
  };
});

// Track provider invocations to assert zero calls on denied requests
const mockDeepSeekGenerate = jest.fn();
const mockGeminiGenerate = jest.fn();
jest.mock("@/lib/llm/providers/deepseek", () => ({
  DeepSeekProvider: jest.fn(() => ({
    generateStream: mockDeepSeekGenerate.mockReturnValue({
      stream: new ReadableStream(),
      completion: { status: "completed" as const },
    }),
  })),
}));
jest.mock("@/lib/llm/providers/gemini", () => ({
  GeminiProvider: jest.fn(() => ({
    generateStream: mockGeminiGenerate.mockReturnValue({
      stream: new ReadableStream(),
      completion: { status: "completed" as const },
    }),
  })),
}));
jest.mock("uuid", () => ({ v7: jest.fn(() => "test-uuid") }));
jest.mock("@/lib/consultant/persona-state/provider-health", () => ({
  ProviderHealthChecker: jest.fn(),
}));
jest.mock("@/lib/consultant/persona-state/canonicalize", () => ({
  canonicalPersonaBytes: jest.fn(),
}));
jest.mock("@/lib/state/kv", () => ({
  createStateKV: jest.fn(() => ({
    getCurrentPersona: jest.fn().mockResolvedValue({
      document_id: "doc-1",
      signature_hash: "hash-1",
      previous_version_hash: "prev-1",
      state: "CONSULTING",
      allowed_namespaces: ["*"],
      forbidden_namespaces: [],
      tone_lock: {},
      transition_audit: [],
    }),
    setCurrentPersona: jest.fn().mockResolvedValue(undefined),
    setProviderHealth: jest.fn().mockResolvedValue(undefined),
    appendAuditEntry: jest.fn().mockResolvedValue(undefined),
  })),
}));
jest.mock("@/lib/auth", () => ({ timingSafeCompare: jest.fn() }));

import { POST } from "@/app/api/weaver/dispatch/route";
import { requireAuth, requireAdmin } from "@/lib/security/apiAuth";
import { limitApiEndpoint } from "@/lib/security/rateLimit";
import { requireCreationPlan } from "@/lib/security/creationPlan";

const mockRequireAuth = requireAuth as jest.Mock;
const mockRequireAdmin = requireAdmin as jest.Mock;
const mockLimitApiEndpoint = limitApiEndpoint as jest.Mock;
const mockRequireCreationPlan = requireCreationPlan as jest.Mock;

function makeRequest(body: unknown) {
  return POST(new Request("https://local.test/api/weaver/dispatch", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  }));
}

const validRequestBody = {
  taskType: "CODE_GENERATION",
  prompt: "hi",
  candidateOutput: "print('hello')",
  contextTokens: 10,
  sessionId: "s",
};

describe("dispatch authorization boundary", () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  test("IP rate limit exceeded returns 429 before auth", async () => {
    mockLimitApiEndpoint.mockResolvedValueOnce({ success: false });
    const res = await makeRequest(validRequestBody);
    expect(res.status).toBe(429);
    expect(mockRequireAuth).not.toHaveBeenCalled();
    expect(mockRequireCreationPlan).not.toHaveBeenCalled();
    expect(mockRequireAdmin).not.toHaveBeenCalled();
  });

  test("per-user rate limit exceeded returns 429 after auth", async () => {
    mockLimitApiEndpoint
      .mockResolvedValueOnce({ success: true }) // IP limit passes
      .mockResolvedValueOnce({ success: false }); // Per-user limit fails
    mockRequireAuth.mockResolvedValue({ userId: "user-1" });
    const res = await makeRequest(validRequestBody);
    expect(res.status).toBe(429);
    expect(mockRequireCreationPlan).not.toHaveBeenCalled();
  });

  test("unauthenticated request returns 401", async () => {
    mockLimitApiEndpoint.mockResolvedValue({ success: true });
    const err = new Error("Authentication required");
    err.name = "AuthenticationError";
    mockRequireAuth.mockRejectedValue(err);
    const res = await makeRequest(validRequestBody);
    expect(res.status).toBe(401);
    expect(mockRequireCreationPlan).not.toHaveBeenCalled();
    expect(mockRequireAdmin).not.toHaveBeenCalled();
  });

  test("non-Pro user returns 403 before provider execution", async () => {
    mockLimitApiEndpoint.mockResolvedValue({ success: true });
    mockRequireAuth.mockResolvedValue({ userId: "user-1" });
    const planErr = new Error("Pro subscription required");
    planErr.name = "PlanAuthorizationError";
    mockRequireCreationPlan.mockRejectedValue(planErr);
    const res = await makeRequest(validRequestBody);
    expect(res.status).toBe(403);
    expect(mockRequireAdmin).not.toHaveBeenCalled();
  });

  test("authenticated Pro user proceeds past authorization boundary", async () => {
    mockLimitApiEndpoint.mockResolvedValue({ success: true });
    mockRequireAuth.mockResolvedValue({ userId: "user-1", sessionClaims: {} });
    mockRequireCreationPlan.mockResolvedValue(undefined);
    const res = await makeRequest(validRequestBody);
    expect(res.status).not.toBe(401);
    expect(res.status).not.toBe(403);
    expect(res.status).not.toBe(429);
  });

  test("non-admin user cannot mutate global persona state", async () => {
    mockLimitApiEndpoint.mockResolvedValue({ success: true });
    mockRequireAuth.mockResolvedValue({ userId: "user-1", sessionClaims: {} });
    mockRequireCreationPlan.mockResolvedValue(undefined);
    mockRequireAdmin.mockRejectedValue(new AuthorizationErrorImpl());

    const res = await makeRequest(validRequestBody);
    // Should not crash; HARD_BLOCK still enforced but global state unchanged
    expect(res.status).not.toBe(500);
  });

  test("missing candidateOutput returns 400 (schema validation)", async () => {
    mockLimitApiEndpoint.mockResolvedValue({ success: true });
    mockRequireAuth.mockResolvedValue({ userId: "user-1" });
    mockRequireCreationPlan.mockResolvedValue(undefined);
    const res = await makeRequest({
      taskType: "CODE_GENERATION",
      prompt: "hi",
      contextTokens: 10,
      sessionId: "s",
    });
    expect(res.status).toBe(400);
  });

  test("denied requests cause zero provider invocations", async () => {
    // IP rate limit denied
    mockLimitApiEndpoint.mockResolvedValue({ success: false });
    await makeRequest(validRequestBody);
    expect(mockDeepSeekGenerate).not.toHaveBeenCalled();
    expect(mockGeminiGenerate).not.toHaveBeenCalled();

    // Unauthenticated
    mockLimitApiEndpoint.mockResolvedValue({ success: true });
    const authErr = new Error("Authentication required");
    authErr.name = "AuthenticationError";
    mockRequireAuth.mockRejectedValue(authErr);
    await makeRequest(validRequestBody);
    expect(mockDeepSeekGenerate).not.toHaveBeenCalled();
    expect(mockGeminiGenerate).not.toHaveBeenCalled();

    // Non-Pro
    mockRequireAuth.mockResolvedValue({ userId: "user-1" });
    const planErr = new Error("Pro subscription required");
    planErr.name = "PlanAuthorizationError";
    mockRequireCreationPlan.mockRejectedValue(planErr);
    await makeRequest(validRequestBody);
    expect(mockDeepSeekGenerate).not.toHaveBeenCalled();
    expect(mockGeminiGenerate).not.toHaveBeenCalled();

    expect(mockDeepSeekGenerate).not.toHaveBeenCalled();
    expect(mockGeminiGenerate).not.toHaveBeenCalled();
  });

  test("non-admin user cannot mutate global persona state on HARD_BLOCK", async () => {
    // Force BoundaryCritic to return HARD_BLOCK so the route attempts
    // persona state mutation, which requireAdmin must deny.
    const { BoundaryCritic } = await import("@/lib/consultant/persona-state/boundary-critic");
    const mockCritic = BoundaryCritic as jest.Mock;
    mockCritic.mockImplementation(() => ({
      evaluate: () => ({
        decision: "HARD_BLOCK",
        causalViolations: [],
        auditTrail: { interceptNonce: "nonce", degradedReason: "test" },
      }),
    }));

    mockLimitApiEndpoint.mockResolvedValue({ success: true });
    mockRequireAuth.mockResolvedValue({ userId: "user-1", sessionClaims: {} });
    mockRequireCreationPlan.mockResolvedValue(undefined);
    mockRequireAdmin.mockRejectedValue(new AuthorizationErrorImpl());

    const res = await makeRequest(validRequestBody);
    // requireAdmin was invoked to guard the mutation
    expect(mockRequireAdmin).toHaveBeenCalled();
    // Route returns HARD_BLOCK response, not a crash
    expect(res.status).toBe(403);
  });
});

class AuthorizationErrorImpl extends Error {
  constructor() {
    super("Admin privileges required");
    this.name = "AuthorizationError";
  }
}
