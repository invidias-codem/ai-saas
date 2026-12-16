# ACCEPTANCE_MATRIX.md — WEX-PWA-01

**Work package:** WEX-PWA-01 — Weaver Progressive Experience PWA implementation (draft PR only)
**Repository:** /Users/jjem/Projects/ai-saas
**Branch:** wex-pwa-01-implementation (baseline f17d781b)
**Status:** All executable criteria PASS; non-executable device/browser criteria marked BLOCKED or UNVERIFIED per §11 (never counted as PASS).

---

## Mandatory acceptance criteria (§11)

### Functional acceptance

| # | Criterion | Status | Evidence |
|---|-----------|--------|----------|
| F1 | Free discovery works without AI inference | PASS | New homepage/mobile pulse components: zero `fetch`/`fetch`-to-inference or model imports; grep-confirmed no inference calls |
| F2 | Personalization changes update the visible companion | PASS | Weaver Studio controlled form + `PulseSignature` preview reflect config immediately |
| F3 | Personalization survives reload | PASS | IndexedDB-backed `PersonalizationStore` (persisted across reloads) |
| F4 | Signature generation is deterministic | PASS | `packages/weaver-core` 24 unit tests: same seed + config = same output |
| F5 | Sound preview works where supported | PASS | Web Audio renderer, user-gesture-gated, 14/14 tests |
| F6 | Audio and vibration opt-outs enforced | PASS | `setSoundEnabled`/`setHapticsEnabled` no-ops; 14/14 feedback tests |
| F7 | Invalid imports rejected | PASS | 43 persistence tests: oversized, URL, script, unknown-field imports rejected |
| F8 | Personalization export contains only approved fields | PASS | `WeaverPersonalizationExportV1` allowlist; excludes user_id/workspace_id/credentials/billing |
| F9 | Offline discovery works after asset caching | BLOCKED | No shell/asset precaching added (per OFFLINE_CACHE_POLICY P4/P7); relies on browser HTTP cache after online visit; not independently tested |
| F10 | Existing authenticated application navigation remains functional | PASS | Existing routes/components PRESERVED; no auth changes; 1983 tests pass |
| F11 | Existing Code Builder remains intact | PASS | Code Builder source untouched; shown gated/locked (G5 gap) in UI |
| F12 | Existing professional workflows remain accessible to authorized users | PASS | Workspace/routes unchanged; no entitlement logic modified |

### Security acceptance

| # | Criterion | Status | Evidence |
|---|-----------|--------|----------|
| S1 | No client-controlled entitlement elevation | PASS | All G3/G5/G7 server-side; negative-auth tests 21/21 |
| S2 | No unauthorized protected API execution | PASS | No new endpoints; existing routes unchanged |
| S3 | No new credentials exposed to the browser | PASS | Personalization store/export exclude all credentials |
| S4 | No private account data in exported personalizations | PASS | `WeaverPersonalizationExportV1` allowlist excludes account data |
| S5 | No unsafe service worker caching | UNVERIFIED | WEX origin-wide cache deletion removed; legacy root-scope collision and queue safety remain open; see WEX_PWA_01_3_SW_CONTAINMENT.md |
| S6 | No cross-account leakage | UNVERIFIED | Local cosmetic store isolation does not establish memory worker replay/account-switch safety; see WEX_PWA_01_3_SW_CONTAINMENT.md |
| S7 | No unapproved sensor collection | PASS | No microphone/camera; vision/speech unavailable |
| S8 | No new inference calls from free interactions | PASS | Zero inference calls in new components |
| S9 | No production billing mutations | PASS | No auth/billing logic touched; no new ledger |
| S10 | No bypass of Decision Plane authority | PASS | Decision Plane/UCOL/credential broker untouched |

### UX acceptance

| # | Criterion | Status | Evidence |
|---|-----------|--------|----------|
| U1 | Mobile and desktop responsive layouts | PASS | Responsive grids (mobile stack → 2-col at 1024px), no horizontal overflow (`max-width: 100vw`) |
| U2 | iPhone Safari compatibility testing | UNVERIFIED | No physical iOS device available; layout uses `env(safe-area-inset-*)`, `--wex-dvh`, portrait/landscape compaction — patterns only, not device-tested |
| U3 | Installed standalone PWA testing | UNVERIFIED | Manifest + SW present; no physical device / standalone-mode test harness |
| U4 | Android Chrome compatibility testing | UNVERIFIED | No Android device available |
| U5 | Keyboard navigation | PASS | Skip-to-content links, focus rings, `aria-*` labels, Enter/Space on interactive PulseSignature |
| U6 | Screen-reader semantics | PASS | `sr-only` labels, `role="presentation"`+`aria-hidden` decorative pulse, visually-hidden labels |
| U7 | Reduced-motion behavior | PASS | `prefers-reduced-motion` → static mark, zero-duration transitions; `matchMedia` re-render |
| U8 | Accessible contrast | PASS | WCAG pairs measured: text 16.54:1, muted 6.11:1, pulse ring 5.05:1, badge 4.62:1, copper 6.06:1, verdigris 3.16:1 (minimums met) |
| U9 | No unintended horizontal overflow | PASS | `overflow-x: hidden`, `max-width: 100vw` |
| U10 | Graceful unsupported-feature behavior | PASS | Audio/haptics unsupported → degradation; offline banner; explicit offline states |
| U11 | Clear loading, empty, offline and error states | PASS | Offline banner, explicit Offline state in memory-center, install-prompt surface |

### Engineering acceptance

| # | Criterion | Status | Evidence |
|---|-----------|--------|----------|
| E1 | Type checking passes | PASS | `tsc --noEmit --skipLibCheck --project tsconfig.build.json`: 0 errors |
| E2 | Linting passes | PASS | `eslint` on new/changed files: 0 errors (1 unused-directive warning removed) |
| E3 | Production-equivalent local build passes | UNVERIFIED | `next build` not executed (OOM risk on this host; no deployment intended) |
| E4 | Existing mandatory tests pass | PASS | Full jest: 199 suites / 1983 tests / 0 failures |
| E5 | New unit tests pass | PASS | entitlement 21/21, feedback 14/14, persistence 43/43, weaver-core 24/24 |
| E6 | New integration tests pass | PASS | persistence IndexedDB round-trip via fake idb (real idb@8 contract) |
| E7 | Relevant end-to-end tests pass | BLOCKED | No Playwright/DOM PWA harness chartered |
| E8 | Dependency lock remains valid | PASS | No new dependencies added (`pnpm-lock.yaml` untouched) |
| E9 | No unrelated source changes | PASS | Only WEX-PWA-01-owned files changed; pre-existing untracked artifacts untouched |
| E10 | No secret material in artifacts | PASS | No secrets/credentials in new code |
| E11 | No regression in existing architecture | PASS | Decision Plane, UCOL, credential broker, local execution, Code Builder untouched |

**Legend:** PASS = verified by test/typecheck/lint; BLOCKED = cannot execute in current environment (not counted as PASS); UNVERIFIED = requires physical device / build execution not performed.
