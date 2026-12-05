# BACKEND SOURCE & AUTHORITY INVENTORY — LATTICE OS
**Work package:** B1 — Track B re-inventory against correct baseline (origin/main). Documentation-only inventory: no source writes, no commits, no branch switches, no runtime/schema/billing/flag/deploy changes.
**Repository:** /Users/jjem/Projects/ai-saas
**Remote:** origin https://github.com/invidias-codem/ai-saas.git
**Checkout branch (protected; not switched):** blacksmith-migration-9197282
**HEAD (checkout):** d3538784d32933588379d1e6c1661e848964cdf2 — "Migrate workflows to Blacksmith" (3 blacksmith commits on top of local main)
**Local main SHA:** 80c49ad6c6c01f6f665b839695b6f26135041a54 — "docs(pilots): define commercial foundation and first agent C0 slice"
**Baseline (origin/main):** dcbf122f18292775c343064d1ac90d4dcee014db — "Merge pull request #575 from invidias-codem/blacksmith-migration-9197282" (merge commit; parents 9197282b61951e48c05a7bc7ea0609d181d56815 and d3538784d32933588379d1e6c1661e848964cdf2)
**Working tree vs baseline:** tree(d3538784) == tree(dcbf122f) byte-identical — `git diff-tree -r` returns 0 differing entries. The working tree is *content-identical* to origin/main; the only divergence is commit metadata (non-merge branch head d3538784 vs its merge commit dcbf122f into main). No file-level uncertainty remains between the checkout and origin/main.
**Untracked artifacts (pre-existing, not created by this task):** go1.27.4.darwin-amd64.tar.gz, packages/ucol-node/dist/
**Method:** read-only `git ls-tree` / `git cat-file` / `git merge-base` / `git diff` pinned to dcbf122f; on-disk reads verified identical to the dcbf122f tree. No checkout, merge, branch switch, commit, or source modification.

---

## Classification vocabulary (source presence ≠ production availability)
- IMPLEMENTED — source present, typed, wired into callers; production behavior subject to env flags/secrets as noted.
- PARTIALLY_IMPLEMENTED — present and functional in part, but gated, scaffolded, or defective in a way that limits production use.
- FEATURE_GATED — implemented but behind an env flag/entitlement that defaults off.
- UNQUALIFIED — present but not verifiable as working (compile defect, no integration, no tests).
- PROPOSED — designed/documented in source with no execution path.
- BLOCKED — present but cannot run in current configuration (missing dependency/table/secret/qualification).

---

## 1. Git authority & drift (verified at dcbf122f)

- `git merge-base --is-ancestor 80c49ad6c6c01f6f665b839695b6f26135041a54 dcbf122f18292775c343064d1ac90d4dcee014db` → **YES**. Merge-base of 80c49ad6 and dcbf122f = 80c49ad6, so local main is a strict prefix of origin/main history; 80c49ad6..dcbf122f is a clean fast-forward lineage.
- `git merge-base --is-ancestor dcbf122f ... 80c49ad6` → **NO** (dcbf122f is not an ancestor of local main; trivially, dcbf122f is an ancestor of itself).
- Delta 80c49ad6 → dcbf122f: **54 commits, 93 files changed, +7191/−1131** (matches WVR-PAR-01: 93 files / ~7191 insertions).
- origin/main dcbf122f is a **merge commit** ("Merge pull request #575 ... blacksmith-migration-9197282"). Its tree is identical to d3538784's tree, so every enumerated path below reads the same content at the working tree and at origin/main.
- Route surface: **185 `route.ts` files under `app/api/` at dcbf122f** (verified `git ls-tree -r dcbf122f -- app/api | grep route\.ts$`; the prior B1 doc's 186 was a recount discrepancy resolved to 185 at this pin).
- No Next.js middleware at the app root (`find middleware*` returns only `__tests__/contracts/*` and `node_modules`); authentication is enforced per-route and per-session via Clerk, not by edge middleware.

---

## 2. API routes — app/api/ (185 route.ts files at dcbf122f)
Classification: **IMPLEMENTED** (Next.js App Router route surface; third-party webhook delivery depends on provider secrets being configured).

Auth & identity: `app/api/auth/user/route.ts` (GET → Clerk `auth()`/`currentUser()`, 401 when no `userId`), `app/api/webhooks/clerk/route.ts`.
Chat/conversation: `app/api/chat/route.ts`, `app/api/chat/sync-guest/route.ts`, `app/api/conversation/route.ts`, `app/api/conversations/route.ts`, `app/api/conversations/new/route.ts`, `app/api/conversations/[id]/route.ts`, `app/api/conversations/[id]/runs/route.ts`, `app/api/conversations/vault/route.ts`, `app/api/sync/conversation/route.ts`.
Memory: `app/api/memory/{id,analytics,backfill,cli,count,delete,episodic,events,extend,feedback,list,preferences,scope,sync}/route.ts`, `app/api/v1/memory/route.ts`, `app/api/harness/embeddings/route.ts`, `app/api/harness/telemetry/route.ts`.
Sync / cross-device: `app/api/sync/devices/route.ts`, `app/api/sync/memory/route.ts`.
Relay: `app/api/relay/{exchange,intent,observe,poll,result,trigger}/route.ts`.
Compute / account: `app/api/account/compute/route.ts`, `app/api/account/compute/guest/route.ts`, `app/api/operating-profiles/route.ts`, `app/api/operating-profiles/default/route.ts`, `app/api/plan/check/route.ts`.
Billing: `app/api/checkout/kofi/route.ts`, `app/api/checkout/kofi/redirect/route.ts`, `app/api/stripe/checkout/route.ts`, `app/api/user/credits/route.ts`, `app/api/webhooks/paypal/route.ts` (see §Delta — credit issuance fail-closed at dcbf122f).
Integrations/webhooks: GitHub (auth/callback/clear/index/repos/status/integrations/...), Slack (auth/callback/command/disconnect/events/interactivity/status/test), Trello, Zapier, Telegram, PayPal, Vercel-logs, Apify, Bluesky.
MCP: `app/api/v1/mcp/{[[...path]],register}/route.ts`.
Cron (21): archive-sweep, blog-weekly, bluesky-{discover,engage,feed-poll,learn,post}, daily-digest, error-resolution, jepa-training-queue, profile-builder, refinery, refresh-truth-scores, slack-indexer, tool-registry-sync, vectorization-drain.
JEPA: `app/api/jepa/{infer,p2p/state,predict,reflect,shadow-probe}/route.ts`.
Workspaces: `app/api/workspaces/{route,default,[workspaceId]/route,{id}/harness/grants,{id}/ingest,{id}/repos,{id}/search,{id}/sources/ingest,{id}/sources/query}`.
Other: analyze-upload, approval/resume, bluesky/post, code, code-builder/{build,stream}, debug-env, documents/*, export, feedback, files/preview, image/*, inngest, internal/*, og, onboarding/*, otel/*, preview/*, referral/capture, settings/*, slack/events, storage/sign, support, test-mcts, telemetry/flush, video/*, wasm-probe, weaver/*, webhooks/*.

---

## 3. Authentication mechanisms
Classification: **IMPLEMENTED** (Clerk-backed; enforcement distributed, no central middleware).

- `lib/security/apiAuth.ts`: `requireAuth()` → Clerk `auth()`; throws `AuthenticationError` (401) / `AuthorizationError` (403); `requireOwnership(userId, resourceId, table, userIdColumn)` verifies Supabase row ownership; test bypass `MOCK_USER_ID` only when `NODE_ENV === 'test'` (documented test-only, production-safe).
- `app/api/auth/user/route.ts`: GET returns `userId`/email/name/imageUrl from Clerk; 401 when unauthenticated.
- `lib/ucol/sessionHandler.ts`: `setupUcolSession()` calls Clerk `requireAuth()` + `currentUser()`, rate-limits via `limitApiEndpoint`, builds the UCOL `UcolRequestPacket` with `trustContext`, and binds `userId` (Clerk) as tenant scope for all downstream dispatch (AgentRouter `dispatchToJKlaw` blocks without `userId`).
- Clerk imports found across `lib/security`, `lib/entitlements`, `lib/conversations/*`, `app/api/v1/mcp/*`, `app/api/settings/*`, `app/api/memory/*`, `app/api/music/*`, `app/api/video/*`, `app/api/referral/capture/route.ts`, and dashboard page components — auth is route-scoped, not gated by a single middleware.
- Security implications: `supabaseAdmin` (service role) is used by `apiAuth.requireOwnership`, `workspaceAccess`, `credits`, `relay`, `memory/vectorStore` — admin clients bypass RLS; every authorization decision in this inventory rests on server-side Clerk identity + service-role queries, never on client-supplied userId except where explicitly re-verified (e.g. `getWorkspaceAccess` takes `userId` from the authenticated session).

---

## 4. Capability manifest — lib/agents/core/capabilityManifest.ts
Classification: **IMPLEMENTED** (server-produced per-request manifest; single source of truth for what the model is told it can do). Unchanged in classification by the dcbf122f delta (additive change only — see §Delta #8).

- `buildCapabilityManifest()`: typed `CapabilityManifest { identity: 'weaver', surface: 'web'|'trigger-worker', resolvedMode, workspaceId, capabilities: Record<8 capability ids, status>, connections }`; statuses `available|unavailable|unsupported|unknown` never collapse into one another; `connected_verified` requires a complete verification record (nonblank method + parseable checkedAt); persisted credential without verification → `unverified`.
- Capability ids: `background_web_research`, `long_term_memory`, `workspace_context`, `agentic_harness`, `workspace_intelligence`, `workspace_source_search`, `workspace_discovery`, `connection_discovery`.
- Agentic mode (`agentic`) gates harness/intelligence/discovery/connection tools; prepared paths use `derivePreparedCapabilityInputs()` over `lib/context/readEnforcement`.
- `buildWeaverSystemInstruction()`: renders capability/connection lines + truthful reporting + citation rules; Weaver identity, "Genie" handled as former name. At dcbf122f gains optional `intellectualDepth` param that prepends a cognitive-expansion instruction (import from `lib/intelligence/cognition/expansion`).
- `logCapabilityResolution()`: best-effort telemetry with requestId/conversationId attribution.
- Consumed by `lib/llm/conversationEngine.ts` and `lib/agents/core/agenticToolSet.ts` (parity contract: web + worker build identical catalogs from identical manifest inputs).

---

## 5. Agentic tool set — lib/agents/core/agenticToolSet.ts
Classification: **IMPLEMENTED** (manifest-gated authorized catalog; 22 tools). The tool set itself is unchanged at dcbf122f; its approval/resume consumer (`app/api/approval/resume/route.ts) was narrowed — see §Delta #1.

- `AGENTIC_TOOLS`: dealSentinel, web_search, research_writer, write_creative_content, search_codebase, generate_music/image/video, harness tools (read_file/write_file/patch_file/execute_command), intelligence tools (discover_documents_secure/extract_text_secure/summarize_repo_secure/semantic_search_secure/query_workspace_sources), workspace tools (workspace_list/workspace_describe), connection tools (connections_list/github_list_repositories).
- `buildAuthorizedToolSet(manifest)`: BASE_TOOL_NAMES always; harness tools iff `agentic_harness === 'available'`; LOCAL intelligence tools refuse at execute-time without `context.ioHarness`; `query_workspace_sources` is server-side, identity-gated, no harness; workspace_list/describe and connections_list/github_list_repositories are server-side, identity-gated (#443/#444).
- `buildAgenticRegistry()` / `resolveAgenticTool()` / `registryFromTools()`: cold-start re-hydration for durable HITL resume — tool definitions are module constants re-registered into a fresh `ToolRegistry` after a serverless cold start.
- `lib/agents/core/registry.ts`, `types.ts`, `schemas.ts`, `reactLoop.ts`, `nimReactLoop.ts`, `orchestrator.ts`, `openaiTools.ts`, `approvalStore.ts`, `prompts.ts` accompany the set (listed, not content-reviewed).

---

## 6. Conversation engine — lib/llm/conversationEngine.ts
Classification: **IMPLEMENTED** (hot path; dual agentic + prepared modes; heavy telemetry/world-model side effects). Unchanged at dcbf122f.

- `generateConversationReply({userId, clerkUser, request, conversationId})`: schema-validated `ConversationRequest` (zod, max 100 messages); resolves agent mode `fast|quality|agentic|reasoning`; builds the capability manifest once (hoisted before the agentic branch so manifest and `prepareContextBundle` cannot drift).
- Agentic branch: requires `workspaceId`; manifest-gated `buildAuthorizedToolSet` registry; NVIDIA NIM Nemotron 3 Ultra (`runNimReactLoop`) when configured + text-only input, Gemini Vertex (`runReActLoop`, `AGENTIC_MODEL`) fallback for multimodal; episodic memory recall via `/api/harness/embeddings` + `ioHarness.searchEpisodicEvents`; org-context resolution from `workspaces`/`organization_members` with RBAC (owner/admin/developer/auditor → permissions incl. `sensitive_tools:use`); optional Trigger.dev durable offload (`dispatchAgentLoopToTrigger`, env-gated by `TRIGGER_SECRET_KEY`).
- Prepared path: budget kill switch (`lib/budget/redisKillSwitch`, Redis-down = fail-open, enforcement gated by `ENABLE_LLM_BUDGET_ENFORCEMENT`), `prepareContextBundle` (conversation/user/graph scopes, research), security audit (`SecurityAgent`, hard block on unsafe prompt), provider fallback router with MiniMax, persona domain gate (hard block / borderline), thought-signature injection onto last assistant turn, WMRT trust tagging (all LLM output UNVERIFIED at write), `captureMemory`, fact extraction, knowledge graph edges, DeltaEngine scoring + benchmark scoring + trust promotion (all in `waitUntil`, non-blocking), context sieve shadow (`CONTEXT_SIEVE_SHADOW`, fail-open, keep-all), OutputCritic / PersonaConsistencyCritic (fire-and-forget, never on hot path), UCOL `classifyQuery` → JKlaw dispatch (fire-and-forget when `JKLAW_API_KEY` set).
- Sovereign telemetry: UDIF 2.0 `emitInteractionAudit` with credit cost from `lib/subscription/credits.calculateInteractionCost`; client IndexedDB persistence + enterprise Supabase flush noted as "wired in later phases" (i.e., not yet authoritative).

---

## 7. UCOL — lib/ucol/ (56 files)
Classification: **IMPLEMENTED** overall (routing, session, memory, tool registry, durable engine scaffold). Unchanged at dcbf122f.

- `lib/ucol/agentRouter.ts`: two-axis routing (task type static table + memory-context confidence override for flexible types only); targets hermes-local/gemini-flash/claude/deepseek/jklaw/context-router/tool:{supabase,gh,firebase}; procedural-memory fast-path (≥0.92 similarity); JKlaw dispatch via internal endpoint (`NEXT_PUBLIC_APP_URL/api/internal/jklaw`, `JKLAW_API_KEY`) or direct twin router (Vast.ai, `JKLAW_TWIN_URL`); timeouts return "outcome unknown" (no ambiguous retries).
- `lib/ucol/routing/decision.ts`: contextual bandit over 9-dim context vector (baseline weights; comment says normally DB-cached, updated by Background Optimizer); intents agentic/research/coding/knowledge_query/general_chat; `NO_EXECUTION_REQUIRED` abstention default for execution plane (B2 to emit real requirements).
- `lib/ucol/runtimeContextResolver.ts`: Clerk `userId`-scoped conversation/workspace/operating-profile resolution from Supabase with strict/mismatch handling and graceful degradation; `allowedMemoryScopes` = conversation+user (+workspace when backed).
- `lib/ucol/toolRegistry.ts`: fetches `ucol_tool_registry` rows from Supabase (1h cache); `isAvailable` reflects binary-in-PATH flag from DB.
- `lib/ucol/memoryRouter.ts`: extract/synthesize/profile → Gemini Flash or DeepSeek (deepseek-r1/deepseek-v4-pro).
- `lib/ucol/runtime/durableEngine.ts`: Phase 3 scaffold — `DurableEngine` (start/executeStep/resume) persisted to Supabase table `ucol_workflows`; DDL is in comments ("Create tables in Supabase SQL editor") — operator-applied, not auto-migrated. 3 retries with exponential backoff, DLQ via `status='failed'`.
- `lib/ucol/sessionHandler.ts`, `buildSession.ts`, `runtimeBridge.ts`, `runtimeContextResolver.ts`, `sudoLoader.ts`, `contextRouter.ts`, `contextFirewall.ts`, `knowledgeContext.ts`, `proceduralMemory.ts`, `continuity/{contracts,runStore}.ts`, `mcts/*`, `observability/*`, `toolExecutor.ts`, `agents/*` — listed at dcbf122f, not all content-reviewed.

---

## 8. Intelligence — decision plane — lib/intelligence/decision/
Classification: **IMPLEMENTED** (probabilistic proposes, deterministic policy grants authority; shadow mode non-blocking). Unchanged at dcbf122f.

- `contracts/index.ts`: neutral contracts — `DecisionDossier`, typed questions (choice/score/null), `DecisionEngine` (proposer only), `DecisionPolicy` (authority boundary: apply/override/abstain/passthrough/reobserve), `DecisionEvent` evidence record, `DecisionLease` (one_call/tool_chain/user_turn). Rule: no root-level confidence; UCOL never depends on a concrete engine.
- `engines/jev.ts`: `JevDecisionEngine` — direct HTTP to `https://api.typesafe.ai/v1/systemone` (`TYPESAFE_API_KEY`), 6s budget, 3 attempts, retry on 429/529, discriminated outcome (no_api_key/budget_exhausted/http_terminal/response_invalid/network_error), evidence-only-if-complete validation.
- `canary.ts`: Slice 4 bounded routing canary — pure, kill-switch-dominated, requires frozen `CanaryPromotionArtifact` (never runs promotion gate on live traffic), deterministic facts outrank semantic judgment, any failure → B2 with typed fallback reason.
- `lease.ts`: Slice 5 lease authority — pure, context-bound fingerprint (policy version + question set + dossier + deterministic context + candidate set), djb2 hash (ceiling noted: swap for sha256 if leases become durable), no best-effort stale reuse.
- `shadowRouter.ts`: Slice 1A shadow decision plane — whole JEV + validation + telemetry under `waitUntil`; production routing untouched.
- `policies/routing/capabilityPolicyV1.ts`, `policies/shadowRoutingPolicy.ts`, `replay/kernel.ts`, `replay/metrics.ts`, `replay/normalize.ts`, `replay/promotion.ts`, `replay/types.ts` (Tier/Effort) — listed at dcbf122f (contracts reviewed; individual policy files not content-reviewed).

---

## 9. Intelligence — execution plane — lib/intelligence/execution/
Classification: **IMPLEMENTED**, env-gated (`ENABLE_ACCOUNT_COMPUTE`, `ENABLE_ACCOUNT_COMPUTE_LIFECYCLE`, `ENABLE_ACCOUNT_COMPUTE_GUEST_RUNCE` default off). Unchanged at dcbf122f.

- `contracts.ts`: neutral execution contracts — `ExecutionRequirement`, `RuntimeSpec`/`Runtime`, `RuntimeAction` (shell/file/http), `ExecutionRuntime` lifecycle (create/resume/execute/snapshot/suspend/destroy), pure `resolveRuntime()` resolver; registration order is the deterministic tie-break. No provider SDKs, no I/O at this layer.
- `accountCompute/contracts.ts`, `reservation.ts` (A1): `claimAccountVm`/`attachWorkspaceToVm` via Supabase RPCs (`account_compute_claim_vm`, `account_compute_attach_workspace`...) with UNIQUE constraints + generation CAS; idempotent replays; `resolveProvisioning` ('uncertain' retains for reconciliation, never auto-released).
- `accountCompute/lifecycle.ts` (A2): provision/resume/suspend/attach/detach orchestrating Daytona provider adapter; `verifyProviderCapability` fail-closed unless linux_vm + all four isolation attestations (filesystem/process/network/secrets); no silent container fallback; generation-CAS `markVmReady`/`markVmSuspended`.
- `accountCompute/guest.ts` (A3.1): `GuestSupervisor` — in-memory, per-instance, generation-fenced leases (ceiling noted: A3.4 durable DB leases replace this).
- `accountCompute/durableGuestSupervisor.ts` (A3.4): DB-backed guest records + fencing-token leases via reservation RPCs; suspendWorkspaceGuest fences account VM first (ready→suspending) then per-guest suspending→suspended; quarantine-on-failure; idempotent reconcile.
- `accountCompute/rootlessPodmanGuest.ts`, `accountCompute/admission.ts` (admits owner/admin/member via `getWorkspaceAccess`; viewer read-only), `vdi/contracts.ts`, `vdi/daytonaAdapter.ts` — listed at dcbf122f (daytonaAdapter not content-reviewed).

---

## 10. World model — lib/world-model/
Classification: **IMPLEMENTED** (RFC-001 World Model Root of Trust). Unchanged at dcbf122f.

- `types.ts`: `TrustTier` (AXIOM/CONFIRMED/SUPPORTED/UNVERIFIED; promotion UNVERIFIED→SUPPORTED→CONFIRMED by DeltaEngine only; AXIOM immutable), `TemporalKnowledgeNode`, `CausalEdge` (16 relationship types incl. CAUSES/SUPERSEDES/CONTRADICTS), `DeltaPayload`, `WorldState`, `ClaimAuditResult` (6 verdicts), `AIOutputAudit`, `ModelTruthScore`, `PermanentEntity` (object permanence layer), simulation types.
- `trustTag.ts`: `tagLLMMessage/tagUserMessage/tagSystemMessage` (UNVERIFIED default), `tagMessagesForStorage`, `promoteMessageTrust` (DeltaEngine only, never demotes, AXIOM via KMS only), `extractWMRTMetadata` for `captureMemory()` metadata.
- `delta/DeltaEngine.ts`: `scoreClaims()` (ClaimExtractor → GraphLookup; verdict→deltaScore map 0.0..1.0; CONTRADICTED writes OBSOLETED event to `wm_events` — event-sourced, no `valid_until` mutation), `computeDeltaScore`, `getModelTruthScore`; singleton `deltaEngine`. Fail-safe: returns [] on error.
- `delta/{AuditLogger,ClaimExtractor,GraphLookup,index,types}.ts`, `ml/*` (CausalInference, DecisionTreeEngine, ItoSDESimulator, ModelStore, RandomForest, RoutingModel, SimulationPredictor), `distribution-shift/*`, `benchmarking/*`, `trustTag.ts` — listed; DeltaEngine + trustTag + types reviewed.

---

## 11. Memory — lib/memory/
Classification: **IMPLEMENTED** (Supabase-backed; RPC-dependent retrieval). Unchanged at dcbf122f.

- `memoryEvents.ts`: `emitConversationMemoryEvent()` (POST /api/memory/events, best-effort), schema validation via `MemoryEventSchema`, stream pumping with thought-wrapper stripping.
- `vectorStore.ts`: `memory_bank` table (LZ-compressed `content` + plain-text `content_search` FTS shadow), 768/3072 dimension lanes (`match_memories_768/3072` RPCs), degraded-zero-vector → lexical fallback (`search_memories_lexical` RPC; returns [] if RPC undeployed), hybrid RRF via `search_code_rrf` (falls back to vector-only when RPC missing — migration-guard pattern), `storeMemoriesBulk` (batches of 100, concurrency 15), CRUD + stats.
- `graphStore.ts`: `addNode/addEdge/strengthenEdge/invalidateEntity/findRelatedEntities/formatGraphContext` over `graph_nodes`/`graph_edges`/`wm_events` (event-sourced ASSERTED/OBSOLETED), embedding columns per dimension, upsert on conflict `(user_id,name,type)`.
- `embedding.ts`, `confidenceScoring.ts`, `memoryEventSchema.ts` — listed (embedding generates provider/metadata-aware vectors; confidenceScoring supplies `scoreContextForRouting` used by agentRouter).

---

## 12. Engram — packages/ucol-node/src/engram/index.ts
Classification: **PARTIALLY_IMPLEMENTED** (present, defective, unintegrated). Unchanged at dcbf122f.

- `EngramEngine` implements spec §8.2 5-step distillation (k-means bigram clustering, Gemini Flash fact extraction, 0.92 cosine dedup, persist confidence ≥ 0.3, compression report), `EngramReport` shape, DID/UUID types, SHA-256 provenance, stub 64-byte signature (comment: production would use node private key).
- Defect: line 138 constructor signature `geminiApiKey: *** minConfidence: number = 0.3` — invalid TypeScript (`***` token); file will not compile as checked in. Import specifier `../store/schema.js` while the store file is `schema.ts`. Not imported anywhere in `lib/` — unintegrated from UCOL/runtime. `@ucol/node` package (package.json: hono, @google/generative-ai, @noble/ed25519, bs58, ajv, uuid, supabase-js; dist/ untracked) exists as a separate reference implementation, build via `tsc`, not wired into the Next.js app.

---

## 13. Relay — lib/relay/ (4 files)
Classification: **IMPLEMENTED** (Supabase-backed command queue + session memory). Unchanged at dcbf122f.

- `gateway.ts`: `RelayGateway.queueCommand({userId, deviceId, actionType, payload, requiresApproval})` inserts `relay_commands` (status pending, `requires_approval` default true); `cancelCommand`; `assembleDeviceContext` (latest `relay_observations`).
- `types.ts`: `RelayActionType` (notify/open_url/copy_to_clipboard/write_file/read_file/open_app/run_script/send_message/calendar_create/browser_fill/take_screenshot + extensible string), `RelayCommand` statuses pending/approved/rejected/executing/success/failure, `SAFE_WITHOUT_APPROVAL_ACTIONS` (read_file, list_directory, get_system_info, echo), `RelaySession`, `RelaySkill`.
- `sessionMemory.ts`: `recordSession()` → `relay_sessions` (raw trajectory, reward_score); `recallRelevantSessions()` FTS over `response_summary` ordered by reward_score.
- `skillExtractor.ts` — listed, not content-reviewed.
- Routes consuming relay: `app/api/relay/{exchange,intent,observe,poll,result,trigger}/route.ts`.

---

## 14. Device sync — lib/deviceSync.ts
Classification: **PARTIALLY_IMPLEMENTED** (session bookkeeping only; no authoritative cross-device state). Unchanged at dcbf122f.

- `registerSyncSession/trackMessageSent/detectMultiDeviceLogin/isNewDeviceLogin/markSessionInactive/cleanupOldSessions/getSyncStatus`: in-memory `Map<deviceId, SyncSession>` per process; device id from `lib/deviceIdentifier` (`getOrCreateDeviceId`); 30-min device timeout; `navigator.onLine` for online status.
- No persistence (no Supabase writes), no cross-process sharing (serverless cold start wipes it), no conflict resolution/merge despite the doc comment claiming it. Gap: nothing in `deviceSync.ts` writes `relay_commands`/`relay_sessions`; the authoritative relay tables exist but are not fed by this module.

---

## 15. Workspace access — lib/security/workspaceAccess.ts
Classification: **IMPLEMENTED** (single reusable access check; revocation by row deletion, no cached state). Unchanged in content at dcbf122f; now additionally consumed by `app/api/approval/resume/route.ts`, `app/api/workspaces/[workspaceId]/route.ts`, and `app/api/workspaces/[workspaceId]/harness/grants/route.ts`.

- `getWorkspaceAccess(userId, workspaceId)`: accepted membership (`accepted_at` not null) → role/permissions; otherwise ownership fallback (`workspaces.user_id`); pending invitations grant nothing; `WORKSPACE_ACCESS_DENIED_MESSAGE` uniform denial.
- Role matrix: owner (all 19 perms), admin (15), member (8), viewer (3: workspace/memory/document read).
- `listAccessibleWorkspaces(userId)`: owned + accepted shared, deduplicated (owned wins), read-only, no default-workspace creation.
- `requireWorkspacePermission(...)`: 403 on insufficient role.
- Telemetry: `workspace_access_checked` events (granted/denied, via, role).

---

## 16. Subscription & credits — lib/subscription/ (packs, interaction-tracker), lib/credits.ts
Classification: **IMPLEMENTED** (credit economy single source of truth; RPC-based atomic spend; master allowlist bypass). With a dcbf122f caveat: PayPal top-up settlement is fail-closed (§Delta #5).

- `packs.ts`: `CREDITS_PER_DOLLAR = 50`; `WELCOME_CREDITS = 200`; packs starter 5$/250, pro 20$/1000, scale 50$/2500; `matchPack()` for webhook audit labels; webhook still grants floor(amount×50) for non-pack amounts.
- `interaction-tracker.ts`: `increment_free_interaction_count` RPC; nudge when count % 20 === 0; schema-missing codes (PGRST202/42P01/42703) tolerated — optional UI signal.
- `credits.ts`: `CREDIT_COSTS` (chat 1, image 10, video 50, code 2, music 10, preview 1); `checkCredits`/`deductCredits` (RPC `increment_credits` negative increment — comment admits RPC does not currently prevent negative balance; app logic relied upon), `spendCreditsAtomic` (RPC `spend_credits` with idempotency key — the idempotent path), `refundCredits`, `getCredits` (table `supporter_credits`), `hasUnlimitedUsageAccess` (MASTER_USER_EMAILS allowlist via Clerk, UNLIMITED_USAGE_USER_IDS, tier enterprise, pro with `premium_until` expiry), `ensureSufficientCreditsOrRespond` → 402 `insufficient_credits` with `/settings#credits` top-up URL.
- `conversationEngine.ts` calls `calculateInteractionCost` for UDIF audit (credit cost computed but enforcement of deduction at chat time not observed in the engine path — see §18 G5).
- **dcbf122f change:** `app/api/webhooks/paypal/route.ts` no longer calls `increment_credits`; top-up settlement returns 402 pending S8 atomic ledger qualification. PayPal credit issuance is BLOCKED/not operational at dcbf122f until S8 qualification.

---

## 17. UI asset — app/mineral-copper.css
Classification: **IMPLEMENTED** (design-token stylesheet; present, well-formed, not backend logic). Unchanged at dcbf122f.

- `:root` / `:root.dark` Lattice palette (`--lattice-mineral-ink`, `--lattice-limestone`, `--lattice-action`, `--lattice-verdigris`, copper/warning/danger tokens, `color-scheme`).

---

## 18. Commit delta 80c49ad6 → dcbf122f: the 8 changed mapped paths

`git diff --stat 80c49ad6 dcbf122f` over the mapped paths: 8 files, +347/−532 (part of the 93-file / +7191/−1131 total delta). All 8 files are PRESENT at dcbf122f (verified `git cat-file -e`). None are removed. Diff detail:

| # | Path | Mapped service affected? | Nature of change | Classification impact |
|---|------|--------------------------|------------------|-----------------------|
| 1 | `app/api/approval/resume/route.ts` | YES — durable HITL approval resume (consumer of `agenticToolSet` + `durableApprovalStore`) | Auth shape narrowed: `limitApiEndpoint` rate limit (mutation), zod-validated `decisionSchema`, `getDurableApproval(approvalId, userId)`, new `currentScope()` — workspace rows require `getWorkspaceAccess` role === 'owner' ("Shared delegated mutation is not qualified"), post-claim authority re-check, `tool.execute` forced `userRole: 'user'`, rejects `tool.requiresSandbox` / `userRole === 'admin'` / `orgContext` tools, non-retryable 503 on unexpected error ("do not retry blindly"). | `agentic_harness` stays IMPLEMENTED; resume of shared-workspace/admin-paused approvals is now owner-only / not qualified. More restrictive, not newly exposed. |
| 2 | `app/api/conversations/new/route.ts` | YES — conversation creation (chat surface) | Removed `firebaseAdmin`/`uuid`/direct Clerk `auth()` import; added ownership checks — `workspaceId`/`operatingProfileId` must belong to `user.userId` via `supabaseAdmin` (404 otherwise), rate limiting, zod body validation, `instanceof` auth error handling. Shared conversation creation explicitly not widened. | IMPLEMENTED; creation now owner-scoped. |
| 3 | `app/api/integrations/telegram/webhook/route.ts` | YES — Telegram integration (webhook surface) | Removed `child_process` `execFileSync`/`execSync` — `/engineer` and `/blog` autonomous command handlers, `.next/cache/latest_plan.json` temp-file plan state, and `git push`/PUSH_PR callback are GONE ("Engineering and publishing commands are disabled pending approval qualification"; callbacks → 403). Added `verifyTelegramWebhookSecret` (X-Telegram-Bot-Api-Secret-Token) verification before any processing, tightened contact verification (contact.user_id === from.id + private chat), `isTelegramPrivateAdmin` admin check, generic non-leaky error messages. | Route surface IMPLEMENTED; autonomous execution capabilities (`/engineer`, `/blog`, interactive callbacks) are REMOVED at dcbf122f — not deprecated, absent. RCE surface eliminated. |
| 4 | `app/api/v1/tasks/[taskId]/stream/route.ts` | YES — partner task stream (agentic execution plane) | Rewrote from long-lived `ReadableStream` SSE poll loop to bounded single-poll snapshot: `authenticatePartner('stream:read')`, task row filtered by `workspace_id`, audit rows filtered by `user_id = partner_ws_${workspaceId}` + `metadata->>taskId` + `trace_id`, limit 200; legacy unbound trace-only reads omitted; connection closed after one snapshot. | IMPLEMENTED; auth shape now partner-auth + workspace-scoped resource authorization; stale-authority persistent-connection window removed. |
| 5 | `app/api/webhooks/paypal/route.ts` | YES — PayPal billing webhook + credit top-up | Replaced static `PAYPAL_WEBHOOK_ID` check with `verifyPayPalWebhook` signature verification **before any DB write** (401 on fail); strict amount format (`DECIMAL_AMOUNT_RE`), 1,000,000-cent cap, USD-only, `status === COMPLETED`, capture ID required (no event-ID fallback), merchant binding `PAYPAL_MERCHANT_ID` vs `payee.merchant_id` fail-closed, idempotent `payment_events` insert. Removed Clerk payer-email user lookup and `increment_credits` ledger write — credits are NOT issued; returns 402 "Settlement pending S8 atomic ledger qualification". | Route IMPLEMENTED (verified, signature-checked); credit issuance via PayPal **BLOCKED** at dcbf122f pending S8 (was operational top-up path). |
| 6 | `app/api/workspaces/[workspaceId]/harness/grants/route.ts` | YES — workspace harness root grants | Added zod `grantSchema` (path/label/read_only/allow_destructive, destructive+read_only mutually exclusive), rate limiting (mutation + query), `ownsWorkspace()` owner-only check (404 otherwise), Next.js 15 `Promise<params>`. | IMPLEMENTED; grants now owner-only, rate-limited, schema-validated. |
| 7 | `app/api/workspaces/[workspaceId]/route.ts` | YES — workspace route | GET: auth + rate limit + `getWorkspaceAccess`/`canWorkspaceRole(access.role, 'workspace:read')` (404 on insufficient role); PATCH: added `.eq('user_id', userId)` ownership guard. | IMPLEMENTED; read RBAC-gated via `workspaceAccess`, write ownership-guarded. |
| 8 | `lib/agents/core/capabilityManifest.ts` | YES — capability manifest itself | Additive only: imports `renderCognitiveExpansionInstruction` from `lib/intelligence/cognition/expansion`; `buildWeaverSystemInstruction` gains optional `intellectualDepth?: IntellectualDepth` param that prepends a cognitive-expansion instruction to the system prompt. No capability-id or status changes. | IMPLEMENTED; instruction rendering enriched, capability catalog unchanged. |

**Net effect of the delta on the inventory:** no previously mapped service was removed entirely; one route's autonomous-execution behaviors were removed (Telegram `/engineer`/`blog`/callbacks), one credit-issuance path was fail-closed (PayPal top-up), and several routes were hardened (rate limiting, ownership/RBAC re-verification, signature verification, bounded streams). Capability classifications hold with the PayPal caveat noted.

---

## 19. Findings — gaps in persistent agent identity & authoritative cross-device state (G1–G5)
Re-verified against dcbf122f (tree identical to prior pin; none of these modules changed in the delta). All five remain open.

**G1 — No persistent agent identity root.** Capability manifest identity is the literal string `'weaver'`; per-request agent identity is the Clerk `userId`; no persistent agent/assistant identity registry, DID, or signing key binding is wired (the engram stub's `DID` type and stub signature are not integrated — and `packages/ucol-node/src/engram/index.ts` has a compile defect). Agent actions cannot be attributed to a stable, cross-session agent principal independent of the user session.

**G2 — Cross-device state is not authoritative.** `lib/deviceSync.ts` holds sync sessions in a per-process in-memory `Map`; wiped on every serverless cold start and writes nothing to the authoritative relay tables (`relay_commands`, `relay_sessions`, `relay_observations`). Sync routes (`/api/sync/devices`, `/api/sync/conversation`, `/api/sync/memory`) exist as a surface, but no cross-device convergence of conversations, memory, or tool state is enforced by `deviceSync.ts`. Multi-device detection is heuristics-only (`navigator.onLine`, 30-min timeout).

**G3 — Decision leases are in-process only.** Slice 5 leases (`lib/intelligence/decision/lease.ts`, consumed by `lib/ucol/sessionHandler.ts`) live in a module-level `Map` keyed by conversationId — "leases die with the lambda and NEVER cross processes". No durable cross-request lease store.

**G4 — Durable UCOL workflows need manual DDL.** `lib/ucol/runtime/durableEngine.ts` targets `ucol_workflows` whose CREATE TABLE is commented instructions, not a migration. Workflow persistence is not self-provisioning.

**G5 — Credit deduction enforcement at chat time not observed.** `conversationEngine.ts` computes `creditCost` for telemetry but no `deductCredits`/`spendCreditsAtomic` call is present in the chat flow; `supporter_credits` balance is checked by `checkCredits`/`ensureSufficientCreditsOrRespond` at call sites elsewhere (not traced into every route). RPC `increment_credits` does not prevent negative balance (admitted in-code comment). The dcbf122f PayPal change makes top-up settlement fail-closed (402 pending S8) but does not add chat-time deduction enforcement.

---

## 20. Inventory classification summary (pinned to dcbf122f)

| Area | Path (pinned @ dcbf122f) | Classification | Delta note |
|---|---|---|---|
| API routes | app/api/ (185 route.ts files) | IMPLEMENTED | 185 verified at dcbf122f; prior doc's 186 was a recount discrepancy |
| Authentication | lib/security/apiAuth.ts, app/api/auth/user/route.ts, lib/ucol/sessionHandler.ts | IMPLEMENTED | — |
| Capability manifest | lib/agents/core/capabilityManifest.ts | IMPLEMENTED | Additive `intellectualDepth` param at dcbf122f |
| Agentic tool set | lib/agents/core/agenticToolSet.ts (+ registry.ts, reactLoop.ts, nimReactLoop.ts) | IMPLEMENTED | Consumer `approval/resume` narrowed at dcbf122f |
| Conversation engine | lib/llm/conversationEngine.ts | IMPLEMENTED | — |
| UCOL plane | lib/ucol/* (incl. routing/decision.ts, runtimeContextResolver.ts, durableEngine.ts) | IMPLEMENTED | durableEngine DDL manual |
| Decision plane | lib/intelligence/decision/* | IMPLEMENTED | shadow/canary non-blocking |
| Execution plane | lib/intelligence/execution/* | IMPLEMENTED | env-gated; daytonaAdapter not content-reviewed |
| World model | lib/world-model/* | IMPLEMENTED | — |
| Memory | lib/memory/* | IMPLEMENTED | RPC-deploy dependent |
| Engran (ucol-node) | packages/ucol-node/src/engram/index.ts | PARTIALLY_IMPLEMENTED | compile defect, unintegrated |
| Relay | lib/relay/* | IMPLEMENTED | — |
| Device sync | lib/deviceSync.ts | PARTIALLY_IMPLEMENTED | in-memory, not authoritative |
| Workspace access | lib/security/workspaceAccess.ts | IMPLEMENTED | now also consumed by approval/resume + workspaces routes |
| Subscription/credits | lib/subscription/*, lib/credits.ts | IMPLEMENTED | PayPal top-up credit issuance BLOCKED pending S8 at dcbf122f |
| Design tokens | app/mineral-copper.css | IMPLEMENTED | UI asset |

---

## 21. Evidence & method notes
- All enumerations commit-pinned to **dcbf122f18292775c343064d1ac90d4dcee014db** via `git ls-tree -r --name-only dcbf122f -- <path>` (331 files under the inventory directories; 185 route.ts under app/api) and `git cat-file -e dcbf122f:<path>` presence checks (all 20 key inventory paths PRESENT; all helper modules imported by the 8 changed routes PRESENT: telegramWebhookAuth, paypal/webhookVerification, rateLimit, cognition/expansion, durableApprovalStore, media/envelope, api/partnerAuth).
- Working tree content verified identical to origin/main: `git diff-tree -r d3538784 dcbf122f` = 0 differing entries. The checkout `d3538784` is an ancestor of `dcbf122f`; `dcbf122f` is a merge commit whose second parent is `d3538784`. Explicit uncertainty statement: **none at the file-content level** — working tree does not diverge from origin/main; only commit metadata differs (non-merge branch head vs merge commit).
- Diff evidence: `git diff --stat 80c49ad6 dcbf122f` = 93 files, +7191/−1131; the 8 mapped paths = +347/−532. Full per-file diffs captured in scratch (see artifacts).
- No tests were executed (documentation-only task); `__tests__/` and jest.config.js exist but were not run. No runtime, schema, billing, flag, or deploy change was made. No source file was created, modified, or deleted in the repository; this document and its scratch working files are the sole artifacts.

## Consolidation — re-attestation @ dcbf122f
Copy of the B1 scratch artifact consolidated into the documentation branch. Baseline already pinned to dcbf122f in the scratch original. Drift risk: none — working tree d3538784 is tree-identical to dcbf122f; all 20 key inventory paths verified PRESENT at dcbf122f; the 8-path delta (approval/resume, conversations/new, telegram/webhook, tasks/[taskId]/stream, webhooks/paypal, workspaces/[workspaceId], workspaces/[workspaceId]/harness/grants, capabilityManifest) reviewed in §18; all classifications hold with the PayPal credit-issuance BLOCKED caveat (402 pending S8) and the Telegram autonomous-command surface removed.
