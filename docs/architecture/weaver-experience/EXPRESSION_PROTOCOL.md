# EXPRESSION_PROTOCOL.md — Lattice OS Weaver: Shared Expression Protocol & Cross-Platform Design Continuity

**Work package:** B6_CORRECT (WEX-R02 correction; docs-only edit — NO source writes, NO production changes, NO commits)
**Status:** DESIGN PROPOSAL + WEX-R02 CORRECTION. Proposed design is not an implemented feature. No source file outside `docs/` was created, modified, or deleted; no production source write was made. No runtime endpoint exists as a result of this document.
**Artifact location:** `/Users/jjem/Projects/ai-saas/docs/architecture/weaver-experience/EXPRESSION_PROTOCOL.md` (docs/ tree; production source code untouched)
**Repository:** `/Users/jjem/Projects/ai-saas`
**Branch inspected:** `documentation/wvr-par-01-reconciliation` (checkout HEAD `6dea4de048a3276381efed7640e8f5b857f9ad28`)
**Baseline (origin/main):** `dcbf122f18292775c343064d1ac90d4dcee014db` — baseline attested at prior consolidation; `app/mineral-copper.css` token baseline re-attested against this checkout (five tokens present, §1). origin/main not re-fetched this session; drift claim rests on prior attestation.
**Evidence consumed:** BACKEND_SOURCE_INVENTORY.md (B1), COMPONENT_BACKEND_MAP.md (B2), API_CONTRACTS.md (B3 — WeaverExpressionStateV1, route R3 GET/PUT /expression), AUTHORITY_MATRIX.md + THREAT_MODEL.md (B4), MUSE_DEVICE_PROTOCOL.md (B5 context). All read-only.

---

## 0. Design mandate

This document defines (a) the shared expression protocol for the Lattice OS Weaver experience and (b) a proposed cross-platform design-token continuity architecture spanning Web, Desktop, iOS, Android, and Muse embedded displays. It is a specification artifact: every behavior below either maps to an existing authoritative backend source (B1–B4) or is explicitly marked proposed/unmapped. Nothing here is implemented, wired, or deployed.

**No fabricated telemetry.** No neural, biometric, or consciousness-related signals are asserted anywhere. Pulse is a visualization of computational/interaction state — never a biological heartbeat, never evidence of consciousness (Genesis pulse-first principle).

---

## 1. Brand reconciliation — Mineral/Copper tokens (verified against source)

Read `app/mineral-copper.css` (IMPLEMENTED UI asset, B1 §161–162, unchanged baseline→HEAD). Five baseline tokens confirmed:

| Role | Token in source | Verified value | Status |
|------|----------------|----------------|--------|
| Mineral Ink | `--lattice-mineral-ink` | `#101916` | present, light + dark (dark text = Limestone) |
| Limestone | `--lattice-limestone` | `#F2EFE5` | present, canvas light / text dark |
| Mist Sage | `--lattice-mist-sage` | `#A5B7A6` | present, text-muted in dark |
| Copper | `--lattice-action` | `#CD7A53` | present under the name `action`; supporting `--lattice-action-hover: #EBAD8A`, `--lattice-copper-text: #874025` (light) / `#EDB291` (dark) |
| Verdigris | `--lattice-verdigris` | `#286D50` | present, focus/fill color; dark variant `#83B998` |

**Discrepancy (design note, not fixed — read-only):** no custom property named `--lattice-copper` exists; Copper #CD7A53 is carried as `--lattice-action`. Cross-platform token architecture below uses semantic role names and maps Copper → action role; it does not invent or write a `--lattice-copper` property into source.

Contrast audit (WCAG, computed, not asserted in source):

| Pair | Ratio | Grade | Guidance |
|------|-------|-------|----------|
| Ink on Limestone | 15.57 | AAA | body text both modes |
| Limestone on Ink (dark) | 15.57 | AAA | body text dark |
| Mist Sage on Ink | 8.46 | AAA | muted text on dark |
| Copper-text #874025 on Limestone | 6.54 | AA | copper labels light mode |
| Copper-text dark #EDB291 on #0D1511 | 10.05 | AAA | copper labels dark mode |
| Verdigris #286D50 on Limestone | 5.38 | AA | interactive fill, UI scale |
| Text-muted #506157 on Limestone | 5.72 | AA | secondary text |
| Copper #CD7A53 on Limestone | 2.81 | FAIL | not for small text/icons on canvas |
| Copper #CD7A53 on dark chrome #122019 | 5.22 | AA | usable on dark surfaces |
| Verdigris #286D50 on dark chrome #122019 | 2.72 | FAIL | not on dark chrome small |
| Action-hover #EBAD8A on Limestone | 1.68 | FAIL | decorative/hover only, never standalone info |
| Border #C4D2C5 on Limestone | 1.37 | FAIL | decorative only |

**Contrast rule:** Ink/Limestone carry all information-critical text. Copper and Verdigris are accent roles only; Verdigris is the focus color (`--lattice-focus`) and passes AA at UI scale on Limestone. Never rely on color alone (screen-reader rule, §8).

---

## 2. Proposed portable design-token architecture (NOT implemented)

Single source of truth: one design-token JSON (proposed file, not created), platform-native transforms generate per-target artifacts. No new dependency; transform is a build-time script if adopted later.

**Token groups (semantic, platform-agnostic):**

- `foundation`: mineral-ink `#101916`, limestone `#F2EFE5`, mist-sage `#A5B7A6`, copper `#CD7A53`, verdigris `#286D50`
- `surface`: canvas (limestone / #0D1511 dark), chrome (#EAEFE6 / #122019 dark), panel (#FFFCF5 / #17251D dark)
- `text`: text (ink / limestone dark), text-muted (#506157 / mist-sage dark), copper-text (#874025 / #EDB291 dark)
- `border`: border (#C4D2C5 / #3C5344 dark), control-border (#78877A / #617968 dark)
- `state`: focus (verdigris), selection (#DCE9DC / #284234 dark), warning (#865211 / #F3C17A dark), danger (#A12F32 / #F0A3A2 dark)
- `motion`: reduced-motion override respects `prefers-reduced-motion` on every platform; animation duration token defaults 200ms, 0ms under reduced motion.

**Platform mapping (proposed targets, zero writes):**

| Platform | Token delivery (proposed) | Theme hook | Notes |
|----------|---------------------------|------------|-------|
| Web (existing) | CSS custom properties in `app/mineral-copper.css`, `@layer base`, `:root`/`:root.dark`, `color-scheme` | `prefers-color-scheme`, class `.dark` | Already implemented; no change |
| Desktop (Electron/Tauri shell) | Same token JSON consumed by the shell's theme layer; tokens injected as CSS variables into the web view and as native accent colors for window chrome | OS dark/light + `.dark` override | Reuses web tokens verbatim; no duplication |
| iOS | `UIColor`/Asset Catalog `.colorset` generated from token JSON; `tintColor = verdigris` | `UITraitCollection.userInterfaceStyle` | Mineral ink/limestone as system-background pair |
| Android | Material3 `values/colors.xml` (`primary` = verdigris, `secondary` = copper/action) + dynamic color opt-in | `isNightMode` | Copper as `secondary` respects its contrast limits (large glyphs only) |
| Muse embedded | Reduced 16/24-bit palette: ink, limestone, verdigris only; copper demoted to indicator-scale; high-contrast mode forced on | Device-defined (no OS theme) | Framebuffer-safe approximations; no generated assets |

Continuity rule: a token's semantic role is identical across platforms (e.g., verdigris = focus/affordance everywhere); only the representation changes. No token is invented that lacks a baseline source value.

---

## 3. Genesis pulse-first expression

**Pulse definition.** The pulse is the user-visible visualization of the Weaver agent's computational and interaction state — what the system is doing right now (idle, observing, reasoning, executing, …). It is an expression primitive owned by the client, grounded in server-authoritative state where available.

**Pulse is NOT.** Not a biological heartbeat. Not mood or affect. Not evidence of consciousness, sentience, or internal experience. Not neural telemetry. No biometric signal of any kind. No pulse state implies, measures, or simulates any biological or mental process. Any client animation of the pulse is a state visualization bound to an event source (§4), never an independent signal.

States and transitions are client-side expressions of server state; the server is authoritative, the client expresses. Local-only pulses (offline draft, optimistic UI) are clearly distinguished from verified states (§4–§5). See §3.1 (WEX-R02) for the authority split between server expression state and client gestures/feedback/local animations.

---

## 3.1 WEX-R02 — server-authoritative expression state vs client gestures, feedback, local animations

**Authority split.** Server-authoritative expression state is the only authoritative record of a user's expression. It is the WeaverExpressionStateV1 aggregate (B3, route R3 GET/PUT /expression): `expression_id`, `kind`, `content`, `revision`, `created_at`/`updated_at` (plus `user_id`, `workspace_id`, `metadata`). The server is the source of truth; optimistic concurrency is enforced with `If-Match: revision` and a `409` revision conflict forces client re-fetch + merge (API_CONTRACTS §R3). No client path mutates this record.

**Client gestures, feedback, local animations — client-side only.** Gestures (tap, click, voice or gesture input), feedback (haptics, toasts, status text), and local animations (pulse frames, transitions) execute in the client process only. They:
- never mutate server-authoritative expression state and never create, amend, or delete WeaverExpressionStateV1 rows;
- map to events (WeaverInteractionEventV1 via R4 /interaction-events, or relay commands for side-effect actions), not to pulse semantics;
- are written only through server-authoritative revision control; stale client expression writes receive `409`.

**Pulse under WEX-R02.** The pulse visualizes computational/interaction state (§3) and is bound to an event source; client pulse animation expresses server state, never invents it. The pulse is not mood, not a biological heartbeat, not neural/biometric/consciousness telemetry, and not evidence of consciousness (Genesis pulse-first principle). Local-only pulses (offline draft, optimistic UI) are tagged pending reconciliation (§5) and are never represented as verified server state.

---

## 4. Expression states — definition, event source, state class

Ten states. Each maps to an authoritative event source where one exists in B1–B4; gaps are documented as gaps, not simulated to look verified. Client gestures, feedback, and local animations map to events (§3.1), not to pulse semantics, and never alter server-authoritative expression state.

| # | State | Meaning | Authoritative event source | State class |
|---|-------|---------|---------------------------|-------------|
| 1 | **Idle** | No active computation or interaction; manifest resolved, no pending relay commands, no active conversation turn | Relay poll returns no pending commands; `sessionHandler` resolved; capability manifest built (`buildCapabilityManifest`) | Verified (server) |
| 2 | **Observing** | Device/sensor intake active (relay observations, device context) | `lib/relay/gateway.ts` `queueCommand`/`assembleDeviceContext` → `relay_observations`; `/api/relay/observe`; Muse signed-envelope ingestion (B5); device-ownership check enforced | Verified (server) |
| 3 | **Interacting** | Conversation turn in progress between user and Weaver | `app/api/conversations/route.ts` + `lib/llm/conversationEngine.ts` `generateConversationReply`; SSE `/realtime`; `useChatStream` client owner (B2) | Verified (server) |
| 4 | **Reasoning** | Agentic/reasoning loop selecting tools and forming a reply | `conversationEngine` agentic branch → `runNimReactLoop` (NVIDIA NIM Nemotron 3 Ultra) / `runReActLoop` (Gemini Vertex fallback); UCOL `agentRouter` two-axis routing; JKlaw dispatch | Verified runtime (model provider) |
| 5 | **Executing** | Action with side effects in flight (tool call, VM lifecycle, device command) | `relay_commands` status `executing→success/failure`; harness `execute_command`; `accountCompute` provision/resume/suspend/destroy (env-gated, Daytona) | Verified runtime (gated: Agent Pro + G6 + human approval) |
| 6 | **Contextually adapting** | World-model update derived from interaction (claims scored, contradictions obsoleted) | `lib/world-model/delta/DeltaEngine.ts` `scoreClaims` → `wm_events` ASSERTED/OBSOLETED; `graphStore` `strengthenEdge`; memory `captureMemory` | Verified (Delta Engine = textual claim audit only — THREAT_MODEL T-11 boundary; not a sensory engine) |
| 7 | **Resting** | Session inactive, no active manifest resolution | `lib/deviceSync.ts` `markSessionInactive` / 30-min device timeout / session TTL | Local (per-process, non-authoritative — B1 G2) |
| 8 | **Offline** | Client disconnected; no server round-trip possible; writes queue locally | `navigator.onLine`; SSE disconnect; local IndexedDB/queue only | Local/simulated (client connectivity only) |
| 9 | **Degraded** | Fail-open / fail-safe path active (budget kill switch Redis-down, context-sieve shadow, missing RPC, DeltaEngine error) | `lib/budget/redisKillSwitch` fail-open; context sieve shadow fail-open; DeltaEngine fail-safe returns `[]`; memory lexical fallback when RPC undeployed | Verified (documented code paths) |
| 10 | **Awaiting authorization** | Side-effect command approved-but-not-executed, waiting on human/organizational approver | `relay_commands` `requires_approval = true` pending; `approvalStore`; `requireOwnership` + workspace RBAC | Verified (server) |

**State class definitions.**
- *Verified:* server-authoritative; observable in B1-backed tables/routes; client expresses but never invents.
- *Local:* exists only in one client/process (deviceSync in-memory Map wiped on cold start — B1 §138–142, G2); not authoritative across devices.
- *Simulated:* client-side optimistic expression (skeleton, local draft, client revision tagging) explicitly tagged as pending reconciliation; never represented as verified.

**Transitions.** Triggered by server events (revision change on `/expression`, relay command status transition, manifest rebuild). Client optimistic updates are allowed, tagged with client revision; on `409` mismatch the client re-fetches and merges (API_CONTRACTS §3 cross-cutting behavior). No state transition requires, implies, or records neural or biometric data.

---

## 5. Simulated vs. local vs. verified — and the no-fabricated-telemetry rule

| Class | What it is | Example in this protocol | Trust boundary |
|-------|-----------|------------------------|----------------|
| Simulated | Client-predicted UI ahead of server confirmation; reconciled on revision mismatch | Optimistic pulse update before `/expression` PUT returns | Client-only; never persisted as fact |
| Local | Single-process client state, dies with process/cold start | `deviceSync` in-memory `Map<deviceId, SyncSession>` (B1 §141) | Non-authoritative (G2) |
| Verified | Server-authoritative, event-sourced or table-backed | `relay_commands` status transitions, `wm_events`, capability manifest `connected_verified` | Server is source of truth |

**No neural telemetry.** The Delta Engine audits textual claims against the World Model graph (verdicts CONFIRMED/SUPPORTED/UNVERIFIED/CONTRADICTED/MISATTRIBUTED/OUTDATED, delta_score 0.0–1.0). It ingests no sensors, predicts no physical state, and has no actuation authority (THREAT_MODEL §3, T-11). This protocol never presents Delta Engine output, pulse state, or expression state as neural, biometric, consciousness, or sensory-grounded telemetry. "Eyes" and "voice" (§9) are capability-dependent UI expressions, not sensor readings. The §3.1 authority split (WEX-R02) adds no telemetry of any kind.

---

## 6. Platform experience posture

| Platform | Posture | Governing components (B2) | Entitlement ceiling (AUTHORITY_MATRIX §3) |
|----------|---------|---------------------------|-------------------------------------------|
| Mobile (iOS, Android) | Discovery-first | GP-02 discover, GP-04 sense, WE-06 nearby devices, WE-08 conversation | Free: pulse interaction + gesture discovery; Premium adds qualified conversational intelligence |
| Muse embedded displays | Ambient observation + limited gesture/touch output | B5 pipeline: signed observation envelopes → World Model (UNVERIFIED) → Delta Engine → Decision Plane → Weaver projection | Free tier; sensor consent per capability (B5 §11); raw audio/video off by default |
| Desktop / Web | Informational + operational | LO-01 world model, LO-02 deltas, LO-03 decision plane, LO-04 memory inspection, LO-05 device management, LO-08 governance | Free/Premium personal workspace; Business adds org-scoped RBAC and audit |
| Agent Pro (any platform) | Advanced execution + professional capabilities | AP-01 authorized tool catalog, AP-02 code tools, AP-03 data tools, AP-07 compute status, AP-09 workflows, AP-13 actions | Agent Pro/Business: authorized agentic tools, private compute, workflows, execution; human-in-the-loop approval mandatory, no agent self-approval (AUTHORITY_MATRIX rule 6) |

Pulse appears on every platform with identical state semantics (§4); only surface density differs (mobile: minimal pulse + discovery; desktop: pulse + world-model/decision context; Agent Pro: pulse + execution telemetry).

---

## 7. Future evolution: pulse → qualified sensory perception → eyes and voice

Evolution is additive and capability-gated:

1. **Pulse (current baseline):** computational/interaction state visualization (§3–§4).
2. **Qualified sensory perception (future, proposed):** device observations enter the World Model as UNVERIFIED nodes via the B5 governed pipeline (Relay ingestion → consent/policy → perception adapter → World Model → Delta Engine claim audit → Decision Plane authorization). Perception is *qualified* by consent flags, device ownership, location isolation, and the seven gates (G1–G7); it never confers authority by itself (B5 §2).
3. **Eyes / voice (future, proposed):** vision and voice are capability-dependent expressions — surface only when the underlying capability manifest reports the corresponding capability as `available` with a complete verification record (`connected_verified` per B1 §53), and only under per-entity revocable consent (AUTHORITY_MATRIX rule 9, THREAT_MODEL T-10). They are **not** commercial unlock animations, not tier-gated visual flourishes, and not neural evidence.

Milestones `vision_development` / `voice_development` correspond to B2 WE-09 / WE-10 (UNMAPPED — no server state exists; `not_started` default). No dates, no unlock mechanics, no fabricated progress are asserted.

---

## 8. Accessibility (applies to every platform expression)

- **Contrast:** information-critical text uses Ink/Limestone pairs (15.57:1, AAA both modes); accents never carry information alone (§1 table).
- **Reduced motion:** pulse animation honors `prefers-reduced-motion` globally; duration token → 0ms under reduced motion; no autoplay motion in Offline/Degraded states.
- **Screen readers:** every expression state exposes a text alternative (state name + one-line meaning); aria-live polite updates on state transition; no state conveyed by color or motion alone.
- **Offline presentation:** Offline state shows last verified state + "offline — queued locally" text; queued writes flush on reconnect with idempotency keys (API_CONTRACTS §3); no fake server responses while offline.

---

## 9. Cross-platform state continuity (proposed, not implemented)

- Client holds a client revision per aggregate; server returns authoritative revision on write; stale revision → 409 → client re-fetch + merge (API_CONTRACTS R3/R4).
- Reconnect resumes from sync cursor / `since_revision` (SSE `/realtime`, device re-registration R9).
- **Gap (B1 G2 / B4 T-01/02/03):** `lib/deviceSync.ts` is an in-memory per-process Map, wiped on cold start, writes nothing to the authoritative relay tables. Cross-device consistency and `/devices` persistence are NOT guaranteed today. This protocol documents the gap; it does not implement deviceSync changes (read-only).
- AuthN/AuthZ on every state transition: Clerk `requireAuth` (G3), workspace RBAC `getWorkspaceAccess` (G4), seven-gate evaluation (G1–G7, AUTHORITY_MATRIX §2) before any Executing expression becomes actionable. No client-supplied entitlement claims are trusted.

---

## 10. Security implications (design-level, no changes made)

- All seven gates (G1–G7) apply to expression-driven actions; any gate fails → denied, non-disclosing message, server-side Decision Event audit (AUTHORITY_MATRIX §2).
- Baseline threats carried forward, unremediated in this read-only package: T-01/T-02 (relay exchange/observe lack device-ownership verification), T-03 (relay trigger hardcodes `requires_approval: false`), T-10 (no neural-training consent gate), T-11 (Delta Engine not a sensory prediction engine — documented here, §5).
- No partner credentials (Stripe, TYPESAFE_API_KEY, JKLAW_API_KEY, Daytona, Supabase service role) are exposed to clients; all credential-backed paths remain server-to-server (API_CONTRACTS §0).
- `supabaseAdmin` bypasses RLS; every authorization decision rests on server-side Clerk identity + service-role queries (B1 §48).
- Revocation by row deletion, no cached state (AUTHORITY_MATRIX §147–151) — preserved as the safe pattern; no new caching introduced by this proposal.

---

## 11. Open findings (remain; design mitigations only, not fixes)

- RF1: deviceSync non-authoritative (B1 G2) — cross-device consistency unavailable until deviceSync writes relay tables.
- RF2: durableEngine `ucol_workflows` DDL is commented instructions, not a migration (B1 G4).
- RF3: evolution/tasks data stores UNMAPPED (B2 WE-09/WE-10, AP-10) — no server state identified.
- RF4: chat-time credit deduction not observed (B1 G5) — expression protocol surfaces credit cost telemetry (UDIF) but introduces no deduction.
- Token naming discrepancy: Copper #CD7A53 carried as `--lattice-action`, no `--lattice-copper` property (read-only, documented §1).
- RF6: WEX-R02 authority split (client gestures/feedback/animations cannot mutate server expression state) is documented by contract (R3/R4 optimistic concurrency, 409 merge) but not runtime-verified in this read-only docs pass.

---

## 12. Explicit non-implementation statement

All states, mappings, token contracts, routes, routes delegation, and behaviors in this document are **proposed and not implemented**. No source file outside `docs/` was created, modified, or deleted; production source and `app/mineral-copper.css` are untouched. No runtime endpoint, token file, or native asset was added. No neural, biometric, or consciousness telemetry is claimed, simulated, or implemented. No commit was made. This document is the sole artifact; it lives in the docs/ tree and production source is untouched.

---

**End of EXPRESSION_PROTOCOL.md.**

## Consolidation — re-attestation @ dcbf122f
Drift risk: none. All expression-state event sources (§4 table) verified PRESENT at dcbf122f; token baseline app/mineral-copper.css unchanged at dcbf122f (five tokens confirmed present). No pulse/state semantics depend on the 8 changed paths. Open findings RF1–RF6 (§11); RF6 is new in this WEX-R02 correction (authority split documented by contract, not runtime-verified).