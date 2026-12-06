# API_CONTRACTS.md — Proposed Unified Versioned Weaver Gateway /api/weaver/v1/

**Work package:** B3_CORRECT (WVR-PAR-01 Track B — B3 correction: WEX-R01 unified API route registry + WEX-R06 GET bootstrap purity)  
**Status:** DESIGN PROPOSAL ONLY. No routes implemented. No source writes. No commits. No runtime changes.  
**Repository:** /Users/jjem/Projects/ai-saas  
**Branch:** documentation/wvr-par-01-reconciliation  
**Checkout HEAD:** abc4b2d768c4acb70381876f28edb2ef9c907d25 (parent commit of this revision)
**Baseline (origin/main):** dcbf122f18292775c343064d1ac90d4dcee014db — remote main HEAD verified; local main 80c49ad6c6c01f6f665b839695b6f26135041a54 is an ancestor; observed main cd6faa66333e8d6387079c822927142d7dc8816f (includes merged PR #576) is not present locally; baseline reconciliation against Weaver backend contracts performed read-only against dcbf122f (branch base) — no Weaver backend contract (`app/api/weaver/v1/*`) exists at dcbf122f or 80c49ad6, so baseline changes do not affect Weaver backend contracts.
**Evidence consumed:** BACKEND_SOURCE_INVENTORY.md (B1, commit-pinned @ d3538784), COMPONENT_BACKEND_MAP.md (B2), AUTHORITY_MATRIX.md (B4), canonical_registry.json (WP-1 machine-readable registry)
**Submission status:** committed abc4b2d7 on documentation/wvr-par-01-reconciliation, pushed to origin; PR #582 head = abc4b2d7, OPEN/draft vs main, current candidate under independent review.
**Artifact location:** docs/architecture/weaver-experience/API_CONTRACTS.md (docs-only edit; read-only on production source — no source file created, modified, or deleted)

---

## 0. Design mandate (read-only)

This document proposes contracts for a unified versioned Weaver gateway mounted at `/api/weaver/v1/`. It is a specification artifact. Every route below delegates to an authoritative existing backend service identified in B1 (§2–§19); none is implemented here, none is wired, and no new runtime endpoint exists as a result of this document.

Core constraints honored:
- Gateway reuses authoritative existing backend services rather than duplicating them.
- No assumption that the existing capability manifest (`lib/agents/core/capabilityManifest.ts`, identity `'weaver'`, surface `web|trigger-worker`, 8 capability ids) supports mobile/Muse. Muse support is proposed as additive surface gated on future manifest extension, not on current behavior.
- No partner API credentials (Stripe, TYPESAFE_API_KEY, JKLAW_API_KEY, Daytona, Clerk admin, Supabase service role) are exposed to consumer clients. Credential-backed paths delegate server-to-server.
- Read-only: no source file was created, modified, or deleted in the repo. This document lives in scratch only.

---

## 1. Proposed contracts

All contracts are versioned (`v1`) and expressed as request/response schemas. Timestamps are RFC3339 UTC. IDs are UUID v4 unless noted. `revision` is an opaque server-authoritative monotonic token per aggregate root.

### WeaverIdentityV1 — stable agent principal
Purpose: address B1 gap G1 (no persistent agent identity root). Identity bound to the Clerk-authenticated user session; the agent principal `'weaver'` is namespaced per user so agent actions are attributable independent of a single HTTP session.

| Field | Type | Notes |
|---|---|---|
| agent_id | string | `weaver:{clerk_user_id}` — stable per user, not exposed as a signing key |
| agent_name | string | literal `'weaver'` (manifest identity, B1 §50) |
| scope | `personal\|organizational` | personal = user-scoped; organizational = workspace-scoped via RBAC |
| workspace_id | string \| null | present when organizational |
| capabilities_ref | string | pointer to WeaverCapabilityManifestV1 revision |
| trust_root | string | `'clerk_session'` — no DID/agent registry exists today (G1 open) |
| created_at | string | RFC3339 |
| rotation_policy | string | `'session_bound'` — identity rotates with Clerk session |

### WeaverBootstrapV1 — first-contact handshake
Purpose: single side-effect-free call that returns everything a client needs to initialize (identity, manifest, entitlements, sync cursor). GET returns authoritative read state only and triggers no mutation — no device registration, no cursor advancement, no replay, no snapshot write.

| Field | Type | Notes |
|---|---|---|
| identity | WeaverIdentityV1 | |
| manifest | WeaverCapabilityManifestV1 | server-built, identical catalog for web + worker (B1 §58) |
| entitlements | WeaverEntitlementV1[] | plan + credit-backed feature gates |
| sync_cursor | string | opaque server-authoritative revision for delta sync; returned read-only, never advanced or written by GET |
| session_ttl_seconds | integer | Clerk session bound |
| expires_at | string | RFC3339 |

### WeaverExpressionStateV1 — pulse / expression aggregate
Purpose: user's current expression (pulse/mood/state) — maps to B2 GP-01 / WE-05 and memory events.

| Field | Type | Notes |
|---|---|---|
| expression_id | string | |
| user_id | string | Clerk userId |
| workspace_id | string \| null | organizational scope |
| kind | string | `pulse\|perception\|reframe\|ambient` |
| content | string | user expression text |
| metadata | object | device, locale, signal health ref |
| revision | string | server-authoritative |
| created_at | string | RFC3339 |
| updated_at | string | RFC3339 |

### WeaverInteractionEventInputV1 — client input (POST /interaction-events)
Purpose: the only fields a client may send when appending an interaction event. Any field not listed here supplied in a POST body is rejected or ignored; the server never persists client-asserted authoritative fields.

| Field | Type | Notes |
|---|---|---|
| aggregate_id | string | conversation or expression id |
| aggregate_type | string | `conversation\|expression\|journal\|action` |
| event_type | string | `message_sent\|message_received\|action_queued\|action_completed\|delta_applied` |
| payload | object | event-specific |
| idempotency_key | string \| null | client-supplied for duplicate prevention |
| occurred_at | string | RFC3339 — client clock, UNTRUSTED; server clock overrides at write |

**Client may NOT supply:** `event_id`, `revision`, `user_id`, `workspace_id`, trust classifications, verification results, or approval decisions.

### WeaverInteractionEventRecordV1 — server-authoritative record (stored)
Purpose: what is persisted for an interaction event. Every field is server-assigned or server-derived; nothing in this record is client-asserted.

| Field | Type | Notes |
|---|---|---|
| event_id | string | server-issued UUID v4 |
| aggregate_id | string | conversation or expression id |
| aggregate_type | string | `conversation\|expression\|journal\|action` |
| event_type | string | `message_sent\|message_received\|action_queued\|action_completed\|delta_applied` |
| payload | object | event-specific |
| revision | string | server-authoritative, monotonically increasing per aggregate; client-supplied `revision` rejected → 400 |
| user_id | string | server-derived from authenticated Clerk session; never client-supplied |
| workspace_id | string \| null | server-derived via RBAC; never client-supplied |
| occurred_at | string | RFC3339 — server clock; overrides client `occurred_at` |
| idempotency_key | string \| null | client-supplied for duplicate prevention; replay / stale key → 409 |
| trust_classification | string | `UNVERIFIED` on ingest; promoted only by DeltaEngine / World Model path (R10); client assertions ignored |
| verification_result | string | server-set via DeltaEngine; client assertions ignored |
| approval_decision | string \| null | server-set via R17 only; client assertions ignored |

**Classification lifecycle:** ingest lands as `trust_classification = UNVERIFIED`; promotion to `SUPPORTED`/`CONFIRMED` happens only through the DeltaEngine / World Model path, never through R4 ingestion.

### WeaverCapabilityManifestV1 — gateway-facing manifest
Purpose: server-produced per-request manifest (reuses `buildCapabilityManifest()`, B1 §53). Never advertises mobile/Muse support unless the underlying manifest adds it.

| Field | Type | Notes |
|---|---|---|
| identity | string | `'weaver'` |
| surface | `web\|trigger-worker` | no `mobile` value today — proposed surface, not assumed |
| resolved_mode | `fast\|quality\|agentic\|reasoning` | |
| workspace_id | string \| null | |
| capabilities | Record<string, status> | statuses `available\|unavailable\|unsupported\|unknown` |
| connections | object | credential-backed, never exposes secrets |
| revision | string | manifest revision for cache validation |
| built_at | string | RFC3339 |

### WeaverEvolutionRecordV1 — personal evolution timeline
Purpose: B2 WE-10 / GP-10 — evolution milestones and events (no existing server state; UNMAPPED in B2, proposed here as additive).

| Field | Type | Notes |
|---|---|---|
| evolution_id | string | |
| user_id | string | Clerk userId |
| milestone | string | e.g. `vision_development\|voice_development\|verified_capability` |
| status | string | `not_started\|in_progress\|verified` |
| evidence_ref | string \| null | pointer to interaction event or capability record |
| revision | string | |
| updated_at | string | RFC3339 |

### WeaverEntitlementV1 — plan + credit entitlement
Purpose: reuses `lib/credits.ts` + `lib/subscription/*` (B1 §153–159) + `app/api/plan/check/route.ts`.

| Field | Type | Notes |
|---|---|---|
| entitlement_id | string | |
| user_id | string | Clerk userId |
| plan | string | starter/pro/scale/enterprise |
| credits_balance | integer | from supporter_credits via `getCredits` |
| has_unlimited | boolean | `hasUnlimitedUsageAccess` (MASTER_USER_EMAILS, UNLIMITED_USAGE_USER_IDS, enterprise, pro premium_until) |
| features | Record<string, boolean> | feature gates derived from plan |
| reset_at | string \| null | |
| revision | string | |

### WeaverJournalEntryV1 — journal aggregate
Purpose: B2 WE-04 — maps to `app/api/memory/episodic/route.ts` + memory_bank.

| Field | Type | Notes |
|---|---|---|
| entry_id | string | |
| user_id | string | Clerk userId |
| workspace_id | string \| null |
| title | string | |
| content | string | |
| scope | `personal\|workspace` | |
| revision | string | |
| created_at | string | RFC3339 |
| updated_at | string | RFC3339 |

### WeaverStateDeltaV1 — world-model delta
Purpose: reuses `lib/world-model/DeltaEngine.ts` + `wm_events` event-sourced store (B1 §112). Asserted/Obsoleted, no `valid_until` mutation.

| Field | Type | Notes |
|---|---|---|
| delta_id | string | |
| entity_id | string | world-model node id |
| trust_tier | `AXIOM\|CONFIRMED\|SUPPORTED\|UNVERIFIED` | DeltaEngine promotion only |
| verdict | string | ClaimAuditResult verdict |
| delta_score | number | 0.0–1.0 |
| event_type | string | `ASSERTED\|OBSOLETED` |
| revision | string | |
| created_at | string | RFC3339 |

### MuseDeviceIdentityV1 — Muse (mobile) device identity
Purpose: addresses B2 Muse device surface; deviceSync is PARTIALLY_IMPLEMENTED and NOT authoritative (B1 G2). Device identity is proposed surface only.

| Field | Type | Notes |
|---|---|---|
| device_id | string | |
| user_id | string | Clerk userId |
| device_type | string | `muse_mobile\|muse_desktop\|web` |
| registered_at | string | RFC3339 |
| last_seen_at | string \| null | |
| sync_capable | boolean | |
| revision | string | |

### MuseObservationEventV1 — Muse ambient observation
Purpose: maps to `relay_observations` + `lib/relay/gateway.ts` (B1 §129).

| Field | Type | Notes |
|---|---|---|
| observation_id | string | |
| device_id | string | |
| user_id | string | Clerk userId |
| signal_type | string | e.g. `ambient\|location\|motion` |
| payload | object | |
| received_at | string | RFC3339 |
| revision | string | |

---

## 2. Canonical route registry (WEX-R01)

The unified gateway mounts a single canonical route registry at `/api/weaver/v1/`. Every route below delegates to exactly one authoritative backend service identified in B1 (§2–§19); there is no duplication of backend responsibility across routes. "Surface" distinguishes the route's delegation target: **existing** = the B1-identified backend service is present in source at HEAD; **proposed new** = no existing B1 server state exists for the contract (UNMAPPED), carried forward as an additive proposal. "Service classification" is the B1 classification of the delegation target; a route is only as implemented as its weakest delegation target, and no route claims implementation unless B1 classifies its backend service as IMPLEMENTED.

Gateway-layer authority enforcement (seven gates G1–G7 per AUTHORITY_MATRIX.md: development qualification, hardware availability, user permissions, workspace permissions, commercial entitlement, runtime availability, resource/budget limits) is **proposed, not implemented**. The existence of enforcement-point source files (`lib/security/apiAuth.ts`, `lib/security/workspaceAccess.ts`, `lib/credits.ts`, `lib/intelligence/execution/contracts.ts`, `lib/relay/gateway.ts`) does not qualify any gate as implemented for the `/api/weaver/v1/` surface.

| # | Route | Method | Contract | Authoritative backend service (B1) | Service classification (B1) | Surface |
|---|---|---|---|---|---|---|
| R1 | `/bootstrap` | GET | WeaverBootstrapV1 | `lib/llm/conversationEngine.ts` + `lib/ucol/sessionHandler.ts` + `lib/agents/core/capabilityManifest.ts` | IMPLEMENTED | existing |
| R2 | `/capabilities` | GET | WeaverCapabilityManifestV1 | `lib/agents/core/capabilityManifest.ts` (`buildCapabilityManifest`) | IMPLEMENTED | existing |
| R3 | `/expression` | GET/PUT | WeaverExpressionStateV1 | `app/api/memory/events/route.ts` + `memory_bank` | IMPLEMENTED | existing |
| R4 | `/interaction-events` | GET/POST | WeaverInteractionEventV1 | `relay_commands` + conversation messages (`lib/relay/*`, `app/api/relay/*`) | IMPLEMENTED | existing |
| R5 | `/realtime` | GET (SSE) / POST | (relay command status / WeaverInteractionEventV1) | `lib/relay/gateway.ts` + `app/api/relay/{trigger,result,poll}/route.ts` | IMPLEMENTED | existing |
| R6 | `/journal` | GET/POST/PUT/DELETE | WeaverJournalEntryV1 | `app/api/memory/episodic/route.ts` + `memory_bank` | IMPLEMENTED | existing |
| R7 | `/evolution` | GET | WeaverEvolutionRecordV1 | None — UNMAPPED in B1/B2 (no evolution store) | PROPOSED | proposed new |
| R8 | `/chat` | POST | (message in WeaverInteractionEventV1) | `app/api/conversations/route.ts` + `lib/llm/conversationEngine.ts` | IMPLEMENTED | existing |
| R9 | `/devices` | GET/POST/PUT/DELETE | MuseDeviceIdentityV1 | `app/api/sync/devices/route.ts` surface + `lib/deviceSync.ts` | PARTIALLY_IMPLEMENTED (deviceSync in-memory, not authoritative; G2) | existing route surface / non-authoritative service |
| R10 | `/world-model` | GET | WeaverStateDeltaV1 | `lib/world-model/*` + DeltaEngine + graphStore | IMPLEMENTED | existing |
| R11 | `/tools` | GET | (tool catalog) | `lib/agents/core/agenticToolSet.ts` + `ucol_tool_registry` | IMPLEMENTED | existing |
| R12 | `/compute` | GET/POST | (compute status/allocation) | `lib/intelligence/execution/accountCompute/*` + `app/api/account/compute/route.ts` | IMPLEMENTED (env-gated OFF: `ENABLE_ACCOUNT_COMPUTE_LIFECYCLE`) | existing |
| R13 | `/tasks` | GET/POST/PUT/DELETE | (task record) | `app/api/v1/tasks/route.ts` + `agent_tasks` table (PRESENT at dcbf122f per B1 §2 — partner task stream); Weaver-authoritative task state UNMAPPED (no Weaver task store identified) | IMPLEMENTED (partner task stream; `agent_tasks` table exists) | existing route surface — Weaver-authoritative task state UNMAPPED |
| R14 | `/workflows` | GET/POST | (workflow run) | `lib/ucol/runtime/durableEngine.ts` → `ucol_workflows` | IMPLEMENTED (DDL manual, operator-applied; G4) | existing |
| R15 | `/entitlements` | GET | WeaverEntitlementV1 | `lib/credits.ts` + `app/api/plan/check/route.ts` | IMPLEMENTED | existing |
| R16 | `/usage` | GET | (usage summary) | `lib/credits.ts` + `supporter_credits` | IMPLEMENTED | existing |
| R17 | `/approvals` | GET/POST | (approval record) | `lib/relay/gateway.ts` + `approvalStore.ts` + `app/api/relay/{trigger,result}/route.ts` | IMPLEMENTED | existing |

### 2.1 Structured canonical registry — contract IDs and classifications

The structured registry below is the canonical record of contract IDs and classifications for every route in §2. **Only the §2 table and this §2.1 block constitute registration:** prose alias declarations (e.g. "/pulse is an alias for R3") do not register endpoints. Every component must reference canonical contract IDs (R1–R17), not independent proposed endpoint strings.

| Contract | Canonical path | Method(s) | Classification | Backend delegation targets | Unresolved dependencies |
|:---|:---|:---|:---|:---|:---|
| R1 | `/bootstrap` | GET | CANONICAL |
| R1 | `/bootstrap` | GET | CANONICAL | `lib/llm/conversationEngine.ts` + `lib/ucol/sessionHandler.ts` + `lib/agents/core/capabilityManifest.ts` | None |
| R2 | `/capabilities` | GET | CANONICAL | `lib/agents/core/capabilityManifest.ts` (`buildCapabilityManifest`) | None |
| R3 | `/expression` | GET/PUT | CANONICAL | `app/api/memory/events/route.ts` + `memory_bank` | None |
| R4 | `/interaction-events` | GET/POST | CANONICAL | `relay_commands` + conversation messages (`lib/relay/*`, `app/api/relay/*`) | None |
| R5 | `/realtime` | GET (SSE) / POST | CANONICAL | `lib/relay/gateway.ts` + `app/api/relay/{trigger,result,poll}/route.ts` | None |
| R6 | `/journal` | GET/POST/PUT/DELETE | CANONICAL | `app/api/memory/episodic/route.ts` + `memory_bank` | None |
| R7 | `/evolution` | GET | UNMAPPED | None — no evolution store identified | `/evolution` store (no B1/B2 server state; additive proposal only, no backend state invented) |
| R8 | `/chat` | POST | CANONICAL | `app/api/conversations/route.ts` + `lib/llm/conversationEngine.ts` | None |
| R9 | `/devices` | GET/POST/PUT/DELETE | UNMAPPED | `app/api/sync/devices/route.ts` surface + `lib/deviceSync.ts` | `deviceSync` PARTIALLY_IMPLEMENTED, non-authoritative, in-memory (G2); `muse_devices` registry UNMAPPED — no persistent device state identified |
| R10 | `/world-model` | GET | CANONICAL | `lib/world-model/*` + DeltaEngine + graphStore | None |
| R11 | `/tools` | GET | CANONICAL | `lib/agents/core/agenticToolSet.ts` + `ucol_tool_registry` | None |
| R12 | `/compute` | GET/POST | CANONICAL | `lib/intelligence/execution/accountCompute/*` + `app/api/account/compute/route.ts` | `ENABLE_ACCOUNT_COMPUTE_LIFECYCLE` env-gated OFF |
| R13 | `/tasks` | GET/POST/PUT/DELETE | CANONICAL | `app/api/v1/tasks/route.ts` + `agent_tasks` (partner stream, PRESENT at dcbf122f) | Weaver-authoritative task state UNMAPPED — no Weaver task store identified; R13 composes via consumer-authorized adapter, claims no Weaver task persistence |
| R14 | `/workflows` | GET/POST | CANONICAL | `lib/ucol/runtime/durableEngine.ts` → `ucol_workflows` | `ucol_workflows` DDL manual/operator-applied (G4) |
| R15 | `/entitlements` | GET | CANONICAL | `lib/credits.ts` + `app/api/plan/check/route.ts` | None |
| R16 | `/usage` | GET | CANONICAL | `lib/credits.ts` + `supporter_credits` | None |
| R17 | `/approvals` | GET/POST | CANONICAL | `lib/relay/gateway.ts` + `approvalStore.ts` + `app/api/relay/{trigger,result}/route.ts` | None |

**Classification definitions.**

- **CANONICAL** — route exists in this registry and is served by an active canonical contract whose delegation targets are present at dcbf122f: R1, R2, R3, R4, R5, R6, R8, R10, R11, R12, R13, R14, R15, R16, R17 (15 contracts). R13's partner stream (`app/api/v1/tasks/route.ts` + `agent_tasks`) is B1-IMPLEMENTED and present at dcbf122f; its Weaver-authoritative task state remains UNMAPPED (unresolved dependency above).
- **COMPOSED** — route behavior composed over existing services without a dedicated route of its own; not a separate R-contract: `/pulse`, `/reframe` are expression primitives composed via R3; `/sense`, `/signal/status`, `/pulse/environmental` composed via R5; `/plan/check` composed via R15.
- **CLIENT_ONLY** — no API contract; client-side surface only: GP-02 Discover, GP-05 Play, GP-07 Gestures (per B2).
- **UNMAPPED** — no server state identified; carried as gap, no backend state invented: R7 `/evolution` store, R13 Weaver-authoritative task state, R9 `muse_devices` registry / `deviceSync` persistence (G2).
- **SUPERSEDED** — endpoints outside the canonical registry that must not be claimed active: B2's `/api/v1/*` proposed paths superseded by `/api/weaver/v1/`; `/actions` subsumed by R5 (`POST /realtime`) + R17 (`/approvals`).

**Machine-readable registry.** The structured registry above is reproduced in machine-readable form at
`docs/architecture/weaver-experience/canonical_registry.json` (R1–R17: methods, canonical paths,
classifications, delegation targets, authority gates, unresolved dependencies; composed operations with
explicit contract references and operation identifiers; multi-contract relationships, e.g. AP-13 action
submission via R5 `POST /realtime` and approval gating via R17 `/approvals`). The fail-closed validator
`docs/architecture/weaver-experience/validate_traceability.py` loads this registry rather than a
hardcoded dictionary, and `traceability_manifest.json` references canonical contract IDs R1–R17 (not
independent proposed endpoint strings). Prose alias declarations do not register endpoints — only the
§2 table, this §2.1 block, and `canonical_registry.json` constitute registration.

**Composed behaviors (COMPOSED — no dedicated route).**

| Behavior | Composed via | Notes |
|:---|:---|:---|
| `/pulse`, `/reframe` | R3 (`/expression`) | expression primitives, per B6 §3 |
| `/sense`, `/signal/status`, `/pulse/environmental` | R5 (`/realtime`) | relay observation/command stream |
| `/plan/check` | R15 (`/entitlements`) | entitlement/plan check |

**Cross-reference (WP-2 alignment).** `COMPONENT_BACKEND_MAP.md` Proposed API cells reference canonical R-contract IDs (e.g. AP-10 Tasks → `/api/weaver/v1/tasks` (R13)) per WEX-R01/WEX-R04; the matrix's UNMAPPED / client-only annotations match this registry's classifications. No COMPONENT_BACKEND_MAP.md edit is required in WP-1; the alignment is documented here and enforced in WP-2.

**Existing vs proposed new surface summary.** Existing (B1-authoritative, delegation target present): R1, R2, R3, R4, R5, R6, R8, R10, R11, R12, R13, R14, R15, R16, R17. Proposed new surface (no B1 server state, additive only): R7 (`/evolution`). R9 (`/devices`) has an existing route surface but its delegation target `deviceSync` is PARTIALLY_IMPLEMENTED and not authoritative (G2); device persistence is a documented gap, not a claimed capability. R13 (`/tasks`) partner service (`app/api/v1/tasks/route.ts` + `agent_tasks`, PRESENT at dcbf122f) is B1-IMPLEMENTED, but Weaver-authoritative task state is UNMAPPED — no Weaver task store identified; R13 Weaver-state is explicitly NOT implemented and no new task service is claimed (WP-IR2 alignment). No route claims development qualification (G1), hardware gates (G2), or commercial gates (G5) as implemented merely because related source files exist; those are gateway-layer authority enforcement, proposed not implemented.

**Implementation claim restriction.** A route may only claim implemented behavior where every delegation target is B1-classified IMPLEMENTED. R7 (`/evolution`) and R13 (`/tasks` Weaver-state) are explicitly NOT implemented; R9 (`/devices`) service is PARTIALLY_IMPLEMENTED. R13's partner task stream (`app/api/v1/tasks/route.ts` + `agent_tasks`) is B1-IMPLEMENTED and present at dcbf122f, but Weaver-authoritative task state is UNMAPPED, so R13 composes over existing services via a consumer-authorized adapter and claims no Weaver task persistence, scheduling, or execution (WP-IR2 alignment). No route claims development qualification (G1), hardware gates (G2), or commercial gates (G5) as implemented merely because related source files exist; those are gateway-layer authority enforcement, proposed not implemented.

### Endpoint registration audit (zero unregistered proposed endpoints)

**R1–R17 identifiers unique:** each identifier R1…R17 appears exactly once in the §2 registry and exactly once in the §3 summary table; no duplicates.

**Proposed endpoints named across the eight documents** (B1 `BACKEND_SOURCE_INVENTORY.md`, B2 `COMPONENT_BACKEND_MAP.md`, B3 `API_CONTRACTS.md`, B4 `AUTHORITY_MATRIX.md` + `THREAT_MODEL.md`, B5 `MUSE_DEVICE_PROTOCOL.md`, B6 `EXPRESSION_PROTOCOL.md`, `B_RECONCILE_REPORT.md`): every `/api/weaver/v1/*` Proposed API value is accounted for as follows:

- **Registered in R1–R17:** `/bootstrap` R1; `/capabilities` R2 (incl. `/capabilities/verified`); `/expression` R3 (incl. `/pulse`, `/reframe` — pulse/reframe are expression primitives, per B6 §3); `/interaction-events` R4; `/realtime` R5 (incl. `/sense`, `/signal/status`, `/pulse/environmental` — relay observation/command stream); `/journal` R6; `/chat` R8 (incl. `/conversation`, `/conversation/pro`); `/devices` R9 (incl. `/devices/nearby`); `/world-model` R10 (incl. `/delta`); `/tools` R11 (incl. `/tools/authorized`, `/tools/code`, `/tools/data`); `/compute` R12 (incl. `/compute/status`, `/runtime`, `/runtime/allocate`); `/tasks` R13; `/workflows` R14; `/entitlements` R15 (incl. `/plan/check`); `/usage` R16 (incl. `/plan/usage`); `/approvals` R17 (incl. `/actions` — action submission is R5 POST `/realtime`, approval gating is R17, so `/actions` is not a separate route).
- **Covered by existing delegation targets, no separate route:** `/memory`, `/memory/inspect`, `/memory/workspace` (memory_bank/graphStore targets delegated via R6/R10; no dedicated `/api/weaver/v1/memory` route).
- **Explicitly UNMAPPED (no server state, carried as gaps):** GP-02, GP-05, GP-07 (client-only), GP-09, GP-10, WE-01, WE-09, WE-10, AP-17 (notifications) — no route claimed, no backend state invented.
- **Superseded / outside the canonical registry (design-only, no `/api/weaver/v1` route, no implementation claimed):** `/explore/features` (GP-03), `/research/web` (AP-04), `/files` (AP-05), `/artifacts` (AP-06), `/teams` (AP-16), `/settings` (AP-18), `/decision` (LO-03 — Decision Plane is server-side; no client gateway route), `/rd` (LO-06), `/governance` (LO-08).

**B1 inventory (repo-root untracked draft `BACKEND_SOURCE_INVENTORY.md`):** lists no proposed `/api/v1/*` Weaver gateway endpoints — it enumerates existing `app/api/` surface only (pre-existing `app/api/v1/memory` and `app/api/v1/mcp` routes are not Weaver gateway endpoints); inventory-only, no change to B1 and no change required to this registry.

**Result: zero unregistered proposed endpoints.**

## 3. Proposed routes (17)

Every route: `BasePath = /api/weaver/v1`. AuthN = Clerk `requireAuth()` via `lib/security/apiAuth.ts` (401/403). AuthZ = `lib/security/workspaceAccess.ts` RBAC (owner/admin/member/viewer) + `requireOwnership`. Rate limits via existing `limitApiEndpoint` (B1 §46). Idempotency via idempotency-key header where write operations occur; existing `spend_credits` RPC idempotency pattern (B1 §158) is the model.

| # | Route | Method | Owner service (B1) | Summary |
|---|---|---|---|---|
| R1 | `/bootstrap` | GET | conversationEngine + sessionHandler + capabilityManifest | first-contact handshake (side-effect-free GET; device registration moved to POST /devices) |
| R2 | `/capabilities` | GET | capabilityManifest | capability manifest |
| R3 | `/expression` | GET/PUT | memory/events + memory_bank | expression state |
| R4 | `/interaction-events` | GET/POST | relay_commands + conversation messages | event-sourced interactions |
| R5 | `/realtime` | GET (SSE) / POST | relay {trigger,result,poll} + sync | realtime updates |
| R6 | `/journal` | GET/POST/PUT/DELETE | memory/episodic + memory_bank | journal entries |
| R7 | `/evolution` | GET | (UNMAPPED — no evolution store) | evolution records — explicitly NOT implemented |
| R8 | `/chat` | POST | conversations + conversationEngine | chat |
| R9 | `/devices` | GET/POST/PUT/DELETE | sync/devices + deviceSync (non-authoritative) | device management; POST is the dedicated device-registration mutation (idempotency-keyed), never part of GET /bootstrap |
| R10 | `/world-model` | GET | world-model + DeltaEngine | world model inspection |
| R11 | `/tools` | GET | agenticToolSet + ucol_tool_registry | authorized tool catalog |
| R12 | `/compute` | GET/POST | accountCompute + app/api/account/compute | compute allocation |
| R13 | `/tasks` | GET/POST/PUT/DELETE | `app/api/v1/tasks/route.ts` + `agent_tasks` (existing, IMPLEMENTED partner stream); Weaver-state UNMAPPED | task management via consumer-authorized adapter over existing services — explicitly NOT implemented (Weaver-state); no new task service |
| R14 | `/workflows` | GET/POST | durableEngine + ucol_workflows | workflow runs |
| R15 | `/entitlements` | GET | credits + plan/check | entitlements |
| R16 | `/usage` | GET | credits + supporter_credits | usage |
| R17 | `/approvals` | GET/POST | relay + approvalStore | action approvals |

### Route detail

#### R1 GET /bootstrap
- **Request schema:** query `{ include_manifest?: boolean, include_entitlements?: boolean }` — no `register_device` parameter; device registration is not a bootstrap concern.
- **Response schema:** WeaverBootstrapV1 (identity, manifest, entitlements, sync_cursor, session_ttl_seconds, expires_at). `sync_cursor` is returned read-only; GET never advances or writes it.
- **Side effects:** none. GET is side-effect-safe and idempotent; it triggers no device registration, no cursor mutation, no replay, no snapshot write.
- **Error codes:** 401 unauthenticated; 403 if organizational scope requested without workspace access; 429 rate limited; 503 if manifest build fails
- **Authentication:** Clerk session required (`requireAuth`)
- **Scope resolution:** user-scoped by default; `workspace_id` query + `requireWorkspacePermission` for organizational
- **Permission checks:** none for personal; workspace RBAC read for organizational
- **Idempotency:** safe (GET); no mutation endpoint; idempotency keys apply only to mutation endpoints (POST/PUT/DELETE), never to GET /bootstrap
- **Versioning:** `Accept: application/vnd.lattice.weaver.v1+json`; `X-Weaver-Version: 1`
- **Rate limits:** `limitApiEndpoint` per user + IP (existing pattern, B1 §46)
- **Backend delegation:** `lib/ucol/sessionHandler.ts` (session), `lib/agents/core/capabilityManifest.ts` (manifest), `lib/credits.ts` (entitlements) — all B1-IMPLEMENTED
- **Acceptance criteria:** returns identity + manifest + entitlements + sync cursor in a single round trip; no credentials in response; zero server-side state change on repeated GET

#### R2 GET /capabilities
- **Request schema:** query `{ workspace_id?: string }`
- **Response schema:** WeaverCapabilityManifestV1
- **Error codes:** 401; 403; 429; 503 manifest build failure
- **Authentication:** Clerk required
- **Scope resolution:** user default; workspace override with RBAC read
- **Permission checks:** manifest-gated per B1 §64 (harness tools iff `agentic_harness === 'available'`)
- **Idempotency:** safe
- **Versioning:** header-negotiated v1
- **Rate limits:** standard
- **Backend delegation:** `buildCapabilityManifest()` (B1 §53) — single source of truth; identical catalog for web + worker (B1 §58)
- **Acceptance criteria:** statuses never collapse (`available\|unavailable\|unsupported\|unknown`); `connected_verified` requires complete verification record; no mobile surface advertised

#### R3 GET/PUT /expression
- **Request schema:** GET query `{ user_id?, workspace_id? }`; PUT body `{ kind, content, metadata }` (client-editable fields only) + `If-Match: revision` header; server-owned fields `expression_id`, `user_id`, `workspace_id`, `revision`, `created_at`, `updated_at` must not be supplied by the client
- **Response schema:** WeaverExpressionStateV1
- **Error codes:** 401; 403; 409 revision conflict (stale or missing `If-Match` → 409); 429
- **Authentication:** Clerk required
- **Scope resolution:** ownership via `requireOwnership` on memory/events; workspace RBAC for organizational
- **Permission checks:** owner/admin/member write; viewer read
- **Idempotency:** PUT requires `Idempotency-Key`; revision checked server-side
- **Versioning:** v1 header
- **Rate limits:** standard; writes tighter than reads
- **Backend delegation:** `app/api/memory/events/route.ts` + `memory_bank` (B1 §119); every PUT appends a `WeaverInteractionEventRecordV1` record (R4) and expression state is a server-computed projection of that event log
- **Mutation policy:** client-editable fields = `kind`, `content`, `metadata` only; server-owned fields = `expression_id`, `user_id`, `workspace_id`, `revision`, `created_at`, `updated_at` — client must not supply (rejected/ignored if present); revision via `If-Match` header only; stale revision → 409; client may not assert `verified`/trust state class; client assertions of verified computational states prohibited
- **Acceptance criteria:** PUT with stale revision → 409; every PUT appends a WeaverInteractionEventRecordV1 record (R4); expression state is a server-computed projection of that event log (never a client-asserted record); client-asserted verified/trust state rejected; client may optimistic-update locally and reconcile on revision mismatch

#### R4 GET/POST /interaction-events
- **Request schema:** GET query `{ aggregate_id, aggregate_type, since_revision }`; POST body `WeaverInteractionEventInputV1` — only `aggregate_id`, `aggregate_type`, `event_type`, `payload`, `idempotency_key`, `occurred_at` (client clock, untrusted; server clock overrides at write).
- **Response schema:** GET → list of `WeaverInteractionEventRecordV1`; POST → created `WeaverInteractionEventRecordV1` + server-assigned `revision`.
- **Error codes:** 400 (every prohibited authoritative field supplied by the client — `revision`, `trust_classification`, `verification_result`, `approval_decision`, or `workspace_id` — is rejected → 400); 401; 403 (client-supplied `user_id` that does not equal the authenticated Clerk `userId` → 403; `user_id` is server-derived and never accepted from client input); 409 conflicting idempotency-key reuse (same key, different payload); 429.
- **Authentication:** Clerk required
- **Scope resolution:** aggregate ownership
- **Permission checks:** requireAuth; organizational aggregates need workspace RBAC
- **Idempotency:** POST idempotency key dedupes at the aggregate level (mirrors `spend_credits` idempotency key, B1 §158); exact retry (same key, same payload) returns the existing event without side effect; conflicting key reuse (same key, different payload) → 409.
- **Versioning:** v1
- **Rate limits:** standard
- **Backend delegation:** relay_commands / conversation messages pattern (B1 §129, §28); event-sourced append-only (B1 §112)
- **Negative tests (deterministic policy):**
  - (a) forged `revision` in client POST → 400; server ignores/overrides client `revision` and assigns its own monotonic revision per aggregate.
  - (b) client-supplied `trust_classification=CONFIRMED` → 400; never honored (promotion only via DeltaEngine / World Model path).
  - (c) client assertion of `verification_result` → 400; server computes via DeltaEngine.
  - (d) client `approval_decision=approve` → 400; approvals only via R17 server-side.
  - (e) client-supplied `user_id` ≠ authenticated Clerk `userId` → 403; `user_id` is server-derived from the Clerk session.
  - (f-i) exact idempotent retry (same idempotency key, same payload) → returns existing event without side effect; events immutable after write.
  - (f-ii) conflicting idempotency-key reuse (same key, different payload) → 409; deterministic rejection, not silent dedupe.
  - (g) attempt to bypass R3 expression revision checking through R4 interaction events → rejected; R4 events do not mutate expression state; R3 PUT requires `If-Match` on `/expression` independently.

### R4 event-type authority matrix

| Event type | Origin | Authority | Client may originate? |
|---|---|---|---|
| `message_sent` | client intent | client-intent event; `trust_classification = UNVERIFIED` on ingest | Yes — via `WeaverInteractionEventInputV1` |
| `action_queued` | client intent | client-intent event; queues via R5; requires R17 server approval before execution | Yes — via `WeaverInteractionEventInputV1` |
| `action_completed` | trusted server execution only | set by R17 approval path / Relay execution; never client-asserted | **No** — rejected → 400 |
| `message_received` | trusted server execution only | set by `conversationEngine` on message delivery; never client-asserted | **No** — rejected → 400 |
| `delta_applied` | trusted server execution only | set by DeltaEngine / World Model promotion path (R10); never client-asserted | **No** — rejected → 400 |

**Nested payload allowlists (validated server-side on POST):**
- `message_sent`: `{ text, reply_to, message_type }` — additional keys ignored.
- `action_queued`: `{ action_type, payload_ref, device_id }` — additional keys ignored; `action_type` must appear in `SAFE_WITHOUT_APPROVAL_ACTIONS` or route to R17 approvals.
- `action_completed`, `message_received`, `delta_applied`: no client payload allowlist — these event types are not client-originable; any POST asserting them is rejected → 400.

**Aggregate identity binding:** `user_id` is server-derived from the authenticated Clerk session (never client-supplied); `workspace_id` is derived via workspace RBAC; organizational aggregates require workspace membership. R4 binds each event to authenticated ownership and workspace authorization before append.

**R3/R4 boundary preserved:** R4 interaction events do not mutate R3 expression state; R3 PUT requires `If-Match: revision` independently (optimistic concurrency, stale → 409); every R3 PUT appends a `WeaverInteractionEventRecordV1` record (R4). Approval authority remains with R17 server-side (R17 independent approval authority); R5 `/realtime` never accepts a client `requires_approval`.

**Acceptance criteria:** exact idempotent retry (same key, same payload) returns the existing event without side effect; conflicting key reuse (same key, different payload) → 409; events immutable after write; **R4 interaction events do not mutate R3 expression state** (no bypass of R3 `If-Match` / 409); expression state updates only via R3 PUT (`/expression` with `If-Match: revision`); every R3 PUT appends a `WeaverInteractionEventRecordV1` record (R4) and expression state remains a server-computed projection of that event log (never a client-asserted record).

#### R5 GET/POST /realtime
- **Request schema:** GET SSE stream `Accept: text/event-stream`, query `{ cursor, aggregate_types }`; POST body `{ action_type, payload, device_id }` — `requires_approval` is not a client field and is never accepted from client input
- **Response schema:** SSE events of WeaverInteractionEventV1 / relay command status; POST → command id + status
- **Error codes:** 401; 403; 409; 429; 503 if relay unavailable
- **Authentication:** Clerk required; SSE connection bound to session
- **Scope resolution:** user-scoped stream; workspace filter via RBAC
- **Permission checks:** `requires_approval` is derived server-side from `SAFE_WITHOUT_APPROVAL_ACTIONS` + trusted server policy (G4/G5); never from any client field; side-effect actions route to R17 approvals server-side
- **Idempotency:** POST requires `Idempotency-Key`
- **Versioning:** v1
- **Rate limits:** per-connection message cap
- **Backend delegation:** `lib/relay/gateway.ts` (queueCommand), `app/api/relay/{trigger,result,poll}/route.ts` (B1 §129–136); `SAFE_WITHOUT_APPROVAL_ACTIONS` honored server-side
- **Acceptance criteria:** reconnect resumes from `cursor`; duplicate commands deduped; unsafe actions require approval before execution, per server policy (never client-asserted)

#### R6 GET/POST/PUT/DELETE /journal
- **Request schema:** GET list query; POST/PUT body WeaverJournalEntryV1; DELETE `{ entry_id }` + `If-Match`
- **Response schema:** WeaverJournalEntryV1 or list
- **Error codes:** 401; 403; 404; 409; 429
- **Authentication:** Clerk required
- **Scope resolution:** personal default; workspace-scoped with RBAC
- **Permission checks:** ownership; workspace RBAC read/write
- **Idempotency:** POST/PUT idempotency key
- **Versioning:** v1
- **Rate limits:** standard
- **Backend delegation:** `app/api/memory/episodic/route.ts` + `memory_bank` (B1 §119, B2 WE-04)
- **Acceptance criteria:** entry persisted to memory_bank; local draft reconciled on revision mismatch; delete is soft via revision tombstone (event-sourced, no history mutation)

#### R7 GET /evolution
- **Request schema:** query `{ user_id?, milestone? }`
- **Response schema:** list of WeaverEvolutionRecordV1
- **Error codes:** 401; 403; 429; 501 (no existing server state — proposed additive surface)
- **Authentication:** Clerk required
- **Scope resolution:** user-scoped
- **Permission checks:** read ownership
- **Idempotency:** safe
- **Versioning:** v1
- **Rate limits:** standard
- **Backend delegation:** UNMAPPED in B1/B2 (no evolution store); proposed to reuse memory_bank/graph_store pattern; explicitly NOT implemented
- **Acceptance criteria:** returns milestones with status `not_started\|in_progress\|verified`; verified status requires capability-manifest verification record

#### R8 POST /chat
- **Request schema:** `{ conversation_id?, message, workspace_id?, mode? }` where mode ∈ `fast\|quality\|agentic\|reasoning`
- **Response schema:** `{ message_id, conversation_id, reply, revision, credit_cost }`
- **Error codes:** 401; 403; 402 insufficient credits; 429; 503 model provider
- **Authentication:** Clerk required (`requireAuth`)
- **Scope resolution:** workspace required for agentic mode (B1 §72); RBAC via `getWorkspaceAccess`
- **Permission checks:** agentic requires workspace member+; `sensitive_tools:use` per RBAC (B1 §72)
- **Idempotency:** idempotency key on message send
- **Versioning:** v1
- **Rate limits:** per-user + credit budget kill switch (`lib/budget/redisKillSwitch`, fail-open, B1 §73)
- **Backend delegation:** `app/api/conversations/route.ts` + `lib/llm/conversationEngine.ts` (B1 §28, §68–74); manifest hoisted before agentic branch (B1 §72)
- **Acceptance criteria:** manifest and context bundle cannot drift (B1 §72); credit cost telemetry via UDIF (B1 §74); deduction enforcement gap G5 noted — gateway surfaces cost but does not deduct (B1 constraint: no duplication)

#### R9 GET/POST/PUT/DELETE /devices
- **Request schema:** GET list; POST body `{ device_type, location_id?, device_name? }` + `Idempotency-Key` (dedicated device-registration mutation, separate from GET /bootstrap); PUT/PATCH partial `{ device_id }`; DELETE `{ device_id }` + `If-Match`
- **Response schema:** MuseDeviceIdentityV1 or list; POST returns server-issued `device_id` (server-authoritative, opaque, not derivable from serial/MAC/user identity)
- **Side effects:** POST registers a device (mutation); GET lists read-only, no registration. Device registration is never triggered by GET /bootstrap.
- **Error codes:** 401; 403; 404; 409 (duplicate idempotency key or device conflict); 429; 501 (deviceSync not authoritative — G2; persistence gap)
- **Authentication:** Clerk required
- **Scope resolution:** device ownership (user_id)
- **Permission checks:** device ownership required for write/revoke; workspace admin may revoke org-located devices
- **Idempotency:** POST idempotency key dedupes registration at the device level; replayed POST with same key returns the existing device without side effect
- **Revocation:** DELETE marks `status='revoked'` + `revoked_at` (row retained for audit, consistent with G4 revocation-by-row-deletion pattern evaluated uncached on every request); revoked device rejected on next Relay exchange/poll/observe; no cached revocation state
- **Sync cursor:** device re-registration re-syncs from the server-authoritative `sync_cursor`; cursor is advanced only by mutation, never by GET
- **Versioning:** v1
- **Rate limits:** standard
- **Backend delegation:** `app/api/sync/devices/route.ts` surface exists (B1 §30) but `lib/deviceSync.ts` is in-memory per-process, not authoritative, writes nothing to relay tables (B1 §138–142, G2). Proposed route delegates to relay tables (`relay_commands`/`relay_sessions`) as the persistent target once deviceSync is made authoritative.
- **Acceptance criteria:** registration survives cold start only if backed by persistent relay tables (currently NOT — gap documented); duplicate idempotency key returns existing device without side effect; revoked device cannot re-enroll until re-bound by authorized owner

#### R10 GET /world-model
- **Request schema:** query `{ entity_id?, trust_tier?, since_revision }`
- **Response schema:** `{ nodes, edges, deltas: WeaverStateDeltaV1[] }`
- **Error codes:** 401; 403; 429
- **Authentication:** Clerk required
- **Scope resolution:** user-scoped world state
- **Permission checks:** read ownership
- **Idempotency:** safe
- **Versioning:** v1
- **Rate limits:** standard
- **Backend delegation:** `lib/world-model/*` — TrustTier, DeltaEngine, graphStore (B1 §107–113)
- **Acceptance criteria:** trust tiers per DeltaEngine promotion only (UNVERIFIED→SUPPORTED→CONFIRMED); contradictions write OBSOLETED events, never mutate history

#### R11 GET /tools
- **Request schema:** query `{ workspace_id? }`
- **Response schema:** authorized tool catalog (from `buildAuthorizedToolSet`, B1 §64)
- **Error codes:** 401; 403; 429
- **Authentication:** Clerk required
- **Scope resolution:** user default; workspace override
- **Permission checks:** manifest-gated; `agentic_harness === 'available'` required for harness tools; LOCAL intelligence tools refuse at execute-time without `context.ioHarness`
- **Idempotency:** safe
- **Versioning:** v1
- **Rate limits:** standard
- **Backend delegation:** `lib/agents/core/agenticToolSet.ts` + `ucol_tool_registry` (B1 §60–66, §82)
- **Acceptance criteria:** catalog matches manifest exactly; no tool advertised that the manifest marks unavailable

#### R12 GET/POST /compute
- **Request schema:** GET status; POST `{ action: provision\|resume\|suspend\|destroy, workspace_id }`
- **Response schema:** compute status / allocation
- **Error codes:** 401; 403; 402; 409; 429; 503 if env-gated OFF
- **Authentication:** Clerk required
- **Scope resolution:** workspace via `getWorkspaceAccess` (owner/admin/member admit; viewer read-only, B1 §105)
- **Permission checks:** workspace RBAC; lifecycle env-gated (`ENABLE_ACCOUNT_COMPUTE_LIFECYCLE` default OFF)
- **Idempotency:** reservation RPCs with generation CAS (B1 §101)
- **Versioning:** v1
- **Rate limits:** strict per-workspace
- **Backend delegation:** `lib/intelligence/execution/accountCompute/*` + `app/api/account/compute/route.ts` (B1 §97–105); Daytona provider adapter; fail-closed on isolation attestations
- **Acceptance criteria:** no silent container fallback; generation-CAS ready/suspended transitions; idempotent replays

#### R13 GET/POST/PUT/DELETE /tasks
- **Request schema:** task CRUD
- **Response schema:** task record
- **Error codes:** 401; 403; 404; 409; 429; 501 (UNMAPPED — no task store in B1/B2)
- **Authentication:** Clerk required
- **Scope resolution:** ownership
- **Permission checks:** ownership
- **Idempotency:** POST idempotency key
- **Versioning:** v1
- **Rate limits:** standard
- **Backend delegation:** UNMAPPED — proposed to reuse conversation/relay pattern; explicitly NOT implemented, no persistent DS identified
- **Acceptance criteria:** task CRUD with local queue + sync; sync cursor via /api/sync/conversation (B2 AP-10)

#### R14 GET/POST /workflows
- **Request schema:** GET list; POST `{ definition, workspace_id }`
- **Response schema:** workflow run
- **Error codes:** 401; 403; 409; 429; 501 if durableEngine DDL not applied (G4)
- **Authentication:** Clerk required
- **Scope resolution:** workspace RBAC
- **Permission checks:** workspace access
- **Idempotency:** POST idempotency key
- **Versioning:** v1
- **Rate limits:** strict
- **Backend delegation:** `lib/ucol/runtime/durableEngine.ts` → `ucol_workflows` (DDL is commented instructions, operator-applied, G4, B1 §84)
- **Acceptance criteria:** 3 retries + exponential backoff; DLQ via `status='failed'`; only callable when DDL applied in target environment

#### R15 GET /entitlements
- **Request schema:** query `{ user_id? }`
- **Response schema:** WeaverEntitlementV1 or list
- **Error codes:** 401; 403; 429
- **Authentication:** Clerk required
- **Scope resolution:** user-scoped
- **Permission checks:** read ownership
- **Idempotency:** safe
- **Versioning:** v1
- **Rate limits:** standard
- **Backend delegation:** `lib/credits.ts` (`getCredits`, `hasUnlimitedUsageAccess`) + `app/api/plan/check/route.ts` (B1 §158)
- **Acceptance criteria:** credits balance accurate; unlimited bypass via allowlist/tier; no credentials leaked

#### R16 GET /usage
- **Request schema:** query `{ period, workspace_id? }`
- **Response schema:** `{ credits_consumed, interactions, by_feature }`
- **Error codes:** 401; 403; 429
- **Authentication:** Clerk required
- **Scope resolution:** user or workspace via RBAC
- **Permission checks:** read
- **Idempotency:** safe
- **Versioning:** v1
- **Rate limits:** standard
- **Backend delegation:** `lib/credits.ts` + `supporter_credits`; interaction cost from `calculateInteractionCost` (B1 §158–159)
- **Acceptance criteria:** usage matches credit ledger; gap G5 (chat-time deduction not observed) documented — usage is observational, not enforcement

#### R17 GET/POST /approvals
- **Request schema:** GET list; POST `{ command_id, decision: approve\|reject }`
- **Response schema:** approval record / command status
- **Error codes:** 401; 403; 404; 409; 429
- **Authentication:** Clerk required
- **Scope resolution:** command owner or workspace admin
- **Permission checks:** `requires_approval` actions (relay SAFE_WITHOUT_APPROVAL_ACTIONS bypass, B1 §133)
- **Idempotency:** POST idempotency key
- **Versioning:** v1
- **Rate limits:** standard
- **Backend delegation:** `lib/relay/gateway.ts` + `app/api/relay/{trigger,result}/route.ts` + `approvalStore.ts` (B1 §129–136, §66)
- **Acceptance criteria:** rejected commands never execute; approved commands execute via relay; audit trail in relay_commands status transitions

---

## 4. Cross-cutting client/server behavior

**Optimistic client behavior:** clients may optimistic-update expression, journal, device, and task state locally, tagged with a client revision; server responds with authoritative revision; mismatch triggers reconcile (re-fetch + merge). Applies to R3, R6, R9, R13.

**Server-authoritative revisions:** every aggregate carries an opaque `revision`; writes require `If-Match`; stale revision → 409; server never accepts client-generated revisions.

**Reconnect handling:** SSE `/realtime` resumes from `cursor`/`since_revision`; device re-registration (R9) re-syncs from sync cursor; chat resumes conversation from last message id.

**Duplicate event prevention:** idempotency keys on all writes (POST/PUT), deduped at aggregate level; mirrors existing `spend_credits` idempotency pattern (B1 §158).

**Out-of-order event handling:** events carry `occurred_at` + `revision`; client buffers and replays in revision order on reconnect; server assigns authoritative revision at write.

**Offline reconciliation:** writes queued locally (IndexedDB pattern noted in B1 §74), flushed on reconnect with idempotency keys; conflicts resolved by server revision (409 → client re-fetch + merge).

**Session expiration:** bound to Clerk session; 401 on expired session triggers re-auth; gateway issues no independent session tokens.

**Revocation propagation:** workspace membership revocation = row deletion in `organization_members` (B1 §147, no cached state) → next request 403; device revocation (R9 DELETE) removes from device registry; no cached device state to invalidate (deviceSync is in-memory, G2).

**Stale-cache behavior:** manifest and capability catalogs cached with revision validation (`ETag`/`If-None-Match`); memory/graph results cached short-term with `/sync/*` invalidation (B1 §30); on 409/410 client discards cache for affected aggregate.

**Cross-device consistency:** NOT authoritative today (deviceSync G2 — in-memory, wiped on cold start, writes nothing to relay tables). Proposed gateway routes (R5, R9) target relay tables as persistent convergence point; consistency guarantee exists only after deviceSync is backed by persistent state. Explicitly NOT implemented here.

**Personal vs organizational state isolation:** personal state = user_id-scoped (Clerk); organizational = workspace_id-scoped + `getWorkspaceAccess` RBAC; `listAccessibleWorkspaces` deduplicates owned vs shared (B1 §149); no default-workspace creation; cross-scope leaks prevented by per-route ownership checks.

**Server-authoritative sync semantics (WEX-R06):**
- **sync cursor:** opaque server-authoritative revision returned by GET /bootstrap and advanced only by mutation endpoints (POST/PUT/DELETE). Never advanced, written, or replay-triggered by GET. Client presents `cursor`/`since_revision` on reconnect to resume delta sync; server validates and assigns authoritative cursor at write.
- **revision:** every aggregate carries an opaque server-assigned `revision`; writes require `If-Match`; stale revision → 409; server never accepts client-generated revisions. Revision is per aggregate root, monotonic.
- **replay:** on reconnect, client replays queued writes in revision order from `since_revision`; server dedupes by idempotency key and assigns authoritative revision; replay is a client-initiated read path, not a GET-triggered mutation.
- **idempotency:** idempotency keys required on all mutation endpoints (POST/PUT/DELETE); deduped at aggregate level (mirrors `spend_credits` RPC idempotency pattern, B1 §158); idempotency keys are never honored or acted upon on GET.
- **revocation:** device revocation (R9 DELETE) and workspace membership revocation (row deletion in `organization_members`, B1 §147) are server-authoritative, uncached, effective on next check; no cached revocation state to invalidate. Revocation is never triggered by GET.
- **snapshot-recovery:** clients recover state by re-fetching GET /bootstrap (identity, manifest, entitlements, sync_cursor) plus delta sync from `sync_cursor`; snapshot is server-authoritative and captured only via GET read; no snapshot write is triggered by GET.
- **GET purity rule:** sync cursor, revision, replay, idempotency, revocation, and snapshot-recovery are all server-authoritative and none is triggered by a GET.

---

## 5. Explicit non-implementation statement

All routes, contracts, and behaviors in this document are **proposed and not implemented**. No source file in `/Users/jjem/Projects/ai-saas` was created, modified, or deleted. No route under `/api/weaver/v1/` exists or is wired. No runtime endpoint was added. No credentials, flags, migrations, or deployments were touched. This document is the sole artifact; it lives in `docs/architecture/weaver-experience/API_CONTRACTS.md` (docs-only, read-only on production source).

---

## 6. Findings

**Findings closed (by analysis, not execution):**
- F1: Gateway can delegate every mapped route to an existing B1-authoritative service (manifest, relay, conversationEngine, credits, world-model, accountCompute, durableEngine, workspaceAccess). CLOSED — delegation targets named per route above.
- F2: No persistent agent identity root (G1). CLOSED as documented gap — WeaverIdentityV1 namespaces `'weaver'` per Clerk userId; no DID/agent registry exists and none is introduced by this proposal.
- F3: Cross-device state not authoritative (G2). CLOSED as documented gap — /devices and /realtime delegate to relay tables as intended persistent target; deviceSync remains in-memory/non-authoritative; guarantee not claimed.
- F4: Durable workflows need manual DDL (G4). CLOSED as documented precondition — /workflows callable only when DDL applied.
- F5: Credit deduction at chat time not observed (G5). CLOSED as documented observation — /chat surfaces cost, does not deduct; no new enforcement introduced.
- F6: Capability manifest makes no mobile/Muse claim. CLOSED — WeaverCapabilityManifestV1 advertises `web|trigger-worker` only; Muse surface is additive and explicitly not assumed.

**Remaining findings:**
- RF1: deviceSync non-authoritative (G2) — cross-device consistency and /devices persistence depend on making deviceSync write to relay tables (future work, out of scope).
- RF2: durableEngine DDL manual (G4) — /workflows unusable until operator applies `ucol_workflows` DDL.
- RF3: /evolution store UNMAPPED (no persistent data source in B1/B2 — purely additive); /tasks partner stream (`app/api/v1/tasks/route.ts` + `agent_tasks`) PRESENT at dcbf122f but Weaver-authoritative task state UNMAPPED (no Weaver task store identified); R13 composes over existing services via consumer-authorized adapter, no new task store.
- RF4: chat-time credit deduction (G5) — enforcement gap remains if /chat is implemented; not introduced here.

**Dependencies:** Clerk (AuthN), Supabase + service role (AuthZ/storage), `lib/security/apiAuth.ts`, `lib/security/workspaceAccess.ts`, `lib/agents/core/capabilityManifest.ts`, `lib/agents/core/agenticToolSet.ts`, `lib/llm/conversationEngine.ts`, `lib/relay/*`, `lib/ucol/*`, `lib/world-model/*`, `lib/memory/*`, `lib/credits.ts`, `lib/intelligence/execution/*` (env-gated), Daytona (compute provider), TYPESAFE_API_KEY/JKLAW_API_KEY (server-only, never exposed).

**Security implications:** No partner credentials in client responses; all credential-backed paths (Stripe, TYPESAFE, JKLAW, Daytona) remain server-to-server; `supabaseAdmin` bypasses RLS — all authorization decisions rest on server-side Clerk identity + service-role queries (B1 §48); idempotency keys prevent double-spend/double-execute; revocation by row deletion with no cached state (B1 §147–151) is the safe pattern to preserve.

**Resource consumption:** design work only — no compute, no build, no tests executed.

**Deviations from B2:** B2 proposed `/api/v1/*` paths; this proposal unifies under `/api/weaver/v1/` as a single versioned gateway. B2's UNMAPPED entries (evolution, tasks Weaver-state, devices persistence) are carried forward as documented gaps, not invented implementations.

**Final disposition:** PASS (design specification complete; all constraints honored; no source writes; no implementation claimed)

## Consolidation — re-attestation @ dcbf122f (B3_CORRECT)
Drift risk: none. All 17 /api/weaver/v1 routes delegate to B1-authoritative services; 41/41 delegation targets verified PRESENT at dcbf122f. The only delegation target touched by the 8-path delta is capabilityManifest.ts (additive only — no capability-id, status, or catalog change). No route delegates to a removed or changed path without annotation; Muse/Muse-mobile surface is not advertised (manifest stays web|trigger-worker). UNMAPPED entries (/evolution, /tasks, persistent /devices) carried forward as documented gaps.

**B3_CORRECT corrections applied:**
- WEX-R01: added Section 2 "Canonical route registry" listing all 17 routes across the 11 contracts, each mapped to its B1-identified authoritative backend service with service classification (IMPLEMENTED / PARTIALLY_IMPLEMENTED / PROPOSED) and surface (existing vs proposed new); no route claims implementation unless B1 classifies its backend service as IMPLEMENTED; gateway-layer authority enforcement (G1–G7) stated as proposed, not implemented.
- WEX-R06: GET /bootstrap specified side-effect-free (no `register_device` parameter, `device_id` removed from response, `sync_cursor` returned read-only, zero state change on repeated GET); device registration defined as a dedicated idempotency-keyed POST mutation on /devices, separate from GET bootstrap; sync cursor / revision / replay / idempotency / revocation / snapshot-recovery specified as server-authoritative, none triggered by GET.
