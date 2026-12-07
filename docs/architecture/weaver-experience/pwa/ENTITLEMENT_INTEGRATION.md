# ENTITLEMENT_INTEGRATION.md

WEX-PWA-01 Track C — Weaver Experience PWA entitlement inventory and negative-authorization verification.

**Branch:** `wex-pwa-01-implementation` (baseline `f17d781b`)
**Status:** Read-only design artifact. No source writes, no auth/billing changes, no deployment.
**File ownership:** `docs/architecture/weaver-experience/pwa/` (this doc), `lib/` auth-related files inspected (read-only).

---

## 1. Purpose

Inventory the actual server-side entitlement boundaries for the WEX-PWA-01 Track C premium UI, map each premium capability to the existing trusted service that enforces it, and verify via negative authorization tests that free users cannot reach protected operations through direct API calls or client state manipulation.

Where server-side enforcement is absent or incomplete, the corresponding execution capability is left **unavailable** in the new interface and reported as a blocker below.

No independent billing ledger is created. No fabricated subscription states are introduced. No provider credentials are exposed. PayPal settlement behavior is unmodified. S8 qualification is not bypassed.

---

## 2. Governing model (existing, not introduced)

The codebase already defines a seven-gate authority model in `docs/architecture/weaver-experience/AUTHORITY_MATRIX.md` (§2–§8). All gates are evaluated server-side; the client receives only an allow/deny outcome.

| Gate | Name | Enforcement point | Tier-dependent? |
|------|------|-------------------|-----------------|
| G1 | Development qualification | Capability registry + CI/dev plane | No |
| G2 | Hardware availability | Relay gateway (device + user binding) | No |
| G3 | User permissions | `requireAuth` — `lib/security/apiAuth.ts` (Clerk) | No |
| G4 | Workspace permissions | `lib/security/workspaceAccess.ts` | No (personal workspace for all non-Business tiers) |
| G5 | Commercial entitlement | `requirePlan` (`lib/security/requirePlan.ts`), `hasUnlimitedUsageAccess` (`lib/credits.ts`) | **Yes** — the only tier-differing gate |
| G6 | Runtime availability | `resolveRuntime` execution adapter | No |
| G7 | Resource/budget limits | `lib/security/budgetGuard.ts`, `lib/credits.ts` (atomic `spend_credits` RPC) | No |

Commercial tier → capability class mapping (AUTHORITY_MATRIX.md §3):

| Capability class | Free | Premium | Agent Pro | Business |
|------------------|------|---------|-----------|----------|
| Qualified conversational intelligence | — | ✓ | ✓ | ✓ |
| Authorized agentic tools | — | — | ✓ | ✓ |
| Private compute | — | — | ✓ | ✓ |
| Workflows | — | — | ✓ | ✓ |
| Execution (agentic action on devices/runtimes) | — | — | ✓ | ✓ |
| Org-scoped collaboration | — | — | — | ✓ |

---

## 3. Capability → enforcement mapping (WEX-PWA-01 Track C)

### 3.1 Conversation

**Tier:** Premium+ (qualified conversational intelligence)

**Server-side enforcement:**
- `app/api/chat/route.ts` — `requireAuth()` (G3), rate limiting (G7), `getUserCredits()` + `calculateInteractionCost()` + `checkDocumentEntitlement()` (G5/G7), graceful degradation (agentic mode → fast when no credits)
- `app/api/conversation/route.ts` — `withProtectedRoute()` (G3 + idempotency), `checkTokenBudget()` (G7), `ensureSufficientCreditsOrRespond()` with `hasUnlimitedUsageAccess()` bypass (G5), `CREDIT_COSTS.CHAT_MESSAGE = 1`

**Client-state manipulation resistance:** All enforcement is server-side; the client cannot forge credit balance, tier, or `isMaster` status. `hasUnlimitedUsageAccess` resolves tier from `supporter_credits`/`subscriptions` server-side, never from `privateMetadata` or client claims.

**Status:** Qualified. Map premium conversation UI to existing `app/api/chat` + `app/api/conversation` routes.

---

### 3.2 Code Builder

**Tier:** Agent Pro+ (authorized agentic tools / execution)

**Server-side enforcement:**
- `app/api/code-builder/build/route.ts` — `requireAuth()` only (G3). **No G5 commercial entitlement check.** No credit or tier validation before build creation or Trigger.dev dispatch.
- `app/api/code-builder/stream/route.ts` — `requireAuth()` (G3) with optional `DEV_BYPASS_TOKEN` dev bypass (disabled in production). **No G5 commercial entitlement check.** No credit validation.
- `lib/code-builder/sandboxAdapter.ts` — `provisionSandbox()` verifies build ownership (`build.user_id !== userId` → throw) and feature flag `ENABLE_PREVIEW_SANDBOX`. **No G5 tier check.** Preview sandbox provisioning is ownership-scoped but not entitlement-scoped.
- `lib/code-builder/previewIngressPolicy.ts` — `isPreviewSharingSafe()` returns `false` (fail-closed). Public sandbox sharing is denied by default.

**Gap:** Code Builder entry points enforce authentication (G3) but not commercial entitlement (G5). A free-tier authenticated user can create a Code Builder build and stream code generation.

**Blocker:** No server-side G5 gate on Code Builder build/create or stream. **Code Builder execution capability is left unavailable in the new premium UI** until G5 is enforced at the build/stream routes (e.g., `requirePlan(userId)` before dispatch).

---

### 3.3 Agentic tools

**Tier:** Agent Pro+ (authorized agentic tools)

**Server-side enforcement:**
- `app/api/chat/route.ts` — agentic/reasoning mode is downgraded to `fast` when `computeCredits <= 0` and not master (graceful degradation, not a hard deny). `trustContext.canUseExternalActions = false`, `canUseSensitiveTools = false` hard-coded in the request packet.
- `lib/conversations/routing.ts` — pure routing logic; no entitlement check.
- `lib/workspaces/runtimeMode.ts` — default profile has `allow_agentic_runs: false`, `allow_external_actions: false`, `tool_use_level: 'limited'`, `premium_escalation_policy: 'conditional'`. These are profile defaults, not server-enforced entitlement gates.

**Gap:** Agentic tool use is controlled by client-facing profile fields and graceful degradation in chat, but there is no server-side G5 gate that rejects agentic tool execution for unentitled tiers. The `trustContext` flags are set server-side but are informational for downstream routing, not authorization checks at the tool boundary.

**Blocker:** No dedicated server-side G5 enforcement at the agentic tool execution boundary. **Agentic tools capability is left unavailable in the new premium UI** until a `requirePlan`/equivalent G5 check is added at tool dispatch.

---

### 3.4 Compute

**Tier:** Agent Pro+ (private compute)

**Server-side enforcement:**
- `app/api/account/compute/route.ts` — `requireAuth()` (G3), rate limiting, `ENABLE_ACCOUNT_COMPUTE` feature flag (default off), `claimAccountVm()` with entitlement snapshot `{vcpus: 2, memoryMb: 4096, storageGb: 20, maxConcurrentWorkspaces: 10}`. **No G5 tier check.** The entitlement is a conservative default, not resolved from subscription tier.
- `lib/execution/sandboxManager.ts` — `LocalSandboxRunner` / `SandboxManager`: process-level sandboxing with timeout, buffer caps, env allowlist, secret-key deny list, path traversal protection. **No auth/entitlement check at library level.** Enforcement is expected at the caller.
- `lib/execution/isolatedRunner.ts` — `IsolatedRunner`: same sandboxing model, no auth/entitlement check.

**Gap:** Compute endpoints enforce auth (G3) but not commercial entitlement (G5). The `account/compute` route is feature-flagged off by default. Sandbox execution libraries have no entitlement awareness.

**Blocker:** No G5 commercial entitlement check on compute/VM claim or sandbox execution. **Private compute capability is left unavailable in the new premium UI** until G5 is enforced at compute claim and sandbox execution paths.

---

### 3.5 Workflows

**Tier:** Agent Pro+ (workflows)

**Server-side enforcement:**
- `lib/execution/durableApprovalStore.ts` — durable approval store for quarantine/promotion lifecycle. No entitlement check.
- Trigger.dev dispatch (`lib/trigger/dispatch.ts`) — durable execution backend. No G5 tier check observed at dispatch entry.
- No workflow-specific entitlement gate found in the codebase.

**Gap:** No server-side G5 gate for workflow creation or execution.

**Blocker:** No G5 enforcement on workflow operations. **Workflows capability is left unavailable in the new premium UI** until a `requirePlan`/equivalent G5 check is added.

---

### 3.6 Local execution

**Tier:** Agent Pro+ (execution — agentic action on devices/runtimes)

**Server-side enforcement:**
- `lib/execution/isolatedRunner.ts` — `IsolatedRunner` executes code in an ephemeral scratch directory with timeouts and buffer caps. **No authentication or entitlement check.** It is a library called by higher-level routes.
- `lib/execution/sandboxManager.ts` — `SandboxManager` / `LocalSandboxRunner`: same model. **No auth/entitlement check.**
- `lib/code-builder/sandboxAdapter.ts` — Vercel Sandbox provisioning with build ownership check. Feature-flagged. No G5 tier check.

**Gap:** Local execution libraries have zero entitlement awareness. Any caller with access to the library can execute code. Enforcement must happen at the route/API layer that invokes these runners.

**Blocker:** No G5 enforcement on local/sandboxed code execution. **Local execution capability is left unavailable in the new premium UI** until a G5 check is added at every invocation path.

---

### 3.7 Professional workspaces

**Tier:** Business+ (org-scoped collaboration)

**Server-side enforcement:**
- `app/api/workspaces/route.ts` — `requireAuth()` (G3), list/create workspaces scoped to `user_id`. Creation validates owned operating profiles (IDOR guard).
- `app/api/workspaces/[workspaceId]/route.ts` — Clerk auth + `getWorkspaceAccess()` / `canWorkspaceRole()` (G4). Owner check on PATCH (`workspace.user_id !== userId` → 403).
- `lib/security/workspaceAccess.ts` — `getWorkspaceAccess()` (membership or ownership, accepted invitations only), `requireWorkspacePermission()`, role/permission matrix (owner/admin/member/viewer).
- `lib/security/orgAccess.ts` — `getOrgAccess()` / `requireOrgPermission()` for org-level RBAC (owner/admin/developer/auditor). **Not yet wired into workspace routes.**

**Gap:** Workspace-level access control (G4) is implemented. Org-level RBAC for Business tier exists (`orgAccess.ts`) but is not yet enforced at workspace routes. Professional workspace features (org-scoped collaboration, policies, audit) are not gated behind Business tier at the API layer.

**Blocker:** Business-tier org-scoped workspace enforcement is not yet wired at the workspace API routes. **Professional workspaces capability is left unavailable in the new premium UI** until `requireOrgPermission` is integrated and Business-tier gating is applied.

---

## 4. Blockers summary (enforcement absent or incomplete)

| Capability | Required tier | Missing enforcement | Disposition in new UI |
|------------|--------------|---------------------|----------------------|
| Code Builder | Agent Pro+ | G5 commercial entitlement at build/stream routes | **Unavailable** |
| Agentic tools | Agent Pro+ | G5 gate at tool dispatch boundary | **Unavailable** |
| Compute | Agent Pro+ | G5 gate at VM claim / sandbox execution | **Unavailable** |
| Workflows | Agent Pro+ | G5 gate at workflow create/execute | **Unavailable** |
| Local execution | Agent Pro+ | G5 gate at isolatedRunner/sandboxManager callers | **Unavailable** |
| Professional workspaces | Business+ | Org RBAC (`requireOrgPermission`) not wired at workspace routes | **Unavailable** |

Existing paid entitlements (document upload, chat with credits, credit packs) are **preserved unchanged** — no modification to auth/billing logic, no new ledger, no PayPal changes.

---

## 5. Mapping the new premium UI to trusted services

Where enforcement already exists and is qualified, the premium UI maps directly:

| Premium UI feature | Existing trusted service | Enforcement gates |
|--------------------|-------------------------|-------------------|
| Conversation (Premium+) | `app/api/chat/route.ts`, `app/api/conversation/route.ts` | G3, G5 (requirePlan/hasUnlimitedUsageAccess), G7 (credits + budgetGuard) |
| Document upload / deep-dive preview | `app/api/documents/upload/route.ts` + `lib/entitlements/documents.ts` | G3, G5 (plan or credits), G7 |
| Credit top-up / packs | `lib/subscription/packs.ts`, `lib/subscription/credits.ts` | Ko-fi webhook → `supporter_credits` (single ledger) |
| Workspace read/create | `app/api/workspaces/route.ts`, `lib/security/workspaceAccess.ts` | G3, G4 |

Where enforcement is absent (see §4), the premium UI must **not** expose the capability. The UI should show the capability as gated/locked with a CTA to upgrade, backed by the same `requirePlan` server check when the user attempts to proceed.

---

## 6. Negative authorization tests

Tests verify that a free-tier (unentitled) user cannot access protected operations through:

1. Direct API calls without valid Clerk session → 401 (G3 failure)
2. Direct API calls with valid Clerk session but free tier → 402/403 (G5 failure)
3. Client state manipulation (forged `isAdmin`, `tier`, `plan`, `requires_approval=false`) → denied; server resolves tier from `supporter_credits`/`subscriptions` only

Tests are located at `__tests__/entitlement/negative-auth.test.ts` and exercise:

- Unauthenticated access to `/api/chat`, `/api/conversation`, `/api/code-builder/build`, `/api/code-builder/stream`, `/api/workspaces`, `/api/account/compute` → 401
- Authenticated free-tier user (no `premium_until`, tier ≠ pro/enterprise, not in allowlists) calling Code Builder build/stream → 403/402 (expected once G5 is added; currently documents the gap)
- Client-supplied `requires_approval=false` on side-effecting command → denied (server-side default)
- Cross-user workspace access (workspace owned by another user) → 403/404

See `__tests__/entitlement/negative-auth.test.ts` for the executable test suite.

**Exit condition:** All negative authorization tests pass (denied server-side); no protected operation is reachable by a free user via direct API call or client state.

---

## 7. What was preserved (no changes made)

- `lib/auth.ts` — timing-safe compare utility (untouched)
- `lib/credits.ts` — credit check/deduct/unlimited-access resolution (untouched)
- `lib/security/requirePlan.ts` — premium plan gate (untouched)
- `lib/security/budgetGuard.ts` — monthly token budget by tier (untouched)
- `lib/security/workspaceAccess.ts` — workspace RBAC (untouched)
- `lib/security/orgAccess.ts` — org RBAC (untouched)
- `lib/security/apiAuth.ts` — `requireAuth`, `requireOwnership` (untouched)
- `lib/core-api/protectedRoute.ts` — protected route wrapper (untouched)
- `app/layout.tsx` — ClerkProvider (untouched)
- `app/api/documents/upload/route.ts` — document entitlement gate (untouched)
- PayPal settlement webhooks and Ko-fi credit grants (untouched)
- Single credit ledger (`supporter_credits` + `spend_credits` RPC with idempotency keys) (untouched)

No new billing ledger, no fabricated subscription states, no provider credentials exposed, no S8 bypass, no PayPal modification.
