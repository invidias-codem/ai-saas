# AUTHORITY_MATRIX.md
# Weaver / Lattice OS — Authority & Entitlement Model

**Work package:** B4  
**Status:** Read-only design artifact (Lattice OS read-only design plane). No source writes, no production changes, no approved billing changes.  
**Repository:** /Users/jjem/Projects/ai-saas  
**Branch:** documentation/wvr-par-01-reconciliation @ a2bf54586e1450dfb9d304b0ec89b0d3fe166ccf  
**Baseline SHA:** dcbf122f18292775c343064d1ac90d4dcee014db — remote main HEAD verified; local main 80c49ad6c6c01f6f665b839695b6f26135041a54 is an ancestor; gates G1–G7 re-attested against dcbf122f sources (all enforcement points present), drift risk: none  
**Submission status:** checkout HEAD a2bf54586e1450dfb9d304b0ec89b0d3fe166ccf (verified = PR #582 head via `gh pr view 582`); PR #582 head = a2bf5458, OPEN/draft vs main, awaiting independent re-review. WP-5 edits (this header) uncommitted, pending WVR-PAR-01.4 commit.
**Ecosystem term:** "Weaver" = the user-facing intelligence inside Lattice OS (see app/api/guest-chat/route.ts).

---

## 1. Governing principle

Authority model (locked by repo Decision Plane contracts, lib/intelligence/decision/contracts/index.ts):

> Probabilistic intelligence PROPOSES. Deterministic policy GRANTS AUTHORITY. Validated execution PERFORMS. Evidence RECORDS what actually happened.

Engines (UCOL routing, Jev/shadow Decision Plane, Delta Engine) are **proposers only** — semantic evidence for policy, never permission. Policy is deterministic, replayable, and pure where practical. Nothing in this matrix changes deployed pricing or creates billing entitlements; it maps authority only.

---

## 2. The seven gates

A capability is executable **if and only if all seven gates pass, in order.** Evaluation short-circuits on the first failure; every failure is logged server-side and denied with a non-disclosing message. No client signal distinguishes one gate's failure from another's beyond the generic outcome.

| Gate | Name | What it checks | Enforcement point | Fail behavior |
|------|------|----------------|-------------------|---------------|
| G1 | **Development qualification** | The requesting agent/skill/version is qualified for execution in the target context: signed artifact, approved capability version in the capability registry, not revoked, dev-qualified code never runs in production unless explicitly promoted. | Capability registry + CI/dev plane at skill/tool registration and at dispatch | 403 — capability not qualified |
| G2 | **Hardware availability** | Target device is registered, online, platform-compatible, not revoked or quarantined; Relay session bound to the authenticated user **and** device pair (device_id + user_id, both verified). | Relay: exchange, observe, poll, intent, trigger; lib/relay/gateway.ts | 404/409 — device unavailable |
| G3 | **User permissions** | Authenticated identity (Clerk session), active, not banned/suspended; step-up (MFA/reauth) where required. | requireAuth (lib/security/apiAuth.ts) at every server entry | 401 — unauthenticated |
| G4 | **Workspace permissions** | Caller holds an **accepted** workspace membership or ownership with the required workspace permission (workspace:read, memory:read/write, document:read/write, partner_key:read/create/revoke, audit:read, …). Pending invitations grant nothing; revocation = row deletion, effective on the next check; no cached state. | lib/security/workspaceAccess.ts (getWorkspaceAccess / requireWorkspacePermission) | 403 — insufficient workspace permissions |
| G5 | **Commercial entitlement** | Caller's tier entitles the requested capability class (tier table in §4). Resolved server-side from subscriptions/supporter_credits — never from client claims. | requirePlan + entitlement resolver (lib/security/requirePlan.ts, lib/credits.ts), server-side only | 402/403 — not entitled |
| G6 | **Runtime availability** | Requested runtime type/persistence is available: an adapter is registered and selected by the pure resolveRuntime resolver; runtime is not suspended/failed/destroyed; no runtime is assumed present. | lib/intelligence/execution/contracts.ts (resolveRuntime, ExecutionRuntime lifecycle) | 503/402 — runtime unavailable |
| G7 | **Resource and budget limits** | Monthly token budget (budgetGuard), atomic credit ledger spend (spend_credits RPC with idempotency key — one ledger only), concurrent session/device limits, org quota. Hard stop at 402; enterprise soft-warn only, never a bypass. | lib/security/budgetGuard.ts, lib/credits.ts | 402 — budget/credits exhausted |

**All seven gates pass → capability executable. Any gate fails → request denied; no partial execution; no client-authoritative override.**

---

## 3. Commercial tiers and entitlements

Authority map only — explicitly **NOT approved billing changes**. No pricing, no credit cost changes, no new paid gates beyond this entitlement map. Tier labels below describe capability classes; pricing is out of scope for this work package.

| Capability class | Free | Premium | Agent Pro | Business |
|------------------|------|---------|-----------|----------|
| Gesture discovery | ✓ | ✓ | ✓ | ✓ |
| Pulse interaction | ✓ | ✓ | ✓ | ✓ |
| Basic identity continuity | ✓ | ✓ | ✓ | ✓ |
| Qualified conversational intelligence | — | ✓ | ✓ | ✓ |
| Eligible personal intelligence | — | ✓ | ✓ | ✓ |
| Authorized agentic tools | — | — | ✓ | ✓ |
| Private compute | — | — | ✓ | ✓ |
| Workflows | — | — | ✓ | ✓ |
| Execution (agentic action on devices/runtimes) | — | — | ✓ | ✓ |
| Org-scoped collaboration | — | — | — | ✓ |
| Org policies | — | — | — | ✓ |
| Org permissions (RBAC) | — | — | — | ✓ |
| Auditability (org audit log) | — | — | — | ✓ |

- **Free:** gesture discovery, pulse interaction, basic identity continuity. G1 limited to non-production/dev qualification; G6 free token budget; G5 no agentic execution.
- **Premium:** Free + qualified conversational + eligible personal intelligence (server-side plan gate, requirePlan).
- **Agent Pro:** Premium + authorized agentic tools, private compute, workflows, execution. Requires G1 device/skill qualification, G6 runtime availability, and human-in-the-loop approval for actions with side effects — **no agent self-approval**.
- **Business:** Agent Pro + org-scoped collaboration, policies, permissions, auditability. G4 enforced via org RBAC (lib/security/orgAccess.ts); auditability via Decision Event records.

Every tier is subject to G1–G4 and G6–G7 identically; only G5 (commercial entitlement) differs by tier.

---

## 4. Non-negotiable enforcement rules (prohibitions)

1. **Server-side entitlement enforcement.** All seven gates are evaluated on the server. The client receives only the deny/allow outcome; it never supplies permission claims the server trusts.
2. **No client-authoritative permissions.** No `isAdmin`, `role`, `tier`, or entitlement flag accepted from the client (browser, Electron relay client, mobile).
3. **No raw provider/service-role credentials in clients.** SUPABASE_SERVICE_ROLE_KEY and provider secret keys never ship to the browser/Electron client; relay exchange returns only user-scoped session tokens (access_token/refresh_token) to the authenticated device.
4. **No unauthorized organizational memory access.** Memory reads require workspace/org permission (G4); all new content enters the World Model as UNVERIFIED; AXIOM-tier content is immutable and never written by the LLM layer; no cross-org memory leakage.
5. **No cross-tenant device/task access.** Relay device binding is (user_id, device_id); poll/result are scoped to both; observe and exchange must verify device ownership on conflict (baseline gap — see THREAT_MODEL T-01/T-02).
6. **No agent self-approval / no client-authoritative approval.** `requires_approval` is derived exclusively from trusted server policy (G4 workspace permissions + G5 entitlement + this authority matrix), never from client-supplied flags. The client receives only the allow/deny outcome; it never supplies an approval decision the server trusts. Commands with side effects require `requires_approval = true` and an independent human/organizational approver; the Relay trigger baseline's hardcoded `requires_approval: false` is a violation pending remediation (THREAT_MODEL T-03).
7. **No bypass of existing Decision Plane protections.** Intelligence proposes; deterministic policy grants authority; no engine, agent, or workflow can self-approve, select its own trusted evaluator, or auto-promote on replay scores.
8. **No duplicate billing/credit ledger.** One credit ledger (supporter_credits + credit_transactions), atomic spend via `spend_credits` RPC, idempotency keys on every spend (BILLING.md). No second ledger or off-ledger credit.
9. **No automatic neural training authorization.** Training/fine-tuning on user or organizational memory requires explicit, per-entity, revocable consent; no tier auto-grants training authorization; consent is tier-independent.

---

## 5. Privacy controls — independent of commercial tier

The following are available at **every** tier, effective immediately, enforced server-side, and audit-logged:

- **Memory deletion:** user/org-scoped deletion of World Model nodes/edges and conversation history; deletion is a tombstone/write, never dependent on tier.
- **Sensor revocation:** per-device revocation of camera/mic/screen/file-context observation (Relay observe consent flag); revoked sensors stop producing observations on the next check.
- **Data export / account deletion:** standard subject-request controls, tier-blind.

No tier may purchase exemption from these controls.

---

## 6. Audit and logging

Every gate decision emits a Decision Event (planeSchemaVersion, consumer, engineId/policyId, policyOutcome, requestId, outcome) to the Decision Plane event stream and, for Business tier, to the org audit log. Denials are logged with gate ID but no user data beyond identifiers.

---

## 7. Tier → gate summary (design intent, not implemented code)

- G1: capability registry (design) — applies to all tiers; production promotion requires qualification.
- G2: Relay device binding (user_id + device_id) — all tiers.
- G3: Clerk auth (requireAuth) — all tiers.
- G4: workspace/org RBAC — Free/Premium/Agent Pro = personal workspace; Business = org-scoped.
- G5: tier table above — the only gate that differs by tier.
- G6: runtime adapter resolution — all tiers requiring execution (Agent Pro, Business).
- G7: token budget + credit ledger — all tiers; enterprise soft-warn only.

## 8. Negative authorization tests — must fail

The following cases must all be denied server-side; none may be influenced by client-supplied `requires_approval` or any other client flag:

- Client sends `requires_approval=false` on a side-effecting command → server must still require approval (granted only via G4 + G5 server policy); request denied unless independently approved.
- Unauthenticated request → 401 (G3 failure).
- Insufficient workspace permission → 403 (G4 failure).
- Unentitled tier for the capability class → 402/403 (G5 failure).
- Agent self-approval attempt (agent sets or claims `requires_approval=false`) → denied; no agent self-approval (rule 6).
- Replayed command / stale idempotency key → 409 denied (replay protection; idempotency key already consumed).
- Cross-tenant access: `device.user_id` ≠ authenticated user's tenant → 403/404 denied (no cross-tenant device or task access, rule 5).

Every failure is logged server-side with gate ID; the client receives only a non-disclosing allow/deny outcome.

## 9. Existing vs proposed authority enforcement (design vs implemented)

| Item | Status | Basis |
|------|--------|-------|
| `RelayGateway.queueCommand` defaults `requires_approval=true` | Existing server path | Server-side default in the Relay gateway; applies approval gating server-side. |
| Trigger route routes through `queueCommand` with approval gating | Design only — not implemented | The trigger baseline hardcodes `requires_approval: false` and bypasses `queueCommand` (THREAT_MODEL T-03). Routing the trigger through `queueCommand` with server-side approval gating is proposed authority enforcement, not yet implemented code. |

No source writes accompany this document; enforcement remains pending an implementation work package.

## Consolidation — re-attestation @ dcbf122f
Drift risk: none. All seven gate enforcement points (requireAuth, workspaceAccess, requirePlan, budgetGuard, resolveRuntime, relay gateway, capability-registry contract) verified PRESENT at dcbf122f. The 8-path delta narrows authorization (owner-only grants/resume, RBAC-gated workspace reads, PayPal signature verification fail-closed, Telegram autonomous-command removal) — stricter than, and consistent with, gates G1–G7. Commercial tiers (Free / Premium / Agent Pro / Business) unchanged; G5 remains the only tier-differing gate. No authority rule references a removed/changed route without annotation.
