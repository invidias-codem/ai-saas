# THREAT_MODEL.md
# Weaver / Lattice OS — Threat Model (Authority & Entitlement)

**Work package:** B4  
**Status:** Read-only design artifact. Findings are design-level observations from the read-only baseline review; no source was modified.  
**Repository:** /Users/jjem/Projects/ai-saas  
**Branch:** documentation/wvr-par-01-reconciliation @ fcfba5561c3b0d30d04d406dd0b225d3cad1ff83 (parent commit of this revision)  
**Baseline SHA:** dcbf122f18292775c343064d1ac90d4dcee014db — remote main HEAD verified; local main 80c49ad6c6c01f6f665b839695b6f26135041a54 is an ancestor; threat register re-attested against dcbf122f, drift risk: none (T-01/T-02/T-03/T-10 remain open mitigations, unchanged by the delta)  
**Methodology:** STRIDE-style threat register over the unified Weaver ecosystem (Relay device gateway, World Model memory, Delta Engine claim audit, UCOL routing/Decision Plane, execution runtimes, credit ledger).  
**Commercial stance:** no approved billing changes — this model addresses authority, not pricing. 
**Submission status:** committed fcfba5561c3b0d30d04d406dd0b225d3cad1ff83 on documentation/wvr-par-01-reconciliation, pushed to origin; PR #582 head = fcfba556, OPEN/draft vs main, awaiting independent re-review.

---

## 1. Assumptions

- Authentication is Clerk; `requireAuth` (lib/security/apiAuth.ts) is the single entry gate, server-side.
- Supabase: anon key for client sessions, service-role key (supabaseAdmin) server-side only; clients never receive service-role credentials.
- Relay clients (Electron/desktop) authenticate via `/api/relay/exchange` (auth-code exchange) then poll `/api/relay/poll` and report to `/api/relay/result`.
- World Model uses event-sourced projections (wm_nodes_view / wm_edges_view, match_wm_nodes RPC, get_causal_chain RPC); Delta Engine writes OBSOLETED events to wm_events.
- Decision Plane contracts: engines propose, deterministic policy grants authority, execution performs, evidence records.

---

## 2. Threat register

| ID | Threat | Gates violated | Target | Likelihood | Impact | Mitigation (baseline → required) | Residual |
|----|--------|----------------|--------|------------|--------|----------------------------------|----------|
| T-01 | Device-ID collision/hijack: Relay exchange upserts relay_devices on `device_id` conflict **without verifying user_id ownership**, so a guessed device_id can rebind another user's device (exchange/route.ts, `onConflict: 'device_id'`, no ownership check). | G2, G3, G4 | Relay exchange | Medium | High | Baseline: none. Required: on conflict, reject unless existing device.user_id == authenticated user_id; bind session to (user_id, device_id). | Medium until fixed |
| T-02 | Observation injection: Relay observe inserts relay_observations for a deviceId without checking the device belongs to the authenticated user (observe/route.ts). | G2, G3, G4 | Relay observe | Medium | High | Baseline: none. Required: verify device ownership before insert; reject with non-disclosing message. | Medium until fixed |
| T-03 | Agent self-approval: Relay trigger dispatches commands with hardcoded `requires_approval: false` (trigger/route.ts); no human/organizational approver for side-effect actions. | G4 (no agent self-approval rule) | Relay trigger | Medium | High | Baseline: RelayGateway.queueCommand defaults requires_approval=true (server path), but trigger/route.ts bypasses it. Required: trigger must route through queueCommand with approval gating; never hardcode false. OPEN pending fix — the mitigation is design-only, not implemented. | High until fixed |
| T-04 | Test bypass leakage: `MOCK_USER_ID`/`NODE_ENV === test` bypasses Clerk in requireAuth and returns mock commands in poll (apiAuth.ts, poll/route.ts). | G3 | Auth + Relay poll | Low (test-gated) | High | Baseline: bypass restricted to `NODE_ENV === 'test'`. Required: keep test-only; CI must assert production builds never set MOCK_USER_ID. | Low |
| T-05 | Client-held session tokens: exchange returns access_token/refresh_token to the client. Acceptable for user session, but must never include service-role/provider credentials. | G3 | Relay exchange | Low | Medium | Baseline: tokens are user-scoped only; supabaseAdmin never exposed to client. Required: short-lived tokens, rotation, refresh-token reuse detection. | Low |
| T-06 | Unauthorized organizational memory access: reading World Model/org memory without workspace/org permission. | G4 | World Model memory | Medium | High | Baseline: UNVERIFIED default tier, AXIOM immutable, workspaceAccess RBAC. Required: enforce workspace/org permission on every memory read path; no org-scoped memory for Free/Premium personal workspaces. | Low |
| T-07 | Cross-tenant device/task access: poll/result scoped to (user_id, device_id) — correct — but exchange/observe are not (T-01/T-02). | G2, G3, G4 | Relay | Medium | High | Baseline: poll/result correct; exchange/observe gaps. Required: fix T-01/T-02. | Medium until fixed |
| T-08 | Decision Plane bypass: agent/engine self-approves, selects its own evaluator, or auto-promotes on replay scores. | Decision Plane rule | UCOL/Decision Plane | Low | High | Baseline: contracts locked (engines propose, policy grants; engines select from candidates only). Required: enforcement at policy layer, never engine-side. | Low |
| T-09 | Duplicate billing/credit ledger charges: double spend on retry, or a second off-ledger credit. | G7 | Credit ledger | Low | High | Baseline: spend_credits RPC with idempotency key, atomic row lock, single ledger (BILLING.md, lib/credits.ts). Required: keep one ledger; no new credit tables. | Low |
| T-10 | Automatic neural training authorization: training/fine-tuning on user/org memory granted implicitly by tier. | No automatic neural training rule | Training pipeline | Low | High | Baseline: none explicit. Required: explicit per-entity revocable consent; tier-blind; never auto-granted. | Medium until implemented |
| T-11 | Delta Engine mistaken for a sensory prediction engine and used to gate physical actuation or hardware safety decisions. | G2, G6 | Delta Engine | Low | Critical | Baseline: none stated. Required: document (this model, §3) that Delta Engine textual claim audit is NOT a qualified sensory prediction engine; never wire it to actuation. | Low with documentation |

---

## 3. Boundary review

### Relay — /api/relay/exchange, observe, poll, result, intent, trigger

- **exchange (POST):** exchanges Clerk auth code for a session, upserts `relay_devices` keyed on `device_id` only (T-01), returns user-scoped tokens to the Electron client. No entitlement/tier check — device registration is authentication-adjacent, not a capability gate.
- **observe (POST):** requireAuth + rate limit ('mutation'), inserts `relay_observations`; **no device-ownership check** (T-02); stores screen/app/file/network/battery context — sensitive sensor-adjacent data.
- **poll (GET):** requireAuth + rate limit ('query'); fetches `relay_commands` scoped to `user_id` AND `device_id` (correct); marks delivered; contains `MOCK_USER_ID` mock bypass for test (T-04).
- **result (POST):** updates `relay_commands` scoped to `id` + `user_id` (correct); mock skip for test (T-04); no re-validation that the device still exists or is online.
- **intent (POST):** creates `relay_sessions`, calls UCOL `buildInitialRoutingDecision` with `allowedMemoryScopes: ['user', 'conversation']`, `agentMode: 'agentic'`, `preWorkspace: true`; returns taskId; dispatch to agent loop is TODO (not yet wired) — no entitlement check on agentic mode at this boundary (G5/G6 must be applied at dispatch).
- **trigger (POST):** inserts `relay_commands` with `requires_approval: false` and action_type `notify` (T-03); no approval, no capability qualification (G1), no runtime check (G6).

### World Model

- Trust tiers: AXIOM (cryptographically anchored, KMS-signed, immutable, LLM read-only) / CONFIRMED / SUPPORTED / UNVERIFIED (default for all new content). Promotion UNVERIFIED→SUPPORTED→CONFIRMED is Delta Engine only; any tier → UNVERIFIED on contradiction.
- Temporal knowledge nodes with valid_from/valid_until; causal edges with delta payloads (before/after/reason/evidence/score); mutations are append-only OBSOLETED/SUPERSEDES events via the `wm_events` table, guarded by DB trigger `normalize_wm_delta()` (migration 20260829).
- No org/workspace scoping observed on node/edge reads in GraphLookup (`match_wm_nodes` called with `p_user_id: null`) — authorization must be applied at the gateway layer (T-06).

### Delta Engine mutation boundaries

`lib/world-model/delta/DeltaEngine.ts`:
1. Extracts textual claims from AI output (`claimExtractor`).
2. Evaluates each claim against event-sourced graph projections via `graphLookup` (semantic embedding match against `match_wm_nodes`, edges from `wm_edges_view`).
3. Returns verdicts: CONFIRMED / SUPPORTED / UNVERIFIED / CONTRADICTED / MISATTRIBUTED / OUTDATED with `delta_score` (0.0 = perfect → 1.0 = fabricated).
4. On CONTRADICTED, appends an OBSOLETED event to `wm_events` (fire-and-forget, error swallowed) with a strict `DeltaPayload` — **never** mutates `knowledge_nodes.valid_until` directly; DB trigger enforces the delta contract.
5. Fail-safe: on any error returns `[]` and never crashes the response pipeline (conversationEngine.ts wraps it).

**Determination:** the Delta Engine textual claim-audit mechanism is **NOT a qualified sensory prediction engine.** It is a post-hoc epistemic auditor of textual claims: it scores consistency between generated text and a graph of prior knowledge. It ingests no sensors, predicts no physical-world state, grounds no measurements, and has no actuation authority. Its verdicts concern claim truth relative to recorded knowledge, not future sensor readings. It must not be used to gate hardware actions, device actuation, or safety-critical execution (G2/G6 decisions must not depend on Delta Engine output).

---

## 4. Privacy controls (tier-independent)

- Memory deletion: tombstone-based deletion of user/org-scoped World Model content and conversation history; effective immediately; no tier exemption.
- Sensor revocation: per-device consent flag on Relay observe; revoked sensors produce no further observations; enforced server-side at observe ingestion.
- Consent for neural training: explicit, per-entity, revocable; never auto-granted by tier (T-10).
- All denial/grant events are audit-logged via the Decision Event stream; Business tier additionally org audit-logged.

---

## 5. Residual risk and remaining findings

Open findings from this read-only review are **design mitigations, not fixes** (repository is read-only for this package). T-01, T-02, T-03, and T-10 are preserved as OPEN security findings; none are closed by this document.

Source-level security observations (e.g., `requireAuth` evaluated server-side, service-role key never shipped to clients) are design observations. Their presence in source does not independently establish live exploitability or live safety; each requires separate implementation and qualification before it can be relied upon as a control.

- T-01, T-02: Relay exchange/observe lack device-ownership verification → cross-tenant device binding and observation injection.
- T-03: Relay trigger hardcodes `requires_approval: false` → agent self-approval.
- T-10: No explicit neural-training consent gate exists in baseline.
- T-11: No documentation existed stating Delta Engine is not a sensory prediction engine (addressed by this document §3).

Implementation and verification of T-01/T-02/T-03/T-10 are deferred to a follow-up implementation work package; this package establishes the authority model and threat baseline.

## Consolidation — re-attestation @ dcbf122f
Drift risk: none. Threat register T-01–T-11 re-attested against dcbf122f; the baseline Relay exchange/observe/trigger code paths are unchanged by the 8-path delta, so all four open mitigations (T-01 device ownership at exchange, T-02 device ownership at observe, T-03 trigger requires_approval bypass, T-10 neural-training consent) remain valid open findings. T-11 boundary (Delta Engine is a textual claim auditor, not a sensory prediction engine; never gates actuation) documented and unchanged.
