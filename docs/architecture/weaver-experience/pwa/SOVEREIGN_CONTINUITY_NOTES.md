# SOVEREIGN_CONTINUITY_NOTES.md — WEX-PWA-01 Track C (C3)

**Work package:** WEX-PWA-01 Track C — Weaver Experience PWA sovereign execution continuity  
**Repository:** /Users/jjem/Projects/ai-saas  
**Branch:** `wex-pwa-01-implementation` (baseline `f17d781b` — `docs(weaver-experience): WVR-PAR-01.7A surgical qualification closure`)  
**Status:** Read-only design artifact. No source writes, no merges, no deploys, no feature-flag activations, no unqualified compute.  
**File ownership:** `docs/architecture/weaver-experience/pwa/` (this doc + sibling `OFFLINE_CACHE_POLICY.md`); `app/relay/` files inspected (read-only).  
**Related (read-only):** `docs/architecture/weaver-experience/pwa/PWA_SOURCE_INVENTORY.md` (Track A), `docs/architecture/weaver-experience/pwa/ENTITLEMENT_INTEGRATION.md` (Track C2), `docs/architecture/weaver-experience/AUTHORITY_MATRIX.md`, `docs/architecture/weaver-experience/THREAT_MODEL.md`, `docs/architecture/personal-compute-plane.md`.

---

## 1. Purpose

Inventory sovereign execution continuity for WEX-PWA-01 Track C: every existing execution foundation, its enforcement boundary, and the authorized navigation/connection paths the new PWA interface must preserve. The new interface must not remove or bypass any of these foundations, must not grant the browser unrestricted access to local files, shell execution, or OS resources, and must not activate feature-gated or unqualified compute.

**Exit condition:** existing sovereign execution pathways preserved without expanded authority; no new production endpoints; local execution remains mediated by the existing qualified harness and permissions.

---

## 2. Governing rules (existing, not introduced by this work package)

| Rule | Source | Effect |
|------|--------|--------|
| Intelligence PROPOSES, deterministic policy GRANTS AUTHORITY, validated execution PERFORMS, evidence RECORDS | `lib/intelligence/decision/contracts/index.ts`; `docs/architecture/weaver-experience/AUTHORITY_MATRIX.md` §1 | UCOL and any engine are proposers only; never permission |
| Seven gates G1–G7, all evaluated server-side, short-circuit on first failure | AUTHORITY_MATRIX.md §2 | G1 capability qualification; G2 Relay device binding (user_id + device_id); G3 Clerk `requireAuth`; G4 workspace RBAC (`lib/security/workspaceAccess.ts`, accepted memberships only); G5 commercial entitlement (`requirePlan`, `lib/credits.ts`); G6 runtime adapter resolution (`lib/intelligence/execution/contracts.ts`, `resolveRuntime` — pure, abstains when no adapter matches); G7 token budget + atomic credit ledger (`spend_credits`, idempotency keys) |
| No client-authoritative permissions | AUTHORITY_MATRIX.md §4 rules 1–2 | No `isAdmin`/`role`/`tier`/`requires_approval` accepted from client; client receives only allow/deny |
| No raw provider/service-role credentials in clients | AUTHORITY_MATRIX.md §4 rule 3 | SUPABASE_SERVICE_ROLE_KEY and provider secrets never reach browser/Electron/mobile |
| No agent self-approval | AUTHORITY_MATRIX.md §4 rule 6; THREAT_MODEL T-03 | `requires_approval` derived exclusively from trusted server policy |
| No bypass of Decision Plane protections | AUTHORITY_MATRIX.md §4 rule 7 | No engine/agent/workflow can self-approve or auto-promote |

---

## 3. Sovereign execution foundations — inventory

### 3.1 Decision Plane — `lib/intelligence/decision/contracts/index.ts`

**What it is:** Neutral decision contracts (dossier → typed questions → engine answers → policy outcome → decision event). Dependency direction locked: UCOL → DecisionEngine/DecisionPolicy interfaces; UCOL never depends on a concrete engine (e.g. JevDecisionEngine).

**Enforcement boundary:** `DecisionPolicy.evaluate(dossier, judgment, deterministicState)` is pure whenever practical — no network, no DB mutation, no execution. Engines return semantic evidence only; policy grants authority.

**PWA constraint:** The PWA introduces no new decision consumers, engines, or policies. Any PWA-initiated action routes through the existing dossier/policy boundary.

### 3.2 UCOL — `packages/ucol-node/`

**What it is:** UCOL protocol reference implementation: `ContextStore`, `ContextRouter`, `SessionManager`, `EngramDistiller`, `MissionOrchestrator`, JSON-RPC API server. Capabilities advertised: `ROUTING`, `MEMORY`, `EXECUTION`, `SYNTHESIS`, `GATEWAY`.

**Enforcement boundary:** Sessions carry `security_clearance`; `assertSessionValid` rejects expired/missing sessions; `route(task)` applies session clearance to the task. UCOL is a proposer in the Decision Plane sense — it routes context and models, it does not grant execution authority.

**PWA constraint:** PWA does not extend UCOL capabilities; `EXECUTION`/`GATEWAY` advertised capabilities are design surface only until adapters are registered and qualified (G6).

### 3.3 Credential broker — `src-tauri/credential-broker/src/lib.rs`

**What it is:** OS-protected secret storage for BYOK and local credentials: macOS Keychain, Windows Credential Manager, Linux Secret Service, with in-memory store only under explicit `test-store` builds.

**Enforcement boundary:** Fail-closed (any storage error returns an error, never silent no-op). Callers receive opaque `CredentialRef` + status, never the secret; no raw-key readback through the public broker surface. Platform backends compile-gated per OS; unsupported platform = `StoreUnavailable` error.

**Tauri command surface:** `StoreApiKey`, `UpdateApiKey`, `GetApiKeyStatus`, `DeleteApiKey`, `StoreRefreshToken`, `GetRefreshTokenStatus`, `DeleteRefreshToken`, `StoreLocalEndpoint`, `GetLocalEndpointStatus`, `GetLocalEndpoint`, `DeleteLocalEndpoint`.

**PWA constraint:** The browser-side PWA never touches the credential broker. Secret material stays in OS-native stores behind Tauri IPC; no provider credentials are exposed to the PWA or any client.

### 3.4 Desktop integration — `desktop/`, `electron/`, `src-tauri/`

#### `desktop/main.ts` (Tauri shell)
**What it is:** Desktop workspace UI driven through `lib/harness/nativeWorkspace.ts`: `selectFolder`, `grants`, `readText`, `list`, `stat`, `proposeOperation` (create_file/write_text/create_directory/execute_command via native review window), `dispatchOperation`, `operationStatus`, `commandOutput`, `revoke`, `requestWriteAccess`, `daemonStatus`.

**Enforcement boundary:** Grant-scoped — folder selected by the user via native picker, write access separately authorized (`LOCAL_WRITE_GRANT_REQUIRED` keeps folders read-only), every change requires exact native review and `dispatchOperation` consumes acceptance once; `LOCAL_DESKTOP_REQUIRED` outside Tauri. Content is previewed read-only; editing the preview does not change the file. No generic RPC, no identity setter, no cloud fallback.

**PWA constraint:** PWA cannot reach `nativeWorkspace` (Tauri-only invoke). Local file access in a PWA context is not granted; the grant-mediated desktop path is preserved unchanged.

#### `electron/main.ts` + `electron/preload.ts`
**What it is:** Electron main process with `contextIsolation: true`, `nodeIntegration: false`. IPC handlers: `store:setApiKey`/`store:getApiKey` (SecureVault, google|anthropic only), `dialog:openDirectory` (user-picked folder only), `agent:invoke` (GoIOHarness → `lattice-harness` Go binary from `resourcesPath`/`go-harness/bin`; hardcoded `local-desktop-user` identity, streamed back to renderer). Preload exposes `electron.openDirectory`, `setApiKey`, `getApiKey`, `invokeAgent`, `onAgentStream` through `contextBridge`.

**Enforcement boundary:** No arbitrary shell access from renderer; directory selection is user-initiated via native dialog; agent execution runs through the Go IO harness binary, not renderer-spawned processes.

**PWA constraint:** Preserved unchanged. PWA does not use Electron IPC.

#### `src-tauri/`
**What it is:** `tauri.conf.json` + capabilities + permissions; `credential-broker` (§3.3); `lattice-agent-runtime` — `agent_start`/`agent_stop`/`agent_status`/`agent_health` Tauri commands, `RuntimeSupervisor` (per-profile runtimes, state machine `stopped → starting → healthy → stopping → stopped`, `AgentLoop`, `IpcServer` with protocol-version negotiation, `SessionManager` backed by `state.sqlite`, `ProviderRouter` through the credential broker).

**PWA constraint:** Tauri commands are native-app only; not reachable from the PWA. No new Tauri capabilities or permissions are added by this work package.

### 3.5 Local execution harness — `lib/harness/`, `go-harness/`, `lib/execution/`

**What it is:**
- `lib/harness/nativeWorkspace.ts` — closed local client: Zod-strict schemas (grant IDs `local-grant-[a-f0-9]{32}`, proposal IDs `local-proposal-[a-f0-9]{32}`, digests `[a-f0-9]{64}`, command allow-lists, size caps), propose → native review → dispatch once; operation states `running/succeeded/conflict/denied/cancelled/failed/timed_out`; error codes include `LOCAL_SANDBOX_REQUIRED`, `LOCAL_DESKTOP_REQUIRED`, `LOCAL_REVIEW_DENIED`, `LOCAL_WRITE_GRANT_REQUIRED`.
- `go-harness/` — Go daemon (`lattice-harness` binary) invoked by Electron via `GoIOHarness` (`lib/harness/GoIOHarness.ts`, `AgentExecutor.ts`, `IOHarness.ts`, `policy.ts`, `commandShell.ts`).
- `lib/execution/isolatedRunner.ts` — ephemeral scratch dir under `os.tmpdir()`, hard wall-clock timeout (default 10s), 1MB output buffer cap, scoped env (PATH/HOME/TMPDIR/LANG/LC_ALL/SHELL + explicit req.env only), language-restricted (`typescript|javascript|python|sh`).
- `lib/execution/sandboxManager.ts` — `LocalSandboxRunner`/`SandboxManager`: process-level sandboxing with timeouts, buffer caps, env allowlist, secret-key deny list, path-traversal protection.

**Enforcement boundary:** No generic RPC; every operation is grant-scoped and proposal-reviewed; `execute_command` proposals are reviewed natively and dispatched once; runners are libraries called by higher-level routes — no auth/entitlement check at library level, so enforcement lives at the invocation layer (G3/G4/G5/G7 at route level per AUTHORITY_MATRIX).

**PWA constraint:** The PWA does not spawn shells, does not access `child_process`, and does not call runner libraries directly. Local execution in a PWA context remains unavailable unless mediated by the existing qualified harness (native desktop path), which the PWA cannot reach. No new local-execution endpoints are added.

### 3.6 Workspace authorization — `lib/security/workspaceAccess.ts`, `lib/security/apiAuth.ts`

**What it is:** `getWorkspaceAccess(userId, workspaceId)` — membership or ownership; pending invitations (`accepted_at` null) grant nothing; revocation = row deletion (no cached state); `requireWorkspacePermission` (403 on missing role/permission). Roles owner/admin/member/viewer with permission matrix. `apiAuth.ts` `requireAuth()` → Clerk `auth()`, 401/403; `MOCK_USER_ID` bypass restricted to `NODE_ENV === 'test'` (THREAT_MODEL T-04).

**PWA constraint:** All PWA API calls inherit Clerk-gated routes; no client-supplied identity or role is trusted (G3, G4).

### 3.7 Code Builder — `app/api/code-builder/`, `lib/code-builder/`, `app/[locale]/(dashboard)/(routes)/code/builder/CodeBuilderIsland.tsx`

**What it is:** Build (`/api/code-builder/build`), stream (`/api/code-builder/stream`), build events routes; `sandboxAdapter.ts` (`provisionSandbox`, `ENABLE_PREVIEW_SANDBOX` flag), `previewIngressPolicy.ts` (`isPreviewSharingSafe()` → false, fail-closed).

**Enforcement boundary:** `requireAuth()` (G3) only; **no G5 commercial entitlement check** at build/stream routes (gap recorded in ENTITLEMENT_INTEGRATION.md §3.2, §4). `DEV_BYPASS_TOKEN` on stream route, disabled in production.

**Disposition in new PWA interface:** Code Builder capability is **left unavailable** in the new premium UI until G5 is enforced at the build/stream routes (per ENTITLEMENT_INTEGRATION.md §4). The PWA must not expose Code Builder execution as an available Premium capability. Existing behavior is preserved unchanged; `ENABLE_PREVIEW_SANDBOX` stays default-off.

### 3.8 Account compute — `docs/architecture/personal-compute-plane.md`, `lib/intelligence/execution/accountCompute/contracts.ts`, `app/api/account/compute/route.ts`

**What it is:** A0 contract — one logical personal Linux VM per Clerk user account; workspaces attach to isolated guest environments inside the account VM; VDI broker scope is the reserved constant `__lattice_account_vm__`; `planAccountCompute()` is fail-closed planning only — never creates a VM, never authorizes a command, rejects unless `featureEnabled` (flag `ENABLE_ACCOUNT_COMPUTE`, default off), requester == owner, role in owner/admin/member, provider advertises `linux_vm`, all four isolation attestations true, quota valid; VM phases: provision/reuse/resume/wait/blocked; degraded/failed/destroyed/quarantined → reconciliation, never auto-create; no container fallback.

**Enforcement boundary:** Entire plane dark until `ENABLE_ACCOUNT_COMPUTE=true` is explicitly deployed and all gates ready; A0 does not read or set that flag. Caller identity must be derived from server-verified Clerk session, never request JSON.

**Disposition in new PWA interface:** **Not activated.** `ENABLE_ACCOUNT_COMPUTE` remains default-off; the PWA does not expose account VM provision/resume/execution. `lib/intelligence/execution/accountCompute/{admission,guest,lifecycle,reservation,rootlessPodmanGuest,durableGuestSupervisor}.ts` and `app/api/account/compute/guest/route.ts` are inspected read-only only.

### 3.9 Relay device integration — `app/relay/`, `lib/relay/gateway.ts`, `app/api/relay/{exchange,observe,poll,result,intent,trigger}/route.ts`

**What it is:** `app/relay/page.tsx` (Clerk admin role required, else redirect to `/weaver`; durable engine, contextual bandit, trace health cards), `app/relay/routing/page.tsx` (audit Bandit routing decisions from `ucol_routing_telemetry` — placeholder, no admin API wired yet), `app/relay/workflows/page.tsx` (durable workflow state from `ucol_workflows` — placeholder). `lib/relay/gateway.ts` `RelayGateway.queueCommand` (defaults `requires_approval: true`), `assembleDeviceContext`, `cancelCommand`.

**Relay API paths (existing):**
- `POST /api/relay/exchange` — Clerk auth code → session; upserts `relay_devices` keyed on `device_id` only (THREAT_MODEL T-01: no `user_id` ownership check on conflict); returns user-scoped tokens to the Electron client. No entitlement/tier check.
- `POST /api/relay/observe` — `requireAuth` + rate limit; inserts `relay_observations` (screen/app/file/network/battery context) with **no device-ownership check** (T-02).
- `POST /api/relay/trigger` — inserts `relay_commands` with hardcoded `requires_approval: false`, action_type `notify` (T-03); no G1 qualification, no G6 runtime check.
- `GET /api/relay/poll`, `GET /api/relay/result`, `POST /api/relay/intent` — scoped to (user_id, device_id) (T-07: poll/result correct; exchange/observe gaps remain).

**Open findings (preserved, not mitigated here):** T-01, T-02, T-03 are OPEN security findings; mitigations are design-only, not implemented (THREAT_MODEL.md; AUTHORITY_MATRIX.md §4 rule 6).

**Disposition in new PWA interface:** The PWA must not depend on `/api/relay/trigger` or `/api/relay/observe` for authorized execution, and must not introduce device-binding that inherits T-01/T-02 cross-tenant risks. Existing Relay admin surfaces (`/relay`, `/relay/routing`, `/relay/workflows`) are preserved unchanged as read-only placeholders; `lib/relay/gateway.ts` server path (`queueCommand` default `requires_approval=true`) is preserved.

---

## 4. Existing authorized navigation and connection paths

All paths below are existing; the PWA interface preserves them and adds none that expand authority.

### 4.1 Public (unauthenticated)
- `GET /` → `app/[locale]/(home)/page.tsx` — MineralLaunch homepage (PRESERVED, contract-tested); no auth.
- `GET /[locale]/(landing)/...` — marketing landing (public).
- `GET /[locale]/(auth)/(routes)/sign-in/...`, `sign-up/...` — Clerk `SignIn`/`SignUp` via `WebviewAwareAuth` (standalone/display-mode detection for installed PWA; dismissible "open in browser" warning).
- PWA install surface: `components/install/` (`InstallProvider`, `beforeinstallprompt` capture, install dialog); manifest `public/lattice.webmanifest` (`id: "/"`, `scope: "/"`, `display: "standalone"`, `start_url: "/dashboard"`); icons 192/512; appleWebApp capable in locale layout.

### 4.2 Authenticated (Clerk session required; enforced per route via `requireAuth`/`withProtectedRoute`)
- `GET /[locale]/(dashboard)` → dashboard shell: `components/sidebar.tsx` + `components/navbar.tsx` (UserButton, CreditDisplay, RuntimeIndicator, ModeToggle, LanguageSwitcher); children under `app/[locale]/(dashboard)/(routes)/`: admin, code, conversation, creator, dashboard, expert, image, memory-center, music, onboarding, previews, settings, telemetry, under-construction, video, workspaces.
- `GET /[locale]/(dashboard)/(routes)/workspaces` → `app/api/workspaces/route.ts` (list/create scoped to `user_id`, G3 + G4); `GET/PATCH /[locale]/(dashboard)/(routes)/workspaces/[workspaceId]` → G4 via `getWorkspaceAccess()`/`canWorkspaceRole()`; owner check on PATCH.
- `POST /api/chat`, `POST /api/conversation` — G3 + G5 (credits/entitlement) + G7 (rate limit, budgetGuard).
- `POST /api/memory/events` — SW-intercepted (network-first; IndexedDB write-behind queue on failure, HTTP 202 `{queued: true}`).
- `GET /api/auth/user` — Clerk user context, 401 when unauthenticated.

### 4.3 Relay admin (Clerk admin role; `sessionClaims.metadata.role === 'admin'`, else redirect `/weaver`)
- `GET /relay` — Relay home (durable engine, contextual bandit, trace health).
- `GET /relay/routing` — routing telemetry table (placeholder rows; "replace with actual admin API route").
- `GET /relay/workflows` — durable workflow table (placeholder rows).
- Connection: `lib/relay/gateway.ts` `queueCommand` (server path; `requires_approval` default `true`) — not wired into a production admin API in this baseline.

### 4.4 Desktop local workspace (native app only; unreachable from PWA)
- Tauri commands: `native_select_folder`, `native_workspace_grants`, `native_read_text`, `native_list`, `native_stat`, `native_propose_operation`, `native_open_review`, `native_dispatch_operation`, `native_operation_status`, `native_cancel_operation`, `native_command_output`, `native_revoke_grant`, `native_request_write_access`, `native_daemon_status`, `ping_daemon`, `restart_daemon`.
- Grant model: user-selected folder via native picker; read-only by default; write access separately authorized; every mutation via native-reviewed proposal consumed once at dispatch.
- Electron IPC: `dialog:openDirectory` (user-picked folder), `agent:invoke` → GoIOHarness → `lattice-harness` Go binary; SecureVault API keys (google|anthropic).

### 4.5 What is not an authorized path (and is not added)
- Browser-side `window.fileSystemFileHandle` or any unrestricted local-file read API.
- Shell execution or `child_process` exposure from the browser/renderer.
- Direct OS resource access outside the credential broker's Tauri-native layer.
- New production API endpoints for PWA offline execution, local file access, or shell invocation.
- Reliance on `/api/relay/trigger` (T-03 hardcoded `requires_approval: false`) or `/api/relay/observe` (T-02 no ownership check) for authorized action.

---

## 5. Contracts not yet approved — isolation rule

| Contract | Status | PWA handling |
|----------|--------|--------------|
| Weaver API gateway | Proposed only (PR #582 docs consolidation, `WEAVER_EXPERIENCE_IMPLEMENTATION = NOT_AUTHORIZED`) | Not implemented; PWA integrates through existing `app/api/` routes only |
| COMPONENT_BACKEND_MAP `UNMAPPED` entries (discover feed, play session, journal, nearby devices, notifications, …) | No authoritative backend | Isolated frontend interfaces or clearly identified local simulations only; no conflicting production endpoints |
| Relay T-01/T-02/T-03 mitigations | Open findings, design-only | Not depended upon; no new device-binding or observation flows in PWA |
| Account compute activation (`ENABLE_ACCOUNT_COMPUTE`) | Default off, A0 contract only | Not activated; no VM lifecycle exposure in PWA |

Where a contract remains unapproved, the PWA shows the capability as gated/locked or omits it; it never implements a production endpoint that would conflict with the pending contract.

---

## 6. What was preserved unchanged (no source modified)

`lib/intelligence/decision/contracts/index.ts`; `packages/ucol-node/`; `src-tauri/credential-broker/`; `src-tauri/lattice-agent-runtime/`; `desktop/main.ts` + `lib/harness/nativeWorkspace.ts`; `electron/main.ts` + `electron/preload.ts` + `go-harness/`; `lib/execution/{isolatedRunner,sandboxManager}.ts`; `lib/security/{workspaceAccess,apiAuth,requirePlan,budgetGuard,credits,orgAccess}.ts`; `app/api/code-builder/*`; `lib/code-builder/*`; `lib/intelligence/execution/accountCompute/*`; `app/api/account/compute/*`; `lib/relay/gateway.ts`; `app/relay/*`; `app/api/relay/*`; `public/lattice.webmanifest`; `public/sw-memory-center.js`; `public/sw-telemetry.js`; `docs/architecture/weaver-experience/AUTHORITY_MATRIX.md`; `docs/architecture/weaver-experience/THREAT_MODEL.md`; `docs/architecture/personal-compute-plane.md`.

No merges, no deploys, no feature-flag activations (`ENABLE_ACCOUNT_COMPUTE`, `ENABLE_PREVIEW_SANDBOX`, `ENABLE_PREVIEW_SHARING` all remain default-off), no billing/credit-ledger changes.

---

## 7. Exit condition

Existing sovereign execution pathways are preserved without expanded authority:

- Decision Plane authority boundary (propose → policy grant → perform → record) intact; no new consumers/policies added.
- Seven gates G1–G7 remain server-side; no client-authoritative override introduced.
- Credential broker, desktop grant-mediated workspace access, Electron IPC boundary, and local execution harness (propose/review/dispatch, isolated runner) unchanged and unreachable from the PWA browser context — no unrestricted local-file, shell, or OS access added.
- Code Builder, agentic tools, compute, workflows, local execution, and professional workspaces remain unavailable in the new UI where G5 enforcement is absent (per ENTITLEMENT_INTEGRATION.md §4).
- Account compute stays dark (`ENABLE_ACCOUNT_COMPUTE` default off); no VM lifecycle activated.
- Relay device integration unchanged; T-01/T-02/T-03 open findings preserved; no PWA dependency on trigger/observe for authorized execution.
- No production endpoints added, modified, merged, or deployed; no unqualified compute activated.

End of notes.
