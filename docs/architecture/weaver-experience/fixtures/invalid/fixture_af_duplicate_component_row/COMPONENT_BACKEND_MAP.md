# COMPONENT_BACKEND_MAP.md — UI-to-Backend Traceability Matrix
# Lattice OS Weaver experience (work package B2)
#
# STATUS: DESIGN-ONLY TRACEABILITY. Read-only design work. No source writes,
# no production changes. Proposed endpoints are design proposals, NOT
# implemented features. "UNMAPPED" = no existing authoritative server state
# found in B1 inventory; not invented here.
# WEAVER_EXPERIENCE_IMPLEMENTATION=NOT_AUTHORIZED — all routes/endpoints in
# this document are design proposals, not implemented features; no source
# writes, no runtime changes.
#
# Repository: /Users/jjem/Projects/ai-saas
# Branch inspected: documentation/wvr-par-01-reconciliation; checkout HEAD abc4b2d768c4acb70381876f28edb2ef9c907d25
# Submission status: committed abc4b2d7 on documentation/wvr-par-01-reconciliation, pushed to origin; PR #582 head = abc4b2d7, OPEN/draft vs main, awaiting independent re-review.
# Baseline (origin/main): dcbf122f18292775c343064d1ac90d4dcee014db — remote main HEAD verified; local main 80c49ad6c6c01f6f665b839695b6f26135041a54 is a strict ancestor (clean fast-forward, 54 commits, 93 files +7191/−1131); all mapped paths content-identical between 80c49ad6..dcbf122f trees
# Evidence: B1 = BACKEND_SOURCE_INVENTORY.md (commit-pinned to dcbf122f); re-attested for this consolidation
#
# Column legend:
#   CID           : Component ID (per-experience prefix GP/WE/AP/LO)
#   Component     : UI component / surface
#   User intent   : What the user is trying to do
#   Client owner  : React state / hook / module owning client-side state
#   Server state  : Authoritative server-side state (or UNMAPPED)
#   Existing src  : Existing source location in repo (or none)
#   Proposed API  : Design-proposed endpoint (not implemented)
#   Persistent DS : Persistent data source (or UNMAPPED)
#   AuthN / AuthZ : Authentication / Authorization mechanism
#   Entitlement   : Plan/feature gate required
#   Runtime gate  : Runtime capability gate required
#   Qualification : Qualification gate (pre-flight checks)
#   Loading / Empty / Offline / Error : UI behavior states
#   Sync          : Synchronization mechanism
#   Acceptance    : Acceptance tests (design-level)

---

## Genesis Pulse — Free tier (mobile concept)

| CID | Component | User intent | Client owner | Server state | Existing src | Proposed API | Persistent DS | AuthN | AuthZ | Entitlement | Runtime gate | Qualification | Loading | Empty | Offline | Error | Sync | Acceptance |
|-----|-----------|-------------|--------------|--------------|--------------|--------------|---------------|-------|-------|-------------|--------------|---------------|---------|-------|---------|-------|------|------------|
| GP-01 | Pulse expression | Express current pulse/mood/state | Pulse input state (local) | Pulse record (user-scoped) | app/api/memory/events/route.ts | POST /api/weaver/v1/pulse | memory_bank / wm_events |
| GP-01 | Pulse expression | Express current pulse/mood/state | Pulse input state (local) | Pulse record (user-scoped) | app/api/memory/events/route.ts | POST /api/weaver/v1/pulse | memory_bank / wm_events | Clerk session | ownership (memoryEvents) | Free | none | session valid | skeleton | "No pulse yet" | queue locally | toast + retry | /api/sync/conversation | pulse stored + retrievable |
| GP-02 | Discover mode | Browse recommended discoveries | Discover feed state | Discovery items | UNMAPPED | UNMAPPED | UNMAPPED | Clerk | none | Free | manifest: workspace_discovery | feature flag | skeleton | "Nothing to discover" | cached list | error banner | /api/sync/memory | feed returns ≥1 item |
| GP-03 | Explore | Explore feature gallery | EXPLORE_FEATURES (explore-config.tsx) | Feature catalog | components/explore/explore-config.tsx | UNMAPPED | UNMAPPED | Clerk | read | Free | none | none | skeleton | empty gallery | static samples | fallback to samples | none | gallery renders |
| GP-04 | Sense | Sense ambient/device signals | Sensor state (local) | Sensor readings | lib/relay/gateway.ts (relay_observations) | GET /api/weaver/v1/sense | relay_observations | Clerk | device ownership | Free | relay available | device registered | skeleton | "No signals" | last-read cache | toast | /api/sync/devices | observations returned |
| GP-05 | Play | Play in sandbox mode | Play session state | Play session | UNMAPPED | UNMAPPED | UNMAPPED | Clerk | create | Free | execution plane env-gated OFF | none | skeleton | "Start playing" | queue | error banner | none | session creatable |
| GP-06 | Reframe | Reframe a pulse/insight | Reframe draft state | Reframe record | app/api/memory/extend/route.ts | POST /api/weaver/v1/reframe | memory_bank | Clerk | ownership | Free | none | source pulse exists | skeleton | "Nothing to reframe" | local draft | toast | /api/sync/conversation | reframe stored |
| GP-07 | Gesture interactions | Gesture-driven navigation | Gesture handler state | none (client-only) | components/chat/Composer.tsx | none | none | Clerk | none | Free | none | touch capable | none | none | works offline | none | none | gestures respond |
| GP-08 | Premium chat entry | Entry to premium chat | Paywall state (PaywallPage) | plan entitlement | components/explore/PaywallPage.tsx; app/api/plan/check/ | GET /api/weaver/v1/plan/check | supporter_credits / plan | Clerk | read | Premium | none | plan check OK | skeleton | paywall shown | cached | error → free tier | none | paywall enforces |
| GP-09 | Development state | View personal evolution progress | Progress state | evolution milestone | UNMAPPED | UNMAPPED | UNMAPPED | Clerk | read | Free | none | milestone schema | skeleton | "No milestones" | cached | error banner | /api/sync/memory | milestones listed |
| GP-10 | Evolution state | View evolution timeline | Timeline state | evolution events | UNMAPPED | UNMAPPED | UNMAPPED | Clerk | read | Free | none | event schema | skeleton | "No events yet" | cached | error banner | /api/sync/memory | events listed |

## Weaver Evolution — Personal Intelligence (mobile concept)

| CID | Component | User intent | Client owner | Server state | Existing src | Proposed API | Persistent DS | AuthN | AuthZ | Entitlement | Runtime gate | Qualification | Loading | Empty | Offline | Error | Sync | Acceptance |
|-----|-----------|-------------|--------------|--------------|--------------|--------------|---------------|-------|-------|-------------|--------------|---------------|---------|-------|---------|-------|------|------------|
| WE-01 | Pulse-to-perception transition | Transition pulse to perception | Transition state | perception record | UNMAPPED | UNMAPPED | UNMAPPED | Clerk | create | Personal Intelligence | agentic mode available | pulse exists | skeleton | "No perception" | queue | toast | /api/sync/conversation | perception created |
| WE-02 | Signal status | View signal health | Signal status state | signal status | lib/relay/gateway.ts (relay_observations) | GET /api/weaver/v1/signal/status | relay_observations | Clerk | device ownership | Personal Intelligence | relay available | device online | skeleton | "No signals" | last-read | toast | /api/sync/devices | status returned |
| WE-03 | Sensor capability status | View sensor capabilities | Capability state | capability status | lib/agents/core/capabilityManifest.ts | GET /api/weaver/v1/sensors/capabilities | ucol_tool_registry | Clerk | read | Personal Intelligence | capability manifest | manifest resolved | skeleton | "No sensors" | cached | error banner | none | capabilities listed |
| WE-04 | Journal | Read/write journal entries | Journal state | journal entries | app/api/memory/episodic/route.ts | GET/POST /api/weaver/v1/journal | memory_bank | Clerk | ownership | Personal Intelligence | none | journal scope | skeleton | "No entries" | local draft | toast | /api/sync/memory | entry persisted |
| WE-05 | Environmental pulse | View ambient environmental pulse | Env pulse state | env pulse | lib/relay/gateway.ts | GET /api/weaver/v1/pulse/environmental | relay_observations | Clerk | read | Personal Intelligence | relay | sensors present | skeleton | "No environmental data" | cached | toast | /api/sync/devices | pulse returned |
| WE-06 | Nearby devices | Discover nearby devices | Device list state | nearby devices | lib/deviceSync.ts (in-memory, NOT authoritative) | GET /api/weaver/v1/devices/nearby | UNMAPPED (deviceSync not authoritative — G2) | Clerk | device read | Personal Intelligence | device sync | device registered | skeleton | "No nearby devices" | cached | error banner | /api/sync/devices | device list returned |
| WE-07 | Personal memory | Inspect personal memory | Memory state | memory nodes/edges | lib/memory/graphStore.ts; app/api/memory/list/ | GET /api/weaver/v1/memory | memory_bank, graph_nodes/edges | Clerk | ownership | Personal Intelligence | memory RPCs deployed | memory scope | skeleton | "No memory" | cached | toast | /api/sync/memory | graph queryable |
| WE-08 | Conversation | Chat with Weaver | Conversation state (Composer, useChatStream) | conversation messages | app/api/conversations/route.ts; lib/llm/conversationEngine.ts | POST /api/weaver/v1/conversation | conversation messages | Clerk | requireAuth | Personal Intelligence | agentic/prepared mode | workspaceId for agentic | skeleton | "Start a conversation" | local cache | error + retry | /api/sync/conversation | message sent + received |
| WE-09 | Vision development | Track vision capability progress | Vision progress | vision milestone | UNMAPPED | UNMAPPED | UNMAPPED | Clerk | read | Personal Intelligence | capability manifest | milestone defined | skeleton | "Not started" | cached | error banner | /api/sync/memory | milestone visible |
| WE-10 | Voice development | Track voice capability progress | Voice progress | voice milestone | UNMAPPED | UNMAPPED | UNMAPPED | Clerk | read | Personal Intelligence | capability manifest | milestone defined | skeleton | "Not started" | cached | error banner | /api/sync/memory | milestone visible |
| WE-11 | Verified capability milestones | View verified milestones | Milestone state | verified capability records | capabilityManifest.ts (connected_verified) | GET /api/weaver/v1/capabilities/verified | capability manifest + credentials | Clerk | read | Personal Intelligence | verified requires complete record | verification record | skeleton | "No verified milestones" | cached | error banner | none | milestones listed |

## Agent Pro — Advanced/Business (mobile concept)

| CID | Component | User intent | Client owner | Server state | Existing src | Proposed API | Persistent DS | AuthN | AuthZ | Entitlement | Runtime gate | Qualification | Loading | Empty | Offline | Error | Sync | Acceptance |
|-----|-----------|-------------|--------------|--------------|--------------|--------------|---------------|-------|-------|-------------|--------------|---------------|---------|-------|---------|-------|------|------------|
| AP-01 | Authorized tool catalog | Browse authorized tools | Tool catalog state | tool catalog | lib/agents/core/agenticToolSet.ts | GET /api/weaver/v1/tools/authorized | ucol_tool_registry | Clerk | manifest-gated | Agent Pro | agentic_harness available | manifest resolved | skeleton | "No tools" | cached | error banner | none | catalog matches manifest |
| AP-02 | Code tools | Execute code tools | Code tool state | code execution | app/api/code-builder/{build,stream}/ | POST /api/weaver/v1/tools/code | execution artifacts | Clerk | ownership + sandbox | Agent Pro | execution plane (Daytona) | VM ready | skeleton | "No code run" | queue | toast + retry | none | code executes |
| AP-03 | Data tools | Query/transform data | Data tool state | data tool results | lib/ucol/toolRegistry.ts (supabase target) | POST /api/weaver/v1/tools/data | query results | Clerk | workspace access | Agent Pro | tool binary in PATH | tool registered | skeleton | "No data source" | cached | toast | none | query returns |
| AP-04 | Web research | Run background web research | Research state | research job | capabilityManifest.ts (background_web_research) | POST /api/weaver/v1/research/web | research output | Clerk | manifest-gated | Agent Pro | TYPESAFE_API_KEY | research job queued | skeleton | "No research" | cached | toast | none | research completes |
| AP-05 | File access | Access workspace files | File state | file metadata | app/api/files/preview/route.ts; harness read_file | GET /api/weaver/v1/files | workspace files | Clerk | workspace_access | Agent Pro | harness read_file | workspace backed | skeleton | "No files" | cached | toast | /api/sync/memory | file listed |
| AP-06 | Artifact creation | Create artifacts | Artifact state | artifact records | app/api/conversations/[id]/runs/route.ts | POST /api/weaver/v1/artifacts | artifact store | Clerk | ownership | Agent Pro | artifact creation | run context | skeleton | "No artifacts" | local draft | toast | /api/sync/conversation | artifact created |
| AP-07 | Compute status | View compute allocation | Compute status | account VM state | lib/intelligence/execution/accountCompute/*; app/api/account/compute/ | GET /api/weaver/v1/compute/status | account_compute VMs | Clerk | getWorkspaceAccess | Agent Pro | ENABLE_ACCOUNT_COMPUTE | VM provisioned | skeleton | "No compute" | cached | toast | none | status accurate |
| AP-08 | Runtime allocation | Allocate runtime | Allocation state | runtime reservation | lib/intelligence/execution/reservation.ts | POST /api/weaver/v1/runtime/allocate | reservation RPCs | Clerk | workspace member+ | Agent Pro | lifecycle env-gated | reservation CAS | skeleton | "No allocation" | queued | toast | none | allocation confirmed |
| AP-09 | Workflows | Manage workflows | Workflow state | workflow runs | lib/ucol/runtime/durableEngine.ts (ucol_workflows, manual DDL — G4) | POST /api/weaver/v1/workflows | ucol_workflows | Clerk | workspace access | Agent Pro | durable engine | DDL applied | skeleton | "No workflows" | cached | toast | /api/sync/memory | workflow runs |
| AP-10 | Tasks | Manage tasks | Task state | task records — UNMAPPED for Weaver (no authoritative Weaver task state) | agent_tasks table + app/api/v1/tasks/route.ts (partner-task infrastructure, not Weaver-authoritative) | /api/weaver/v1/tasks (R13) — consumer-authorized adapter over existing agent_tasks + partner task stream app/api/v1/tasks/[taskId]/stream (B1 inventory; both PRESENT at dcbf122f); NO new task service; task plane NOT duplicated (design-only) | UNMAPPED | Clerk | ownership | Agent Pro | none | task schema | skeleton | "No tasks" | local | toast | /api/sync/conversation | task CRUD via adapter over existing agent_tasks |
| AP-11 | Memory | Inspect workspace memory | Memory state | memory | lib/memory/* | GET /api/weaver/v1/memory/workspace | memory_bank + graph | Clerk | workspace_access | Agent Pro | memory RPCs | workspace backed | skeleton | "No memory" | cached | toast | /api/sync/memory | memory queryable |
| AP-12 | Devices | Manage devices | Device state | device registry | lib/deviceSync.ts (in-memory — G2); app/api/sync/devices/ | GET /api/weaver/v1/devices | UNMAPPED (not authoritative — G2) | Clerk | device ownership | Agent Pro | device sync | device registered | skeleton | "No devices" | cached | error banner | /api/sync/devices | devices listed |
| AP-13 | Actions | Execute actions | Action state | relay commands | lib/relay/gateway.ts; app/api/relay/{trigger,result}/ | POST /api/weaver/v1/actions | relay_commands | Clerk | requires_approval | Agent Pro | relay | command queued | skeleton | "No actions" | queued | toast | /api/sync/devices | action executed |
| AP-14 | Conversation | Chat (Pro mode) | Conversation state | conversation | app/api/conversations/route.ts; conversationEngine.ts | POST /api/weaver/v1/conversation/pro | conversation messages | Clerk | requireAuth | Agent Pro | agentic mode | workspaceId | skeleton | empty | local | error + retry | /api/sync/conversation | message sent |
| AP-15 | Plan and usage | View plan/credits | Plan state | credits/plan | lib/credits.ts; app/api/plan/check/ | GET /api/weaver/v1/plan/usage | supporter_credits | Clerk | read | Agent Pro | none | plan check | skeleton | "No plan" | cached | error banner | none | usage accurate |
| AP-16 | Teams | Manage team/workspace | Team state | workspace membership | lib/security/workspaceAccess.ts; app/api/workspaces/ | GET/POST /api/weaver/v1/teams | workspaces + organization_members | Clerk | RBAC (owner/admin/member/viewer) | Agent Pro | workspace backed | membership accepted | skeleton | "No team" | cached | error banner | /api/sync/memory | membership accurate |
| AP-17 | Notifications | View notifications | Notification state | notifications | UNMAPPED | UNMAPPED | UNMAPPED | Clerk | ownership | Agent Pro | none | none | skeleton | "No notifications" | cached | toast | /api/sync/conversation | notifications listed |
| AP-18 | Settings | Configure settings | Settings state | user settings | app/api/settings/{claim,digest,keys,partner-keys}/ | GET/PUT /api/weaver/v1/settings | user_settings table | Clerk | ownership | Agent Pro | none | settings schema | skeleton | defaults | cached | error banner | none | settings persist |

## Lattice OS — Web / Desktop

| CID | Component | User intent | Client owner | Server state | Existing src | Proposed API | Persistent DS | AuthN | AuthZ | Entitlement | Runtime gate | Qualification | Loading | Empty | Offline | Error | Sync | Acceptance |
|-----|-----------|-------------|--------------|--------------|--------------|--------------|---------------|-------|-------|-------------|--------------|---------------|---------|-------|---------|-------|------|------------|
| LO-01 | World Model visualization | Inspect world model | World model view | world state / trust tiers | lib/world-model/types.ts; DeltaEngine.ts | GET /api/weaver/v1/world-model | wm_events + graph | Clerk | read | Lattice OS | world model | trust schema | skeleton | "Empty model" | cached | toast | /api/sync/memory | graph renders |
| LO-02 | Delta Engine observations/corrections | Review deltas/corrections | Delta view | delta events | lib/world-model/delta/DeltaEngine.ts | GET /api/weaver/v1/delta | wm_events (event-sourced) | Clerk | read | Lattice OS | DeltaEngine | delta schema | skeleton | "No deltas" | cached | toast | /api/sync/memory | deltas listed |
| LO-03 | Decision Plane | View decision proposals | Decision dossier state | decision events | lib/intelligence/decision/contracts/index.ts; shadowRouter.ts | GET /api/weaver/v1/decision | DecisionEvent evidence | Clerk | read | Lattice OS | shadow/canary non-blocking | dossier complete | skeleton | "No decisions" | cached | toast | none | decision visible |
| LO-04 | Memory inspection | Deep-inspect memory | Memory inspector state | memory + graph | components/memory/MemoryControlPanel.tsx; lib/memory/graphStore.ts | GET /api/weaver/v1/memory/inspect | memory_bank + graph_nodes | Clerk | ownership | Lattice OS | memory RPCs | memory scope | skeleton | "No memory" | cached | toast | /api/sync/memory | inspection returns |
| LO-05 | Device management | Manage devices | Device manager state | devices | app/api/sync/devices/route.ts; lib/deviceSync.ts (G2) | GET/PUT /api/weaver/v1/devices | UNMAPPED (not authoritative — G2) | Clerk | device ownership | Lattice OS | device sync | device registered | skeleton | "No devices" | cached | error banner | /api/sync/devices | devices manageable |
| LO-06 | Research and development | Run R&D tasks | R&D state | research artifacts | capabilityManifest.ts (background_web_research) | POST /api/weaver/v1/rd | research output | Clerk | manifest-gated | Lattice OS | TYPESAFE_API_KEY | job queued | skeleton | "No R&D" | cached | toast | none | artifact produced |
| LO-07 | Runtime management | Manage runtimes | Runtime manager state | runtime lifecycle | lib/intelligence/execution/* (env-gated OFF) | POST /api/weaver/v1/runtime | account_compute VMs | Clerk | getWorkspaceAccess | Lattice OS | ENABLE_ACCOUNT_COMPUTE_LIFECYCLE | VM ready | skeleton | "No runtime" | cached | toast | none | lifecycle op succeeds |
| LO-08 | Workspace/org governance | Govern workspace/org | Governance state | workspace/org config | lib/security/workspaceAccess.ts; app/api/workspaces/[workspaceId]/ | GET/PUT /api/weaver/v1/governance | workspaces + org_members | Clerk | RBAC (owner/admin required) | Lattice OS | workspace backed | accepted membership | skeleton | "No org" | cached | error banner | /api/sync/memory | governance accurate |

---

## Cross-cutting existing source locations referenced

- Authentication: lib/security/apiAuth.ts (requireAuth/requireOwnership), app/api/auth/user/route.ts, lib/ucol/sessionHandler.ts — Clerk, no middleware (B1 §3, §44)
- Capability manifest: lib/agents/core/capabilityManifest.ts — identity 'weaver', 8 capability ids, statuses available/unavailable/unsupported/unknown (B1 §50-58)
- Agentic tool set: lib/agents/core/agenticToolSet.ts — 22 tools, manifest-gated (B1 §60-66)
- Conversation engine: lib/llm/conversationEngine.ts — dual agentic+prepared, credit cost telemetry (no deduction observed — G5) (B1 §68-74)
- UCOL: lib/ucol/* — routing, session, memory, durableEngine (manual DDL — G4) (B1 §77-85)
- Decision plane: lib/intelligence/decision/* — Jev, canary, lease, shadow (non-blocking) (B1 §87-95)
- Execution plane: lib/intelligence/execution/* — Daytona, account compute, guest supervisor (env-gated OFF) (B1 §97-105)
- World model: lib/world-model/* — TrustTier, DeltaEngine, trustTag (B1 §107-113)
- Memory: lib/memory/* — memory_bank, graphStore, vectorStore, RPC-dependent (B1 §115-121)
- Relay: lib/relay/* — relay_commands/sessions/observations (B1 §129-136)
- Device sync: lib/deviceSync.ts — in-memory Map, NOT authoritative, no cross-device convergence (G2) (B1 §138-142)
- Workspace access: lib/security/workspaceAccess.ts — owner/admin/member/viewer RBAC (B1 §144-151)
- Subscription/credits: lib/credits.ts, lib/subscription/* — credit economy, idempotent spend (B1 §153-159)
- UI surfaces: app/weaver/page.tsx, components/weaver/cli-instruction-card.tsx, components/explore/{explore-config,PaywallPage,ExploreDemo}.tsx, components/chat/{Composer,RuntimeStatusBar,useSessionSync,useChatStream}.tsx, components/memory/*, components/harness/*, components/workspace/SMEWorkspace.tsx, components/workspaces/ContextualNudge.tsx
- API routes: app/api/{weaver,sync,account/compute,plan/check,memory,relay,conversations,code-builder,workspaces,settings}/*

---

## Gaps carried forward from B1 (design implications, not implemented)

- G1: No persistent agent identity root — identity is literal 'weaver' + Clerk userId; no DID/agent principal registry.
- G2: Cross-device state not authoritative — deviceSync.ts in-memory, wiped on cold start, writes nothing to relay tables.
- G3: Decision leases in-process only (module-level Map), die with lambda.
- G4: Durable UCOL workflows need manual DDL (ucol_workflows CREATE TABLE is commented instructions).
- G5: Credit deduction at chat time not observed in conversationEngine flow; RPC increment_credits does not prevent negative balance.

End of matrix.

## Consolidation — re-attestation @ dcbf122f
Drift risk: none. All B2-mapped routes verified PRESENT at dcbf122f. Of the 8 delta paths, three touch B2-mapped surfaces and are all stricter, not newly exposed: app/api/conversations/new/route.ts (conversation creation narrowed to ownership-verified workspaces), app/api/workspaces/[workspaceId]/route.ts (RBAC-gated GET, ownership-guarded PATCH), lib/agents/core/capabilityManifest.ts (additive intellectualDepth parameter only; capability catalog and statuses unchanged). No B2-mapped route was removed; no component maps to a changed/removed route without annotation. Gap annotations (G2 deviceSync non-authoritative, G4 durableEngine manual DDL) unchanged.

## WEX-R01 / WEX-R04 — B2 correction: canonical route registry + task-management reclassification

### WEX-R01 — Canonical unified API route registry: /api/weaver/v1/ (B3 API_CONTRACTS.md)
- Canonical registry: /api/weaver/v1/ is the single canonical API route registry for all Weaver experience components, per B3 API_CONTRACTS.md (design proposal only; scratch artifact, never production source). Every Proposed API value in this matrix now references /api/weaver/v1/<route>, or is marked UNMAPPED ("none" = client-only surface, no API).
- WEAVER_EXPERIENCE_IMPLEMENTATION=NOT_AUTHORIZED: every route in this matrix is a design proposal, not an implemented feature; no route under /api/weaver/v1/ exists or is wired; no source writes, no runtime changes.
- B1 re-inventory @ dcbf122f — 8 changed paths: Telegram RCE surface removed (telegram/webhook); PayPal credit issuance fail-closed (webhooks/paypal, HTTP 402); remaining 6 narrowed (approval/resume, conversations/new, tasks/[taskId]/stream, workspaces/[workspaceId], workspaces/[workspaceId]/harness/grants, capabilityManifest — additive intellectualDepth only). None of the 8 intersects a B2-mapped component route in this matrix (no telegram/paypal routes referenced), so no repointing was required; annotated here. No component maps to a removed/changed route without annotation.
- Maps to B1-identified existing services (authoritative server state present per Server state / Persistent DS cells — not UNMAPPED): GP-01, GP-03, GP-04, GP-06, GP-08, WE-02, WE-03, WE-04, WE-05, WE-07, WE-08, WE-11, AP-01–09, AP-11, AP-13–16, AP-18, LO-01–04, LO-06–08 (34 components).
- Genuinely UNMAPPED — no existing authoritative server state found in B1; not invented here: GP-02, GP-05, GP-07 (client-only, no API), GP-09, GP-10, WE-01, WE-06 (deviceSync non-authoritative, G2), WE-09, WE-10, AP-12 (deviceSync non-authoritative, G2), AP-17, LO-05 (deviceSync non-authoritative, G2) (12 components). AP-10 is classed under WEX-R04 (UNMAPPED-to-new-endpoint via adapter), excluded from both counts. 34 + 12 + 1 = 47 rows reconciled (GP-01–10, WE-01–11, AP-01–18, LO-01–08).
- Classification basis: this matrix's Server state / Persistent DS cells; "UNMAPPED" or "not authoritative — G2" means no backend state, not invented.

### WEX-R04 — Task-management classification (AP-10 "Tasks") — CLOSED
- Reclassified: AP-10 is UNMAPPED-to-new-endpoint, not a new task service. Proposed: /api/weaver/v1/tasks (R13) — consumer-authorized adapter over existing agent_tasks + partner task stream app/api/v1/tasks/[taskId]/stream (B1 inventory; both PRESENT at dcbf122f); NO new task service; task plane NOT duplicated (design-only).
- The task plane is NOT duplicated: no new task service, no new authoritative Weaver task state, no new persistent data source; the adapter composes existing services under consumer authorization.
- AP-10: Server state annotated "task records — UNMAPPED for Weaver"; Persistent DS remains UNMAPPED; Proposed API is the adapter path (not POST /api/v1/tasks as a new endpoint).