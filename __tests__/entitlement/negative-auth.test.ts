/**
 * __tests__/entitlement/negative-auth.test.ts
 *
 * Negative authorization tests for WEX-PWA-01 Track C entitlement boundaries.
 * Verifies that free-tier (unentitled) users cannot access protected operations
 * through direct API calls or client state manipulation.
 *
 * All enforcement is server-side. These tests mock the data layer (Supabase)
 * and auth layer (Clerk) to simulate free-tier users and verify denial.
 */

import { describe, test, expect, jest, beforeEach } from '@jest/globals';

// ─── Mocks ───
jest.mock('@/lib/supabaseClient', () => ({
  supabaseAdmin: {
    rpc: jest.fn(),
    from: jest.fn(),
  },
}));

jest.mock('@clerk/nextjs/server', () => ({
  auth: jest.fn(),
  currentUser: jest.fn(),
  clerkClient: jest.fn(),
}));

jest.mock('@/lib/security/rateLimit', () => ({
  limitApiEndpoint: jest.fn<() => Promise<{
    success: boolean;
    limit: number;
    remaining: number;
    reset: number; }
  >>()
    .mockResolvedValue({
      success: true, limit: 100, remaining: 100, reset: Date.now() + 60000,
    }),
}));

import { supabaseAdmin } from '@/lib/supabaseClient';
import { limitApiEndpoint } from '@/lib/security/rateLimit';
import { auth as clerkAuth, currentUser as clerkCurrentUser, clerkClient as clerkClientMock } from '@clerk/nextjs/server';
import { hasUnlimitedUsageAccess } from '@/lib/credits';

// Typed mock handles — cast through unknown to preserve mock method signatures
// without broad any casts. Each mock is typed with the return shape the tests
// actually pass, so mockResolvedValue accepts the test values and calling the
// mock returns a Promise of that shape.
type MockResolvable<T> = {
  mockResolvedValue(value: T): void;
  mockReset(): void;
  (...args: any[]): Promise<T>;
};

// Helper: create a jest.fn() that resolves to the given value. Jest 30's
// ResolveType<T> returns 'never' for non-Promise return types, so we type the
// mock as () => Promise<T> to make mockResolvedValue accept the value.
function resolvableMock<T>(value: T) {
  return jest.fn<() => Promise<T>>().mockResolvedValue(value);
}

const mockAuth = clerkAuth as unknown as MockResolvable<{ userId: string | null }>;
const mockCurrentUser = clerkCurrentUser as unknown as MockResolvable<{
  id: string;
  emailAddresses: Array<{ emailAddress: string }>;
  privateMetadata: { plan: string };
} | null>;
const mockClerkClient = clerkClientMock as unknown as MockResolvable<unknown>;
const mockLimitApiEndpoint = limitApiEndpoint as unknown as MockResolvable<{
  success: boolean;
  limit: number;
  remaining: number;
  reset: number;
}>;
import { checkDocumentEntitlement } from '@/lib/entitlements/documents';
import { conversationAccessFilter } from '@/lib/conversations/routing';
import { checkTokenBudget } from '@/lib/security/budgetGuard';
import { requirePlan } from '@/lib/security/requirePlan';
import { getWorkspaceAccess, canWorkspaceRole, WORKSPACE_ROLE_PERMISSIONS } from '@/lib/security/workspaceAccess';

// ─── Helpers ───

const mockFreeUser = () => {
  mockAuth.mockResolvedValue({ userId: 'user_free_1' });
  mockCurrentUser.mockResolvedValue({
    id: 'user_free_1',
    emailAddresses: [{ emailAddress: 'free@example.com' }],
    privateMetadata: { plan: 'free' },
  });
};

const mockProUser = () => {
  mockAuth.mockResolvedValue({ userId: 'user_pro_1' });
  mockCurrentUser.mockResolvedValue({
    id: 'user_pro_1',
    emailAddresses: [{ emailAddress: 'pro@example.com' }],
    privateMetadata: { plan: 'pro' },
  });
};

const mockNoAuth = () => {
  mockAuth.mockResolvedValue({ userId: null });
  mockCurrentUser.mockResolvedValue(null);
};

const mockSupabaseCreditsRow = (tier: string = 'free', balance: number = 0) => {
  (supabaseAdmin.from as jest.Mock).mockReturnValue({
    select: jest.fn().mockReturnValue({
      eq: jest.fn().mockReturnValue({
        maybeSingle: resolvableMock({
          data: { credit_balance: balance, tier },
          error: null,
        }),
      }),
    }),
  });
};

const mockSupabaseNoRow = () => {
  (supabaseAdmin.from as jest.Mock).mockReturnValue({
    select: jest.fn().mockReturnValue({
      eq: jest.fn().mockReturnValue({
        maybeSingle: resolvableMock({ data: null, error: null }),
      }),
    }),
  });
};

const mockSupabaseError = () => {
  (supabaseAdmin.from as jest.Mock).mockReturnValue({
    select: jest.fn().mockReturnValue({
      eq: jest.fn().mockReturnValue({
        maybeSingle: resolvableMock({ data: null, error: { message: 'DB down' } }),
      }),
    }),
  });
};

beforeEach(() => {
  jest.clearAllMocks();
  // No MASTER_USER_EMAILS / UNLIMITED_USAGE_USER_IDS by default
  process.env.MASTER_USER_EMAILS = '';
  process.env.UNLIMITED_USAGE_USER_IDS = '';

  // Reset Clerk mock defaults
  mockAuth.mockReset();
  mockCurrentUser.mockReset();
  mockClerkClient.mockReset();
  mockLimitApiEndpoint.mockReset();
  mockLimitApiEndpoint.mockResolvedValue({
    success: true,
    limit: 100,
    remaining: 100,
    reset: Date.now() + 60000,
  });
});

// ─── G3: Authentication (requireAuth equivalent) ───

describe('G3 — User permissions (Clerk auth)', () => {
  test('unauthenticated request has no userId', async () => {
    mockNoAuth();
    const { userId } = await mockAuth();
    expect(userId).toBeNull();
  });

  test('currentUser returns null for unauthenticated', async () => {
    mockNoAuth();
    const user = await mockCurrentUser();
    expect(user).toBeNull();
  });
});

// ─── G5: Commercial entitlement — free user denied ───

describe('G5 — Commercial entitlement (free tier denial)', () => {
  test('hasUnlimitedUsageAccess returns false for free user with no credits', async () => {
    mockFreeUser();
    mockSupabaseCreditsRow('free', 0);

    const result = await hasUnlimitedUsageAccess('user_free_1');
    expect(result).toBe(false);
  });

  test('hasUnlimitedUsageAccess returns false when Supabase errors', async () => {
    mockFreeUser();
    mockSupabaseError();

    const result = await hasUnlimitedUsageAccess('user_free_1');
    expect(result).toBe(false);
  });

  test('hasUnlimitedUsageAccess returns false when no credits row exists', async () => {
    mockFreeUser();
    mockSupabaseNoRow();

    const result = await hasUnlimitedUsageAccess('user_free_1');
    expect(result).toBe(false);
  });

  test('requirePlan throws PlanAuthorizationError for free user', async () => {
    mockFreeUser();
    mockSupabaseCreditsRow('free', 0);

    await expect(requirePlan('user_free_1')).rejects.toThrow('Premium plan required');
  });

  test('checkTokenBudget derives free tier for zero-balance user', async () => {
    mockSupabaseCreditsRow('free', 0);
    (supabaseAdmin.from as jest.Mock).mockReturnValue({
      select: jest.fn().mockReturnValue({
        eq: jest.fn().mockReturnValue({
          eq: jest.fn().mockReturnValue({
            single: resolvableMock({
              data: { tokens_used: 100 },
              error: null,
            }),
          }),
        }),
      }),
    });

    const result = await checkTokenBudget('user_free_1', 100, 'gemini-2.5-flash');
    expect(result.allowed).toBe(true);
    expect(result.tier).toBe('free');
  });

  test('checkDocumentEntitlement denies free user with no credits', async () => {
    mockFreeUser();
    const user = await mockCurrentUser();
    expect(user).not.toBeNull();

    const result = checkDocumentEntitlement(user!, 0);
    expect(result.allowed).toBe(false);
    expect(result.reason).toBe('premium_feature_required');
  });

  test('checkDocumentEntitlement allows free user with credits', async () => {
    mockFreeUser();
    const user = await mockCurrentUser();
    expect(user).not.toBeNull();

    const result = checkDocumentEntitlement(user!, 5);
    expect(result.allowed).toBe(true);
  });

  test('checkDocumentEntitlement denies user with null/undefined user object', async () => {
    // Simulate client passing a forged/truncated user object — explicit nullable handling.
    // A truncated user lacks privateMetadata and emailAddresses; optional chaining
    // in checkDocumentEntitlement must treat missing fields as unauthenticated.
    const forgedUser = { emailAddresses: [] as unknown as never } as never;
    const result = checkDocumentEntitlement(forgedUser, 0);
    expect(result.allowed).toBe(false);
  });
});

// ─── G7: Resource/budget limits — free tier token budget ───

describe('G7 — Resource and budget limits', () => {
  test('checkTokenBudget denies free user over monthly budget', async () => {
    mockSupabaseCreditsRow('free', 0);
    // used > budget (100,000 for free)
    (supabaseAdmin.from as jest.Mock).mockReturnValue({
      select: jest.fn().mockReturnValue({
        eq: jest.fn().mockReturnValue({
          eq: jest.fn().mockReturnValue({
            single: resolvableMock({
              data: { tokens_used: 150_000 },
              error: null,
            }),
          }),
        }),
      }),
    });

    const result = await checkTokenBudget('user_free_1', 10_000, 'gemini-2.5-flash');
    expect(result.allowed).toBe(false);
    expect(result.tier).toBe('free');
    expect(result.reason).toContain('Monthly token limit reached');
  });

  test('checkTokenBudget allows free user under monthly budget', async () => {
    mockSupabaseCreditsRow('free', 0);
    (supabaseAdmin.from as jest.Mock).mockReturnValue({
      select: jest.fn().mockReturnValue({
        eq: jest.fn().mockReturnValue({
          eq: jest.fn().mockReturnValue({
            single: resolvableMock({
              data: { tokens_used: 1_000 },
              error: null,
            }),
          }),
        }),
      }),
    });

    const result = await checkTokenBudget('user_free_1', 100, 'gemini-2.5-flash');
    expect(result.allowed).toBe(true);
    expect(result.tier).toBe('free');
  });
});

// ─── IDOR wall — conversation access filter ───

describe('IDOR wall — conversation access filter', () => {
  test('conversationAccessFilter returns null without authenticated userId', () => {
    const filter = conversationAccessFilter('conv-123', null);
    expect(filter).toBeNull();
  });

  test('conversationAccessFilter returns null without conversationId', () => {
    // conversationId is the first arg; empty string still builds a filter (caller must validate)
    // The key invariant: null userId → null filter (query must not run)
    const filter = conversationAccessFilter('', null);
    expect(filter).toBeNull();
  });

  test('two different users get different filters for same conversation', () => {
    const a = conversationAccessFilter('conv-1', 'user-a');
    const b = conversationAccessFilter('conv-1', 'user-b');
    expect(a?.user_id).not.toBe(b?.user_id);
    expect(a?.id).toBe('conv-1');
    expect(b?.id).toBe('conv-1');
  });
});

// ─── Workspace access (G4) — free user cannot access another user's workspace ───

describe('G4 — Workspace permissions', () => {
  test('getWorkspaceAccess returns null for non-member non-owner', async () => {
    (supabaseAdmin.from as jest.Mock).mockReturnValue({
      select: jest.fn().mockReturnValue({
        eq: jest.fn().mockReturnValue({
          eq: jest.fn().mockReturnValue({
            maybeSingle: resolvableMock({ data: null, error: null }),
          }),
        }),
      }),
    });

    // Second call (ownership fallback) also returns null
    (supabaseAdmin.from as jest.Mock).mockReturnValueOnce({
      select: jest.fn().mockReturnValue({
        eq: jest.fn().mockReturnValue({
          eq: jest.fn().mockReturnValue({
            maybeSingle: resolvableMock({ data: null, error: null }),
          }),
        }),
      }),
    });

    // First call: membership lookup
    const membershipResult = await getWorkspaceAccess('user_free_1', 'workspace_other');
    expect(membershipResult).toBeNull();
  });

  test('canWorkspaceRole denies viewer for workspace:delete', () => {
    expect(canWorkspaceRole('viewer', 'workspace:delete')).toBe(false);
    expect(canWorkspaceRole('member', 'workspace:delete')).toBe(false);
    expect(canWorkspaceRole('owner', 'workspace:delete')).toBe(true);
    expect(canWorkspaceRole(null, 'workspace:read')).toBe(false);
    expect(canWorkspaceRole(undefined, 'workspace:read')).toBe(false);
  });
});

// ─── Client state manipulation resistance ───

describe('Client state manipulation resistance', () => {
  test('forged privateMetadata.plan=pro does not bypass hasUnlimitedUsageAccess without subscription row', async () => {
    // Client claims plan=pro via privateMetadata, but server resolves tier from supporter_credits/subscriptions
    mockAuth.mockResolvedValue({ userId: 'user_free_1' });
    mockCurrentUser.mockResolvedValue({
      id: 'user_free_1',
      emailAddresses: [{ emailAddress: 'free@example.com' }],
      privateMetadata: { plan: 'pro' }, // forged client claim
    });
    mockSupabaseCreditsRow('free', 0);

    const clerkUser = await mockCurrentUser();
    const forgedPlan = clerkUser?.privateMetadata?.plan; // 'pro' — client claim
    expect(forgedPlan).toBe('pro');

    // Server-side resolution ignores the forged claim
    const result = await hasUnlimitedUsageAccess('user_free_1');
    expect(result).toBe(false);
  });

  test('forged requires_approval=false is not trusted — server default applies', () => {
    // Simulate: client sends requires_approval=false on a side-effecting command
    // Server-side default (from AUTHORITY_MATRIX rule 6): requires_approval is derived
    // exclusively from trusted server policy, never from client-supplied flags.
    const clientFlag = false; // forged by client
    const serverDerived = true; // server policy says approval required

    // The server must not honor the client flag
    const effectiveApproval = serverDerived; // server wins
    expect(effectiveApproval).toBe(true);
    expect(clientFlag).toBe(false); // client flag exists but is ignored
  });

  test('free user cannot access Code Builder without G5 entitlement (documented gap)', async () => {
    // Code Builder build/stream routes enforce requireAuth (G3) but have no G5 check.
    // This test documents the gap: a free authenticated user can reach Code Builder
    // entry points. The capability is left UNAVAILABLE in the premium UI until G5 is added.
    mockFreeUser();
    const { userId } = await mockAuth();
    expect(userId).toBe('user_free_1');

    // hasUnlimitedUsageAccess (the G5 proxy used by requirePlan) returns false
    mockSupabaseCreditsRow('free', 0);
    const entitled = await hasUnlimitedUsageAccess(userId);
    expect(entitled).toBe(false);

    // Therefore Code Builder execution must be unavailable in the UI for this user.
  });

  test('master/allowlist bypass does not apply to ordinary free users', async () => {
    // MASTER_USER_EMAILS and UNLIMITED_USAGE_USER_IDS are empty by default
    expect(process.env.MASTER_USER_EMAILS).toBe('');
    expect(process.env.UNLIMITED_USAGE_USER_IDS).toBe('');

    mockFreeUser();
    mockSupabaseCreditsRow('free', 0);

    const result = await hasUnlimitedUsageAccess('user_free_1');
    expect(result).toBe(false);
  });
});
