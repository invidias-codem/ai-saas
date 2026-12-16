# SHARED_CORE_CONTRACTS.md — Weaver Core platform-independent contracts (WEX-PWA-01 Track B)

## 0. Header
- Work package: WEX-PWA-01 Track B — B1 Shared Weaver Core (architecture + type-contract scaffolding; implementation Wave 2 B2/B3)
- Repository: /Users/jjem/Projects/ai-saas
- Branch: wex-pwa-01-implementation (baseline f17d781b)
- Artifact location: docs/architecture/weaver-experience/pwa/SHARED_CORE_CONTRACTS.md
- Package location: packages/weaver-core/ (@lattice-os/weaver-core, v0.1.0)
- Status: DESIGN PROPOSAL — WEAVER_EXPERIENCE_IMPLEMENTATION=NOT_AUTHORIZED. No implementation source written; no production source modified; no merge, no deploy.
- Evidence consumed: DESIGN_TRACEABILITY.md + SIGNATURE_ENGINE_SPEC.md (pwa), WEX_PWA_01_BASELINE.md, API_CONTRACTS.md (WeaverExpressionStateV1, WeaverInteractionEventInputV1/RecordV1), EXPRESSION_PROTOCOL.md, packages/lattice-core package conventions
- Blocker recorded: Weaver_Native_WEX01.zip (§9)

## 1. Design mandate

Weaver Core is the platform-independent half of the Weaver experience for WEX-PWA-01. It owns the contracts that must produce identical results on every host (PWA web, future native, desktop adapters); adapters own everything that touches a platform.

This document specifies the shared core contract surface. packages/weaver-core/src/index.ts carries the machine-readable type surface (declarations only — no logic); Wave 2 (B2/B3) implements the functions. Nothing here is implemented, wired, or deployed.

Eight in-scope responsibilities:

| # | Responsibility | What it owns |
|---|----------------|--------------|
| 1 | Personalization contracts | PersonalizationV1 envelope: intent, theme, pulse, sound, signature, timestamps |
| 2 | Signature generation | deterministic digest over the canonical personalization payload (WeaverSignatureV1) |
| 3 | Deterministic parameter derivation | intent × seed → pulse/sound/theme parameters; same input, same output, every platform |
| 4 | Interaction definitions | WeaverInteractionEventInputV1-aligned client event contract |
| 5 | Expression-state types | WeaverExpressionStateV1-aligned aggregate (kind pulse|perception|reframe|ambient, revision, RFC3339 timestamps) |
| 6 | Procedural sound synthesis | platform-independent sound parameterization (oscillator, frequency, envelope, gain) — no audio output |
| 7 | Validation | validatePersonalization result type + field/range rules |
| 8 | Serialization | canonical JSON serialize/deserialize; public personalization export envelope |

## 2. Platform boundary — core vs adapters

Core (packages/weaver-core, this package): pure TypeScript, no DOM, no native APIs, no credentials. Deterministic functions over plain data.

Adapters (out of scope, Wave 3+): provide clock, entropy/seed, storage, audio output, haptics, identity, credentials. Core declares the data it needs; adapters supply it at the boundary.

Prohibited in core (binding, verified against package.json `weaverCore.platformExclusions`):

- React DOM / React Native / Expo or any UI framework
- browser storage (localStorage, IndexedDB, cookies)
- browser audio (Web Audio API, <audio>)
- native haptic APIs
- server credentials (Supabase service role, Stripe keys, Clerk admin, JKLAW, Daytona)
- network access

## 3. Expression-state types

Aligned with WeaverExpressionStateV1 (API_CONTRACTS.md §R3) and EXPRESSION_PROTOCOL.md §4.

| Field | Type | Notes |
|---|---|---|
| expression_id | string | stable aggregate id |
| user_id | string | Clerk userId |
| workspace_id | string \| null | organizational scope |
| kind | 'pulse' \| 'perception' \| 'reframe' \| 'ambient' | expression class |
| content | string | user expression text |
| metadata | Record<string, unknown> | device, locale, signal health ref |
| revision | string | server-authoritative monotonic token |
| created_at | string | RFC3339 UTC |
| updated_at | string | RFC3339 UTC |

Kind definitions:
- pulse — primary Weaver expression (Genesis pulse mark)
- perception — qualified device/ambient signal reading (UNVERIFIED until DeltaEngine promotion)
- reframe — user-initiated expression restatement
- ambient — background/derivative expression without user gesture

## 4. Interaction definitions

Aligned with WeaverInteractionEventInputV1 (API_CONTRACTS.md §R4). Client-supplied fields only; server rejects/ignores anything not listed.

| Field | Type | Notes |
|---|---|---|
| aggregate_id | string | conversation or expression id |
| aggregate_type | 'conversation' \| 'expression' \| 'journal' \| 'action' | |
| event_type | 'message_sent' \| 'message_received' \| 'action_queued' \| 'action_completed' \| 'delta_applied' | |
| payload | Record<string, unknown> | event-specific |
| idempotency_key | string \| null | client-supplied duplicate prevention |
| occurred_at | string | RFC3339 UTC — client clock, UNTRUSTED; server overrides at write |

Client may NOT supply: event_id, revision, user_id, workspace_id, trust classifications, verification results, approval decisions.

## 5. Signature generation & deterministic parameter derivation

### 5.1 Signature
WeaverSignatureV1 covers algorithm, input params, hex digest over the canonical personalization payload, derived parameters, and the test-vector version it was produced against.

Determinism rule (binding): the same signature + the same versioned parameters must produce the same derived expression (pulse, sound, theme) on every platform, including a future native application. Versioned test vectors (packages/weaver-core/test-vectors/v1/) are the compliance artifact.

### 5.2 Deterministic parameter derivation

deriveParameters(intent, seed) → pulse/sound/theme:

| Intent | Pulse rate | Pulse intensity | Sound oscillator | Sound frequency | Theme accent |
|---|---|---|---|---|---|
| calm | low | low | sine | low-mid | cool desaturated |
| focus | mid | mid | sine | mid | neutral |
| alert | high | high | square/triangle | high | saturated |
| playful | mid | variable | sine/sawtooth | variable | vivid |
| neutral | mid | low-mid | sine | mid | surface default |

Exact numeric mappings are Wave 2 implementation detail; this contract fixes the shape, ranges (0..1 for rate/intensity/gain; #RRGGBB for colors; frequency_hz > 0), and the determinism rule.

## 6. Procedural sound synthesis

Sound synthesis in core is parameterization only: oscillator type, frequency_hz, duration_ms, attack_ms, decay_ms, gain (0..1). Core never touches an audio API. Adapters render these parameters; output format/device are adapter concerns.

## 7. Validation

validatePersonalization(value) → ValidationResultV1 { ok: boolean, errors: string[] }.

Rules (Wave 2 implements):
- schema_version === 1
- personalization_id, user_id non-empty strings
- intent ∈ {calm, focus, alert, playful, neutral}
- theme/pulse colors valid #RRGGBB
- pulse rate/intensity, sound gain ∈ [0, 1]
- sound frequency_hz > 0, durations ≥ 0
- signature present with algorithm 'weaver-sig/v1' and non-empty digest
- timestamps valid RFC3339 UTC

## 8. Serialization

serializePersonalization / deserializePersonalization round-trip PersonalizationV1 ↔ SerializedPersonalizationV1 { format: 'weaver-personalization/json', version: 1, payload: canonical JSON, signature }.

Canonical form: stable key ordering, UTF-8, fixed serialization — required so signatures verify across platforms and versions.

## 9. Public personalization export & versioned test vectors

exportPersonalization(personalization) → PersonalizationExportV1 (the serialized envelope). This is the public export surface: a self-describing, signature-bound personalization blob a client can store/transfer; adapters persist it. No credentials or server state may be embedded.

Versioned test vectors live at packages/weaver-core/test-vectors/v1/ (MANIFEST.json present, vectors empty pending Wave 2). A future native application reproduces compatible expressions from the same signature by matching vector_version + core_version.

Blocker: Weaver_Native_WEX01.zip (project 480399935481724928) is NOT locally accessible. Searches of /Users/jjem/Projects, Downloads, Documents, Desktop, and /Users/jjem found no match; no download URL or locator was provided; none exists in the repo. Design proceeds from the approved pulse-first designs (DESIGN_TRACEABILITY.md §2) without inferring implementation details from the zip. If the package is later located, ingest its vectors into test-vectors/v1/ and bump vector_version only on breaking changes.

## 10. Adapter boundary (contract for adapters)

| Adapter supplies | Core consumes |
|---|---|
| clock (RFC3339 UTC) | created_at / updated_at / occurred_at |
| entropy seed | deriveParameters input |
| storage | SerializedPersonalizationV1 persistence |
| audio renderer | DerivedSoundParams |
| haptics (platform API) | interaction event triggers only — no haptic types in core |
| identity / credentials | user_id, workspace_id from authenticated session — never stored in core |

## 11. Exit condition

- packages/weaver-core/ scaffolded per repository convention (package.json, tsconfig.json, src/index.ts type surface, test-vectors/v1/MANIFEST.json); builds clean under the package tsconfig; no new runtime dependencies.
- SHARED_CORE_CONTRACTS.md + PERSONALIZATION_FORMAT.md written to docs/architecture/weaver-experience/pwa/.
- Core is pure TypeScript with zero platform dependencies; independently testable once Wave 2 implements the declared functions.
- No existing production source modified; nothing merged; nothing deployed.

## 12. Explicit non-implementation statement

All contracts, types, tables, and rules in this document are proposed and not implemented. No source file outside docs/ and the new packages/weaver-core/ scaffolding was created, modified, or deleted; no production source, runtime endpoint, or native asset was added; no commit or merge was made. Test vectors are intentionally empty until Wave 2 and until the Weaver_Native_WEX01.zip blocker is resolved.

-- End of SHARED_CORE_CONTRACTS.md --
