# B_RECONCILE — WVR-PAR-01 Program B Architecture Reconciliation Report

**work_package_id:** B_RECONCILE  
**Track:** B — Work Packages B2–B6 reconciliation against the correct baseline (B1 baseline already PASS, pinned to dcbf122f)  
**Repository:** /Users/jjem/Projects/ai-saas (origin https://github.com/invidias-codem/ai-saas.git)  
**Documentation branch:** documentation/wvr-par-01-reconciliation (created from dcbf122f; docs/architecture/weaver-experience/)  
**Baseline SHA:** dcbf122f18292775c343064d1ac90d4dcee014db (origin/main HEAD — verified)  
**Local main SHA:** 80c49ad6c6c01f6f665b839695b6f26135041a54 ("docs(pilots): define commercial foundation and first agent C0 slice")  
**Working tree SHA:** d3538784d32933588379d1e6c1661e848964cdf2 (branch blacksmith-migration-9197282; tree-identical to dcbf122f)  
**Production source files changed:** none — read-only task; zero production source files created, modified, or deleted  
**Consolidated artifacts:** docs/architecture/weaver-experience/ (7 files incl. this report)  
**Operational flags (unchanged, remain in force):** IMPLEMENTATION_VERIFIED = FALSE; TRAINING_AUTHORIZED = FALSE; WEAVER_EXPERIENCE_IMPLEMENTATION = NOT_AUTHORIZED. No implementation is claimed by this package.

Ponytail mode: full (read-only, minimal diff, no unrequested abstractions).

---

## 1. Baseline & lineage verification (PASS)

| Check | Command | Result |
|---|---|---|
| Remote main HEAD | `git ls-remote origin refs/heads/main` | dcbf122f18292775c343064d1ac90d4dcee014db (matches local origin/main ref) |
| Local main is ancestor of baseline | `git merge-base --is-ancestor 80c49ad6... dcbf122f...` | YES — clean fast-forward lineage; merge-base(80c49ad6, dcbf122f) = 80c49ad6 |
| Baseline is not ancestor of local main | `git merge-base --is-ancestor dcbf122f... 80c49ad6...` | NO (expected; baseline is ahead) |
| Commit count 80c49ad6 → dcbf122f | `git rev-list --count 80c49ad6..dcbf122f` | 54 commits |
| Diff stat 80c49ad6 → dcbf122f | `git diff --stat 80c49ad6 dcbf122f` | 93 files changed, +7191/−1131 |
| Working tree vs baseline | `git diff-tree -r d3538784 dcbf122f` | 0 differing entries — tree(d3538784) == tree(dcbf122f) byte-identical |
| dcbf122f nature | `git log --oneline -2 dcbf122f` | Merge commit "Merge pull request #575 ... blacksmith-migration-9197282"; second parent = d3538784 |

Conclusion: local main 80c49ad6 is a strict prefix of origin/main history; 80c49ad6 → dcbf122f is a clean 54-commit fast-forward (93 files, +7191/−1131). Working tree content is byte-identical to the baseline; only commit metadata differs (non-merge branch head d3538784 vs its merge commit dcbf122f). No file-level uncertainty remains.

## 2. The 8 changed mapped-service paths (80c49ad6 → dcbf122f)

All 8 paths confirmed present in `git diff --name-only 80c49ad6 dcbf122f` and PRESENT at dcbf122f (`git cat-file -e`). None removed.

| # | Path | Affects mapped backend service? | How |
|---|---|---|---|
| 1 | app/api/approval/resume/route.ts | YES — durable HITL approval resume (consumer of agenticToolSet + durableApprovalStore) | Auth narrowed: `limitApiEndpoint` rate limit (mutation), zod `decisionSchema`, `getDurableApproval(approvalId, userId)`, workspace rows require `getWorkspaceAccess` role === 'owner' (shared delegated mutation not qualified), post-claim authority re-check, `tool.execute` forced `userRole: 'user'`, rejects `requiresSandbox`/`admin`/`orgContext` tools, non-retryable 503 on unexpected error. More restrictive, not newly exposed. |
| 2 | app/api/conversations/new/route.ts | YES — conversation creation (chat surface) | `firebaseAdmin`/`uuid`/direct Clerk `auth()` imports removed; ownership checks — `workspaceId`/`operatingProfileId` must belong to `user.userId` via `supabaseAdmin` (404 otherwise), rate limiting, zod body validation, `instanceof` auth-error handling. Shared conversation creation not widened. |
| 3 | app/api/integrations/telegram/webhook/route.ts | YES — Telegram integration webhook | `child_process` `execFileSync`/`execSync` removed — `/engineer` and `/blog` autonomous command handlers, `.next/cache/latest_plan.json` plan state, and `git push`/PUSH_PR callback are GONE ("Engineering and publishing commands are disabled pending approval qualification"; callbacks → 403). `verifyTelegramWebhookSecret` (X-Telegram-Bot-Api-Secret-Token) added before any processing; tightened contact verification; `isTelegramPrivateAdmin` admin check; generic non-leaky errors. **RCE surface eliminated.** |
| 4 | app/api/v1/tasks/[taskId]/stream/route.ts | YES — partner task stream (agentic execution plane) | Rewritten from long-lived `ReadableStream` SSE poll loop to bounded single-poll snapshot: `authenticatePartner('stream:read')`, task row filtered by `workspace_id`, audit rows filtered by `user_id = partner_ws_${workspaceId}` + `metadata->>taskId` + `trace_id`, limit 200; legacy unbound trace-only reads omitted; connection closed after one snapshot. Stale-authority persistent-connection window removed. |
| 5 | app/api/webhooks/paypal/route.ts | YES — PayPal billing webhook + credit top-up | `verifyPayPalWebhook` signature verification before any DB write (401 on fail); strict `DECIMAL_AMOUNT_RE`, 1,000,000-cent cap, USD-only, `status === COMPLETED`, capture ID required (no event-ID fallback), `PAYPAL_MERCHANT_ID` vs `payee.merchant_id` fail-closed, idempotent `payment_events` insert. **Removed Clerk payer-email lookup and `increment_credits` ledger write — credits are NOT issued; returns 402 "Settlement pending S8 atomic ledger qualification." PayPal credit issuance BLOCKED pending S8.** |
| 6 | app/api/workspaces/[workspaceId]/harness/grants/route.ts | YES — workspace harness root grants | zod `grantSchema` (path/label/read_only/allow_destructive; destructive+read_only mutually exclusive), rate limiting (mutation + query), `ownsWorkspace()` owner-only check (404 otherwise), Next.js 15 `Promise<params>`. |
| 7 | app/api/workspaces/[workspaceId]/route.ts | YES — workspace route | GET: auth + rate limit + `getWorkspaceAccess`/`canWorkspaceRole(role, 'workspace:read')` (404 on insufficient role); PATCH: added `.eq('user_id', userId)` ownership guard. |
| 8 | lib/agents/core/capabilityManifest.ts | YES — capability manifest itself | Additive only: imports `renderCognitiveExpansionInstruction` from `lib/intelligence/cognition/expansion`; `buildWeaverSystemInstruction` gains optional `intellectualDepth` param. No capability-id or status change. |

Net effect: no previously mapped service removed; one route's autonomous-execution behaviors removed (Telegram), one credit-issuance path fail-closed (PayPal), several routes hardened (rate limiting, ownership/RBAC re-verification, signature verification, bounded streams). All classifications from B1 hold with the PayPal caveat.

## 3. Re-attestation matrix — B1–B6 artifacts against dcbf122f

Substance unchanged (tree identity); baseline attribution moved from 80c49ad6 to dcbf122f in the consolidated copies; scratch originals retain their pre-reconciliation attribution.

| Artifact (WP) | Path in docs branch | Baseline before | Baseline after | Substance change at dcbf122f | Drift risk | Status |
|---|---|---|---|---|---|---|
| B1 Backend Source & Authority Inventory | docs/architecture/weaver-experience/BACKEND_SOURCE_INVENTORY.md | 80c49ad6 | dcbf122f (already pinned in scratch original) | None — inventory already dcbf122f-pinned; §18 delta reviewed | none | PASS |
| B2 Component Backend Map | docs/architecture/weaver-experience/COMPONENT_BACKEND_MAP.md | 80c49ad6 | dcbf122f | None — 3 touched routes stricter, none removed | none | PASS |
| B3 API Contracts | docs/architecture/weaver-experience/API_CONTRACTS.md | 80c49ad6 | dcbf122f | None — only delegation target touched (capabilityManifest) is additive | none | PASS |
| B4 Authority Matrix | docs/architecture/weaver-experience/AUTHORITY_MATRIX.md | 80c49ad6 | dcbf122f | None — delta narrows auth, consistent with gates | none | PASS |
| B4 Threat Model | docs/architecture/weaver-experience/THREAT_MODEL.md | 80c49ad6 | dcbf122f | None — Relay exchange/observe/trigger unchanged by delta | none | PASS |
| B5 Muse Device Protocol | docs/architecture/weaver-experience/MUSE_DEVICE_PROTOCOL.md | 80c49ad6 | dcbf122f | None — all 6 Relay endpoints present | none | PASS |
| B6 Expression Protocol | docs/architecture/weaver-experience/EXPRESSION_PROTOCOL.md | 80c49ad6 | dcbf122f | None — token baseline unchanged, no state semantic depends on delta | none | PASS |

41/41 delegation targets referenced across B2–B6 verified PRESENT at dcbf122f via `git ls-tree -r dcbf122f --name-only` (all `app/api/*`, `lib/*` paths named in the artifacts). Drift risk: none at content level; attribution is the only change.

## 4. Verification of the 11 architecture deliverables

| # | Deliverable | Where | Present at dcbf122f? | Consistent? | Status |
|---|---|---|---|---|---|
| D1 | BACKEND_SOURCE_INVENTORY.md (B1) | docs/.../BACKEND_SOURCE_INVENTORY.md | Yes (dcbf122f-pinned) | Yes — 185 route.ts, 18 inventory areas, G1–G5 open | PASS |
| D2 | COMPONENT_BACKEND_MAP.md (B2) | docs/.../COMPONENT_BACKEND_MAP.md | Yes — all mapped routes PRESENT | Yes — UNMAPPED entries and G2/G4 annotations retained | PASS |
| D3 | API_CONTRACTS.md (B3) | docs/.../API_CONTRACTS.md | Yes — 41/41 delegation targets PRESENT | Yes — every /api/weaver/v1 route delegates to existing B1 service | PASS |
| D4 | AUTHORITY_MATRIX.md (B4) | docs/.../AUTHORITY_MATRIX.md | Yes — all gate enforcement points PRESENT | Yes — gates unchanged by delta; delta is stricter | PASS |
| D5 | THREAT_MODEL.md (B4) | docs/.../THREAT_MODEL.md | Yes — Relay exchange/observe/trigger baseline paths present | Yes — T-01/T-02/T-03/T-10 remain open mitigations | PASS |
| D6 | MUSE_DEVICE_PROTOCOL.md (B5) | docs/.../MUSE_DEVICE_PROTOCOL.md | Yes — 6 Relay endpoints PRESENT | Yes — pipeline maps to B1 Relay endpoints | PASS |
| D7 | EXPRESSION_PROTOCOL.md (B6) | docs/.../EXPRESSION_PROTOCOL.md | Yes — all 10 state event sources PRESENT | Yes — token baseline unchanged | PASS |
| D8 | Authority gates G1–G7 | AUTHORITY_MATRIX §2 | Yes (requireAuth, workspaceAccess, requirePlan, budgetGuard, resolveRuntime, relay gateway, capability registry) | Yes — all 7 gates: dev qualification, hardware availability, user perms, workspace perms, commercial entitlement, runtime availability, resource/budget | PASS |
| D9 | 4 commercial tiers | AUTHORITY_MATRIX §3 | Yes — Free, Premium, Agent Pro, Business | Yes — only G5 differs by tier; G1–G4, G6–G7 identical across tiers | PASS |
| D10 | Threat register T-01–T-11 | THREAT_MODEL §2 | Yes — all 11 threats documented | Yes — T-01/T-02/T-03/T-10 open mitigations; T-11 boundary documented (Delta Engine ≠ sensory prediction engine) | PASS |
| D11 | State-sync behavior | deviceSync + /api/sync/* | Yes — deviceSync PARTIALLY_IMPLEMENTED (in-memory Map, not authoritative) | Yes — G2 gap documented consistently across B2/B3/B5/B6; no cross-device convergence claimed | PASS (gap documented) |
| D12 | Muse pipeline | MUSE_DEVICE_PROTOCOL §13 | Yes — Relay endpoints PRESENT | Yes — Muse → Relay → World Model → Delta Engine → Decision Plane → Engram → Weaver projection; mitigations design-only, not implemented | PASS (design baseline) |

All 11 deliverables are present and internally consistent.

## 5. Internal consistency cross-checks

- **B2 ↔ delta:** No B2 component maps to a removed/changed route without annotation. The 3 delta paths touching B2-mapped surfaces (conversations/new, workspaces/[workspaceId], capabilityManifest) are all stricter (owner-scoped, RBAC-gated, additive-only); B2's UNMAPPED entries and G2/G4 gap annotations are unchanged.
- **B3 ↔ B1:** All 17 /api/weaver/v1 routes delegate to B1-authoritative existing services; 41/41 delegation targets verified PRESENT at dcbf122f. Only delegation target touched by the delta (capabilityManifest.ts) changed additively — no catalog/status change; no mobile/Muse surface advertised (manifest remains web|trigger-worker).
- **B4 ↔ delta:** All seven gate enforcement points PRESENT at dcbf122f; the delta narrows authorization (PayPal signature verification fail-closed, Telegram autonomous-command removal, owner-only grants/resume) — consistent with, stricter than, gates G1–G7. Commercial tiers unchanged; G5 remains the sole tier-differing gate.
- **State synchronization:** deviceSync G2 (in-memory, non-authoritative, wiped on cold start) documented identically in B2, B3, B5, B6 — no cross-device consistency is claimed anywhere.
- **Muse ↔ B1 Relay:** B5 §13 pipeline stages [1]–[8] map to exchange/observe/poll/result/intent/trigger + world-model/decision/engram, all PRESENT at dcbf122f; T-01/T-02/T-03 mitigations are design-only (baseline Relay code unmodified by this package) and remain open findings.

## 6. Consolidation into documentation branch

Branch `documentation/wvr-par-01-reconciliation` created from dcbf122f on top of local main's ancestor content (tree-identical working tree). Production source untouched; not committed to main or any protected branch.

Contents of docs/architecture/weaver-experience/:
- BACKEND_SOURCE_INVENTORY.md (B1, re-attested)
- COMPONENT_BACKEND_MAP.md (B2, re-attested)
- API_CONTRACTS.md (B3, re-attested)
- AUTHORITY_MATRIX.md (B4, re-attested)
- THREAT_MODEL.md (B4, re-attested)
- MUSE_DEVICE_PROTOCOL.md (B5, re-attested)
- EXPRESSION_PROTOCOL.md (B6, re-attested)
- B_RECONCILE_REPORT.md (this report)

Scratch originals remain in /Users/jjem/.hermes/cache/scratch/ (unmodified). The pre-existing untracked repo-root BACKEND_SOURCE_INVENTORY.md (30,382 bytes, older draft; differs from the scratch final) was left untouched and is not part of the consolidation.

## 7. Draft PR status

gh CLI: available at /usr/local/bin/gh, logged in as `invidias-codem` (token scoped, active), protocol https. Repository access confirmed (origin = github.com/invidias-codem/ai-saas). Push of the documentation branch and draft PR creation are authorized and will be executed after this report is committed. If any gh step fails, this document constitutes the PR-ready state (branch, contents, and base=main target are in place).

---

## Commands executed

| # | Command | Exit code | Outcome |
|---|---|---|---|
| 1 | `git status --short; git branch -a -v; git remote -v; git rev-parse HEAD; git rev-parse main; git rev-parse --verify dcbf122f...` | 0 | HEAD d3538784 (blacksmith-migration-9197282); main = 80c49ad6; dcbf122f present locally; origin = github.com/invidias-codem/ai-saas |
| 2 | `which gh; gh auth status` | 0 | gh available; logged in as invidias-codem |
| 3 | `git merge-base --is-ancestor 80c49ad6 dcbf122f` | 0 | YES |
| 4 | `git rev-list --count 80c49ad6..dcbf122f` | 0 | 54 commits |
| 5 | `git diff --stat 80c49ad6 dcbf122f` | 0 | 93 files, +7191/−1131 |
| 6 | `git diff --name-only ... \| grep -F <8 mapped paths>` | 0 | All 8 mapped paths present in delta |
| 7 | `git ls-tree -r dcbf122f --name-only` + 41 targeted presence checks | 0 | All 41 delegation/key targets PRESENT at dcbf122f |
| 8 | `git ls-remote origin refs/heads/main` | 0 | origin/main = dcbf122f (remote HEAD confirmed) |
| 9 | `git checkout -b documentation/wvr-par-01-reconciliation dcbf122f` | 0 | Branch created |
| 10 | `cp <6 scratch artifacts> docs/architecture/weaver-experience/` | 0 | 6 files consolidated |
| 11–17 | 7 × `patch` (6 baseline headers + 7 re-attestation notes across 7 files) | 0 | All patches applied; diffs verified |
| 18 | `write_file B_RECONCILE_REPORT.md` | 0 | Report written |

## Tests and results

None executed — documentation-only task; no runtime, schema, billing, flag, or deploy changes. `__tests__/` and `jest.config.js` exist in the repo but were not run (out of scope, read-only constraint).

## Evidence artifacts

1. Documentation branch `documentation/wvr-par-01-reconciliation` (based on dcbf122f), containing docs/architecture/weaver-experience/ with 7 re-attested files + this report (primary evidence).
2. `git ls-tree -r dcbf122f --name-only` presence check: 41/41 B2–B6 delegation targets PRESENT at dcbf122f (saved /tmp/dcbftree.txt, 35,433 tree entries).
3. `git diff --stat 80c49ad6 dcbf122f`: 93 files, +7191/−1131; `git rev-list --count`: 54 commits; `git diff-tree -r d3538784 dcbf122f`: 0 differences.
4. `git ls-remote origin refs/heads/main`: dcbf122f (remote main HEAD confirmed).

## Findings closed

- Baseline attribution: all B1–B6 consolidated copies now cite dcbf122f (moved from 80c49ad6); scratch originals untouched. CLOSED.
- Lineage: 80c49ad6 → dcbf122f confirmed clean fast-forward, 54 commits, 93 files, +7191/−1131. CLOSED.
- 8 mapped paths: identified, effects characterized, none removed, Telegram RCE surface removed, PayPal credit issuance fail-closed. CLOSED.
- Delegation-target presence: 41/41 verified PRESENT at dcbf122f. CLOSED.
- Drift risk: documented as none for all 7 artifacts (tree-identical working tree). CLOSED.
- Internal consistency: B2/B3/B4/state-sync/Muse cross-checks all consistent. CLOSED.

## Remaining findings (carried forward, unchanged; design mitigations only, not fixes)

- G1–G5 (persistent agent identity, authoritative cross-device state, durable leases, durable UCOL DDL, chat-time credit deduction) — open from B1, unaffected by delta.
- T-01, T-02 (Relay exchange/observe device-ownership verification), T-03 (trigger `requires_approval: false` bypass), T-10 (neural-training consent gate) — open from B4/B5.
- PayPal credit issuance BLOCKED — 402 pending S8 atomic ledger qualification at dcbf122f.
- RF1–RF4 (deviceSync non-authoritative, durableEngine manual DDL, UNMAPPED evolution/tasks stores, G5 chat-time deduction) — documented in B6 §11.

## Dependencies

- git (local), gh CLI (authenticated as invidias-codem), read-only HTTPS access to origin github.com/invidias-codem/ai-saas (ls-remote confirmed; push for docs branch authorized).
- No new dependencies, no builds, no package installs.

## Security implications

- Read-only on production source: no source file modified; no secrets, credentials, or tokens introduced into docs (designs reference env-var names only; no partner credentials exposed — consistent with API_CONTRACTS §0 and AUTHORITY_MATRIX rule 3).
- PayPal top-up credit issuance remains fail-closed (402 pending S8); no billing change made.
- Telegram autonomous-command (RCE) surface confirmed removed at dcbf122f.
- Documentation branch contains design-level threat/authority info only; no exploitable implementation details beyond what is already in the public source tree.
- IMPLEMENTATION_VERIFIED, TRAINING_AUTHORIZED, WEAVER_EXPERIENCE_IMPLEMENTATION flags remain FALSE/NOT_AUTHORIZED.

## Resource consumption

Minimal: git read commands + 7 file copies + patches; no builds, no tests, no network beyond `git ls-remote` to origin.

## Deviations

None from the mission. Note: repo-root untracked `BACKEND_SOURCE_INVENTORY.md` (older 30,382-byte draft, differs from scratch final) was pre-existing and left untouched — not part of production source and not part of the consolidation.

## 8. WEX-R07 Traceability Matrix — Eleven Original Deliverables

Each original deliverable is mapped to its consolidated section location (file + section in `docs/architecture/weaver-experience/`), classified as **existing functionality** (source present at dcbf122f, read-only attested) or **proposed enforcement** (design artifact, not implemented, not approved), with cross-links. Source presence is never treated as gate implementation: enforcement points exist as source functions, but gates G1–G7 are not qualified as a production gate chain (G1–G5 OPEN; G6/G7 env-gated OFF).

| # | Deliverable | Consolidated section location | Classification | Cross-links |
|---|-------------|------------------------------|----------------|-------------|
| D1 | BACKEND_SOURCE_INVENTORY.md | BACKEND_SOURCE_INVENTORY.md §1–§21 (185 route.ts, 18 inventory areas, G1–G5 open) | Existing functionality (inventory of source) | B2 §cross-cutting, B4 §2–§4, B1 §18 delta, §19 findings |
| D2 | COMPONENT_BACKEND_MAP.md | COMPONENT_BACKEND_MAP.md §1–§9 (GP/WE/AP/LO components, UNMAPPED entries, G2/G4 annotations) | Existing components + proposed APIs (APIs design-only) | B1 §2–§19, B3 §2, B4 §2, B6 §4–§5 |
| D3 | API_CONTRACTS.md | API_CONTRACTS.md §0–§5 (17 proposed /api/weaver/v1 routes R1–R17, delegation targets) | Proposed enforcement (gateway not implemented, no route wired) | B1 §2–§19, B2 §cross-cutting, B4 §2, §4 non-implementation |
| D4 | AUTHORITY_MATRIX.md | AUTHORITY_MATRIX.md §2 (gates G1–G7), §3 (4 commercial tiers), §4 (enforcement rules) | Proposed authority enforcement; enforcement points are existing source functions (requireAuth, workspaceAccess, requirePlan, budgetGuard, resolveRuntime, relay gateway, capability registry) | B2 §gaps G1–G5, B4 THREAT_MODEL, B5 §2 gates |
| D5 | THREAT_MODEL.md | THREAT_MODEL.md §2 (threat register T-01–T-11), §3 (boundary review), §5 (residual risk) | Existing threat model (design-level), mitigations proposed not fixed | B4 AUTHORITY_MATRIX rules, B5 §2–§3, B6 §10–§11 |
| D6 | MUSE_DEVICE_PROTOCOL.md | MUSE_DEVICE_PROTOCOL.md §1–§17 (enrollment, credentials, signed envelopes, §13 governed pipeline) | Proposed design only — no firmware, no hardware, no source writes | B4 §2 gates, THREAT_MODEL T-01/02/03/10/11, B1 §13 relay, §14 deviceSync |
| D7 | EXPRESSION_PROTOCOL.md | EXPRESSION_PROTOCOL.md §1–§12 (token baseline §1 verified in app/mineral-copper.css; expression states §4; no-fabricated-telemetry §5) | Proposed design; token baseline existing (mineral-copper.css IMPLEMENTED, unchanged at dcbf122f) | B1 §17 UI asset, B2 UI surfaces, B5 pipeline, B4 §5 privacy |
| D8 | Authority gates G1–G7 | AUTHORITY_MATRIX.md §2 (gate table); enforcement points: lib/security/apiAuth.ts, lib/security/workspaceAccess.ts, lib/security/requirePlan.ts, lib/security/budgetGuard.ts, lib/intelligence/execution/contracts.ts (resolveRuntime), lib/relay/gateway.ts, lib/agents/core/capabilityManifest.ts | Enforcement-point source files present at dcbf122f; qualified gate chain NOT implemented (G1–G5 OPEN findings; G6/G7 env-gated OFF) | B1 §3, §15, §16, §19; B4 §2; B5 §2; B6 §9 |
| D9 | 4 commercial tiers (Free / Premium / Agent Pro / Business) | AUTHORITY_MATRIX.md §3 (tier → capability-class entitlement map) | **Proposed, not approved** — entitlement map only; no pricing, no credit-cost changes, no new paid gates; G5 sole tier-differing gate | B4 §3–§4, B2 entitlement column, B3 WeaverEntitlementV1 (R15/R16) |
| D10 | Threat register T-01–T-11 | THREAT_MODEL.md §2 (all 11 threats with gates, likelihood, impact, mitigation, residual) | Existing design artifact; T-01/T-02/T-03/T-10 mitigations OPEN (design-only) | B4 AUTHORITY_MATRIX §4 rules 5–6, 9; B5 §2, §16; B6 §11 |
| D11 | State-sync behavior + Muse pipeline | B1 §14 deviceSync (PARTIALLY_IMPLEMENTED, in-memory Map, not authoritative, G2); MUSE_DEVICE_PROTOCOL.md §13 (Muse → Relay → World Model → Delta Engine → Decision Plane → Engram → Weaver projection) | deviceSync = existing functionality, non-authoritative; Muse pipeline = proposed design, not implemented | B1 §138–142, §19 G2; B3 R5/R9; B4 G2; B5 §13; B6 §4 state 7/8, §9 gap |

**Existing vs proposed rule applied throughout D1–D11:** where a source file exists (e.g. requireAuth, workspaceAccess, relay gateway, capability manifest, deviceSync, PayPal webhook), the deliverable is "existing functionality" only as source presence; where the deliverable is an enforcement claim (qualified gates G1–G7, tier enforcement G5, authoritative cross-device sync, Muse pipeline), it is "proposed enforcement" and explicitly not implemented this cycle. No qualification, hardware, or commercial gate is claimed implemented solely because source files exist.

## 9. Bidirectional Traceability Chains

Structure per mapped component: **UI component → API contract → backend service → authority gate (G1–G7) → persistent state → acceptance test**. Links marked **UNMAPPED** where no authoritative server-side state was found in B1/B2; no backend state is invented. Representative chains from COMPONENT_BACKEND_MAP.md (B2) and API_CONTRACTS.md (B3):

| Chain | UI component | API contract | Backend service | Authority gate | Persistent state | Acceptance test |
|-------|-------------|--------------|-----------------|----------------|------------------|-----------------|
| C1 | WE-08 Conversation (Composer, useChatStream) | POST /api/v1/conversation (B2); R8 POST /chat (B3, proposed) | app/api/conversations/route.ts + lib/llm/conversationEngine.ts (existing) | G3 requireAuth; G4 workspaceAccess (agentic: workspace member+, sensitive_tools:use); G5 requirePlan | conversation messages table (existing) | "message sent + received" (B2 WE-08) |
| C2 | AP-13 Actions | POST /api/v1/actions (B2); R17 GET/POST /approvals (B3, proposed) | lib/relay/gateway.ts queueCommand; app/api/relay/{trigger,result}/route.ts (existing) | G1–G7; requires_approval default true (server); no agent self-approval | relay_commands (status pending→approved/rejected/executing→success/failure) | "action executed" (B2 AP-13); rejected commands never execute (B3 R17) |
| C3 | GP-04 Sense / WE-02 Signal status | GET /api/v1/sense (B2, proposed) | lib/relay/gateway.ts assembleDeviceContext → relay_observations (existing) | G2 device ownership (user_id + device_id); T-01/T-02 ownership gap OPEN | relay_observations (existing table; ownership check NOT enforced — gap) | "observations returned" (B2 GP-04/WE-02) — chain valid, gate G2 partially unimplemented |
| C4 | WE-07 Personal memory / LO-04 Memory inspection | GET /api/v1/memory (B2); R6 GET/POST /journal (B3, proposed) | lib/memory/graphStore.ts + app/api/memory/list/route.ts; memory/episodic (existing) | G4 ownership via requireOwnership / getWorkspaceAccess | memory_bank, graph_nodes/edges, wm_events (existing, RPC-deploy dependent) | "graph queryable" / "inspection returns" (B2 WE-07, LO-04) |
| C5 | LO-01 World Model visualization | GET /api/v1/world-model (B2); R10 GET /world-model (B3, proposed) | lib/world-model/* + DeltaEngine.ts scoreClaims (existing) | G4 read ownership | wm_events (event-sourced ASSERTED/OBSOLETED), graph projections | "graph renders" (B2 LO-01); Delta Engine = textual claim audit only, never actuation (THREAT_MODEL T-11) |
| C6 | GP-08 Premium chat entry / AP-15 Plan and usage | GET /api/plan/check (B2); R15 GET /entitlements, R16 GET /usage (B3, proposed) | app/api/plan/check/route.ts + lib/credits.ts + lib/subscription/* (existing) | G5 commercial entitlement (server-side, never client claims) | supporter_credits table (existing single ledger) | "paywall enforces" / "usage accurate" (B2 GP-08/AP-15); G5 chat-time deduction gap OPEN (B1 G5) |
| C7 | AP-09 Workflows | POST /api/v1/workflows (B2); R14 GET/POST /workflows (B3, proposed) | lib/ucol/runtime/durableEngine.ts → ucol_workflows (existing code, DDL manual — G4 gap) | G4 workspace access; ucol_workflows DDL not applied (operator-applied, commented CREATE TABLE) | ucol_workflows — **UNMAPPED persistent state** until DDL applied | "workflow runs" (B2 AP-09) — executable only after DDL applied; 3 retries + DLQ status='failed' |

**UNMAPPED links register (explicit, no invented backend state):**
- GP-02 Discover mode: server state UNMAPPED; persistent DS UNMAPPED → GET /api/v1/discover proposed only.
- GP-05 Play session: server state UNMAPPED; persistent DS UNMAPPED → POST /api/v1/play/session proposed only; execution plane env-gated OFF.
- WE-01 Pulse-to-perception: server state UNMAPPED; persistent DS UNMAPPED → POST /api/v1/perception proposed only.
- WE-06 Nearby devices: server state "nearby devices" via lib/deviceSync.ts — **UNMAPPED as authoritative** (in-memory, not authoritative, G2); GET /api/v1/devices/nearby proposed only.
- AP-10 Tasks: server state UNMAPPED; persistent DS UNMAPPED → POST /api/v1/tasks proposed only; sync via /api/sync/conversation (B2 note) not a task store.
- AP-17 Notifications: server state UNMAPPED; persistent DS UNMAPPED → GET /api/v1/notifications proposed only.
- WE-09/WE-10 Vision/voice development milestones: UNMAPPED (B2; API_CONTRACTS R7 /evolution UNMAPPED, 501).
- Muse device registry (muse_devices): absent from inspected relay migrations — **UNMAPPED persistent state**; proposed in B5 §3–§4, not implemented.

## 10. Existing Functionality vs Proposed Authority Enforcement (Explicit Distinction)

| Item | Existing functionality (source present @ dcbf122f) | Proposed enforcement (not implemented / not approved this cycle) |
|------|---------------------------------------------------|------------------------------------------------------------------|
| Authentication (G3) | requireAuth (Clerk), apiAuth.ts, auth/user route — server-side per route | None beyond existing; no client-trusted claims |
| Workspace RBAC (G4) | workspaceAccess.ts owner/admin/member/viewer; revocation by row deletion | Org-scoped RBAC for Business tier activation (proposed) |
| Commercial entitlement (G5) | requirePlan + credits.ts exist; plan/check route exists | 4-tier entitlement map (Free/Premium/Agent Pro/Business) is proposed, **not approved**; no pricing or credit-cost changes |
| Capability qualification (G1) | capabilityManifest.ts identity 'weaver', 8 capability ids; no agent registry | Persistent agent identity root / DID — not implemented (G1 OPEN) |
| Hardware availability (G2) | Relay exchange/observe/poll/result/intent/trigger present; deviceSync exists (in-memory, not authoritative) | Authoritative cross-device device sync, muse_devices registry, device ownership checks at exchange/observe — not implemented (G2 OPEN, T-01/T-02 OPEN) |
| Runtime availability (G6) | execution plane contracts + accountCompute present, env-gated OFF (ENABLE_ACCOUNT_COMPUTE_* default off) | Daytona VM lifecycle activation — not implemented this cycle |
| Resource/budget (G7) | budgetGuard, spend_credits RPC idempotency, single ledger | Chat-time credit deduction enforcement not observed (G5/OPEN); PayPal top-up credit issuance BLOCKED (402 pending S8) |
| Gates G1–G7 as a chain | All 7 enforcement points present in source | Qualified gate chain (short-circuit, server-side audit per decision) — design intent, not production-qualified |
| /api/weaver/v1 gateway R1–R17 | None — no route exists or is wired | Proposed delegation to existing B1 services; explicitly NOT implemented (API_CONTRACTS §4) |
| Muse pipeline (B5 §13) | Relay endpoints present; world model + Delta Engine present | Signed envelopes, device-to-owner binding, credential rotation, consent-gated ingestion — proposed, not implemented |
| 4 commercial tiers | Tier labels referenced in AUTHORITY_MATRIX §3 | **Proposed, not approved** — entitlement map only; activation is a future commercial decision |

No gate is claimed implemented solely because its source file exists. Enforcement-point presence ≠ qualification; G1–G5 remain OPEN findings, G6/G7 are env-gated OFF.

## 11. Implementation Roadmap (Ordered, Gated — No Implementation Claimed This Cycle)

Entry condition for every phase: prior phase's gates verified and IMPLEMENTATION_VERIFIED remains FALSE until a phase is executed and verified; this cycle claims no implementation. All phases are design-baselined only.

| Phase | Objective | Gates addressed | Exit criteria (gates) | Status this cycle |
|-------|-----------|-----------------|----------------------|-------------------|
| S0 (baseline, complete) | Docs consolidated & re-attested @ dcbf122f; PayPal fail-closed (402 pending S8); Telegram autonomous-command RCE surface removed; routes hardened (ownership/RBAC/signature/bounded streams) | G1–G7 enforcement points present | All 11 deliverables verified present & consistent (Section 4) | Complete — documentation only |
| S1 | Relay device ownership: exchange/observe verify device.user_id == authenticated user; bind (user_id, device_id); muse_devices registry DDL | G2 (close T-01/T-02), G3 | Exchange rejects foreign device_id conflict; observe inserts only for owned device; device registry persistent | Not started — blocked by read-only scope |
| S2 | Approval hardening: trigger routes through queueCommand (requires_approval default true), remove hardcoded false; T-10 neural-training consent gate (explicit, per-entity, revocable, tier-blind); G5 chat-time credit deduction enforcement | G4 (no agent self-approval — T-03), G5, T-10 | Trigger bypass removed; consent gate present; spend path atomic with idempotency | Not started — blocked by read-only scope |
| S3 | Durable foundations: ucol_workflows DDL applied (operator, G4); deviceSync backed by persistent relay tables (cross-device convergence); G1 agent identity root qualified | G1, G2, G4 | Workflows persist across cold starts; device sync survives cold start; agent principal registry | Not started — blocked by read-only scope |
| S4 | /api/weaver/v1 gateway R1–R17 (additive, feature-flagged, behind manifest extension); Muse signed-envelope pipeline stages [1]–[8] | G1–G7 per route; B5 pipeline | Routes delegate to existing services; no client credentials; UNMAPPED entries remain documented gaps | Not started — design only (API_CONTRACTS §4) |
| S5 (future, uncommitted) | Commercial tier activation Free/Premium/Agent Pro/Business — **proposed, not approved**; PayPal unblock pending S8 atomic ledger qualification; MLX local Apple Silicon inference — BLOCKED, hardware/thermal/unified-RAM not qualified | G5 (commercial), G6 (runtime) | Tier entitlements server-side enforced; PayPal 402 lifted only after S8 qualification; MLX not on this cycle roadmap | Not approved; not scheduled |

Ordering rule: no phase begins until the prior phase's exit criteria are verified; no implementation is claimed in this work package.

## 12. Findings Register

Carried forward from B1–B6 (design mitigations, not fixes; repository read-only for this package):

| ID | Finding | Status | Disposition |
|----|---------|--------|-------------|
| G1 | No persistent agent identity root (manifest identity = literal 'weaver'; no DID/agent registry; engram stub unintegrated + compile defect) | OPEN | Documented in B1 §19; addressed only as design (WeaverIdentityV1 in B3) |
| G2 | Cross-device state not authoritative (deviceSync in-memory Map, wiped on cold start, writes nothing to relay tables) | OPEN | B1 §14, §19; B3 F3/RF1; B5 §16 gap |
| G3 | Decision leases in-process only (module-level Map, die with lambda) | OPEN | B1 §19 G3 |
| G4 | Durable UCOL workflows need manual DDL (ucol_workflows CREATE TABLE commented) | OPEN | B1 §19 G4; B3 RF2 |
| G5 | Chat-time credit deduction not observed; increment_credits does not prevent negative balance | OPEN | B1 §19 G5; B3 RF4 |
| T-01 | Relay exchange device-ID collision/hijack (no user ownership check on conflict) | OPEN | THREAT_MODEL §2; B5 §2 mitigation (proposed) |
| T-02 | Relay observe observation injection (no device-ownership check) | OPEN | THREAT_MODEL §2; B5 §2 mitigation (proposed) |
| T-03 | Relay trigger hardcodes requires_approval: false (agent self-approval) | OPEN | THREAT_MODEL §2; B5 §2 mitigation (proposed) |
| T-10 | No neural-training consent gate; tier does not auto-grant training | OPEN | THREAT_MODEL §2; AUTHORITY_MATRIX rule 9; B5 §15 prohibition |
| PayPal credit issuance | Top-up settlement returns 402 "Settlement pending S8 atomic ledger qualification" | BLOCKED | B1 §16 delta #5; B2 §28 delta #5; 402 pending S8 |
| MLX | Local Apple Silicon MLX inference (Qwen3-1.7B-MLX-4bit reference in docs/architecture/lattice-intelligence-model-plane.md) | BLOCKED | Not a service; hardware/thermal/unified-RAM feasibility unverified; not on this cycle roadmap |
| RF1 | deviceSync non-authoritative (cross-device consistency unavailable) | OPEN | B1 §14; B3 RF1; B6 §11 RF1 |
| RF2 | durableEngine ucol_workflows DDL commented, not a migration | OPEN | B1 §19 G4; B3 RF2; B6 §11 RF2 |
| RF3 | Evolution/tasks data stores UNMAPPED (no server state identified) | OPEN | B2 gaps; B3 RF3; B6 §11 RF3 |
| RF4 | Chat-time credit deduction enforcement gap | OPEN | B1 §19 G5; B3 RF4; B6 §11 RF4 |

**Operational flags (preserved, unchanged):**
- IMPLEMENTATION_VERIFIED = FALSE
- TRAINING_AUTHORIZED = FALSE
- WEAVER_EXPERIENCE_IMPLEMENTATION = NOT_AUTHORIZED
No implementation is claimed by this package; no gate, tier, or hardware capability is activated.

## 13. Remaining Uncertainties

- Whether enforcement-point source files (requireAuth, workspaceAccess, requirePlan, budgetGuard, resolveRuntime, relay gateway, capability registry) compose into a short-circuiting, audited gate chain at runtime — not verified by this read-only package (no tests executed; __tests__/ and jest.config.js exist but were not run).
- Whether `relay_devices`/`muse_devices` table DDL exists in any migration beyond the inspected set (20260517081022 … 20260517135236); B5 §16 notes `relay_devices` is written by exchange but no migration was inspected.
- S8 atomic ledger qualification scope and timeline for unblocking PayPal credit issuance — outside this package.
- MLX qualification outcome on Apple Silicon (unified RAM, thermal, sequence length) — outside this package; blocked, not scheduled.
- Commercial tier approval status (Free/Premium/Agent Pro/Business) — proposed entitlement map only; approval authority lies outside this package.

## Final disposition

**work_package_id:** B7_CORRECT (WEX-R07)  
**File edited:** docs/architecture/weaver-experience/B_RECONCILE_REPORT.md (docs-only edit on branch documentation/wvr-par-01-reconciliation @ 6dea4de048a3276381efed7640e8f5b857f9ad28; zero production source files created, modified, or deleted; not committed, not pushed)  
**Sections added:** §8 WEX-R07 traceability matrix (11 deliverables with file + section location, existing-vs-proposed classification, cross-links); §9 bidirectional traceability chains (7 mapped chains + explicit UNMAPPED register, no invented backend state); §10 existing functionality vs proposed authority enforcement distinction; §11 ordered gated implementation roadmap S0–S5 (no implementation claimed this cycle); §12 findings register (G1–G5, T-01/T-02/T-03/T-10 OPEN; PayPal BLOCKED 402 pending S8; MLX BLOCKED; RF1–RF4 carried forward); §13 remaining uncertainties  
**Traceability matrix contents (summary):** D1 inventory → BACKEND_SOURCE_INVENTORY §1–§21 (existing); D2 component map → COMPONENT_BACKEND_MAP §1–§9 (existing components + proposed APIs); D3 contracts → API_CONTRACTS §0–§5 (proposed, not implemented); D4 gates G1–G7 → AUTHORITY_MATRIX §2 (enforcement points present, chain not qualified); D5 threats → THREAT_MODEL §2–§5; D6 Muse protocol → MUSE_DEVICE_PROTOCOL §1–§17 (proposed); D7 expression → EXPRESSION_PROTOCOL §1–§12 (proposed; token baseline existing); D8 gates → AUTHORITY_MATRIX §2 + B1 enforcement points; D9 tiers → AUTHORITY_MATRIX §3 (proposed, NOT approved); D10 threat register → THREAT_MODEL §2; D11 state-sync + Muse pipeline → B1 §14 deviceSync (existing, non-authoritative) + MUSE_DEVICE_PROTOCOL §13 (proposed).  
**Findings register:** OPEN — G1, G2, G3, G4, G5, T-01, T-02, T-03, T-10, RF1, RF2, RF3, RF4; BLOCKED — PayPal credit issuance (402 pending S8), MLX local inference (unqualified hardware).  
**Flags preserved:** IMPLEMENTATION_VERIFIED = FALSE; TRAINING_AUTHORIZED = FALSE; WEAVER_EXPERIENCE_IMPLEMENTATION = NOT_AUTHORIZED.  
**Final disposition:** PASS — WEX-R07 traceability correction complete; all eleven original deliverables mapped with existing-vs-proposed classification, bidirectional chains with UNMAPPED links explicit, gated roadmap and findings register added; no source writes; no implementation claimed; not committed or pushed.
