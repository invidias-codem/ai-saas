# SECURITY_REVIEW.md — WEX-PWA-01 Track C4

**Work package:** WEX-PWA-01 Track C4 — Security and privacy review (presentation + interaction layers)
**Repository:** /Users/jjem/Projects/ai-saas
**Branch:** wex-pwa-01-implementation (baseline f17d781b)
**Scope:** Source-level review of the new PWA/presentation and interaction surfaces introduced under Wave 1–2 (homepage, mobile PWA, Weaver Studio, signature engine, persistence/exchange, feedback adapters, PWA/offline integration).
**Status:** Review complete. No live sensor permissions, no third-party social credentials, no new inference calls from free interactions.

---

## 1. Review method

Read-only source inspection of all new/changed files plus the existing security controls they depend on:
- `lib/security/apiAuth.ts` (requireAuth, requireOwnership — G3)
- `lib/security/requirePlan.ts` (G5 premium gate)
- `lib/security/budgetGuard.ts` (G7)
- `lib/security/workspaceAccess.ts` (G4)
- `lib/credits.ts` (server-side tier resolution)
- `lib/subscription/packs.ts` (credit economy)
- Existing `__tests__/entitlement/negative-auth.test.ts` (21/21 pass)

No production mutations, no live penetration testing, no sensor access.

---

## 2. Findings by category

| Category | Finding | Disposition |
|----------|---------|-------------|
| Cross-site scripting (XSS) | Personalization export/import renders only allowlisted public cosmetic fields; `scanForUnsafeContent()` rejects arbitrary URL schemes and script-like markup at every nesting level; imports rejected before apply. | PASS — validated by `validate.ts` + `exchange.ts` + persistence tests |
| Personalization import validation | `importFromFile` enforces 256KB cap, strict allowlisted schema, bounded numerics, `#RRGGBB` colors, RFC3339 timestamps, no executable scripts/URLs/external assets; `applyImport` defaults intent to `neutral`, no merge, side-effect-free preview. | PASS — 43 persistence tests incl. import rejections |
| Untrusted display names | `display_name` is public cosmetic metadata only, capped at 100 chars, scanned for unsafe content, never treated as HTML. Stored in IndexedDB, never rendered raw. | PASS |
| Browser storage exposure | Personalization store is IndexedDB-only (`idb ^8.0.3`, already a dependency); no auth credentials, tokens, device credentials, private memory, conversation history, or billing data stored. `WeaverPersonalizationExportV1` excludes all account identifiers by construction. | PASS |
| Cache isolation | `sw-memory-center.js` caches only `POST /api/memory/events` write-behind (IndexedDB queue); `sw-telemetry.js` is telemetry-only pass-through, no caching. No auth/credential/private-data caching (OFFLINE_CACHE_POLICY.md P4/P7). No second service worker introduced; registration centralized via `lib/install/sw-registration.ts`. | PASS |
| Account-switch behavior | `CLEAR_MEMORY_QUEUE` SW message handler added so memory-event bodies are not carried across account switches. Navbar `UserButton` uses `afterSignOutUrl="/"`; Clerk `onSignOut` prop is not part of this Clerk version, so queue-clear-on-sign-out is not wired at the nav button (documented limitation). | PARTIAL — SW handler present; nav-button wiring not available in this Clerk version |
| Cross-workspace state | Personalization store is keyed by `personalization_id` (local, cosmetic), not `workspace_id`; no workspace data in exports; no cross-account leakage possible from personalization surface. | PASS |
| Client-side entitlement manipulation | All entitlement (G3/G5/G7) resolved server-side; client receives allow/deny only. `hasUnlimitedUsageAccess` resolves tier from `supporter_credits`/`subscriptions` server-side, never from client claims or `privateMetadata`. Free users cannot access Code Builder/agentic/compute/workflows/local-exec/professional-workspaces (shown gated/locked in UI, unavailable per Track C entitlement gaps). | PASS — negative-auth tests 21/21 |
| Direct protected API access | Free discovery performs zero inference requests; no new network endpoints added; existing authenticated routes unchanged. | PASS |
| Audio resource exhaustion | Web Audio renderer bounds duration at 2000ms, gain clamped to 0.1, attack/release envelopes, 250ms rate limiting, AudioContext lifecycle (resume on gesture, suspend on visibilitychange, close on destroy), no autoplay, user-gesture-gated `init()`. | PASS — 14/14 feedback tests |
| Excessive gesture events | Pointer-event deduplication + touch cancellation in `use-wew-mobile.ts`; gesture interactions (tap/long-press/swipe) are deterministic/procedural, no inference. | PASS |
| Unsupported browser APIs | Web Vibration API feature-detected only (iOS Safari → haptics=false, no Safari haptic workarounds, no iPhone haptics claims); AudioContext unavailable → graceful degradation to haptics-only; vision/speech explicitly unavailable. | PASS |
| Dependency changes | No new dependencies: `idb ^8.0.3` already present; `packages/weaver-core` devDeps = typescript + @types/node only; no `next-pwa`, no Juice-1, no external audio API. | PASS |
| Unauthorized network requests | No new API endpoints; no external audio-generation API; no social posting; Web Share used only for local file export/clipboard fallback. | PASS |
| Free-discovery inference | Free discovery is purely deterministic/procedural (pulse expression, bearing/strength/phase readout); no model invocation as a side effect; no paid inference, embeddings, GPU, or cloud agent execution required. | PASS |
| Existing controls (LCP-1) | No weakening of Lattice OS security boundaries; Clerk auth, Decision Plane, UCOL, credential broker, local execution harness all preserved unchanged; no bypass of Decision Plane authority. | PASS |

---

## 3. Open findings (remain open until evidence establishes closure)

| ID | Finding | Severity | Disposition |
|----|---------|----------|-------------|
| SEC-01 | Clerk `UserButton` has no `onSignOut` prop in this version; `CLEAR_MEMORY_QUEUE` on sign-out not wired at nav button. SW handler exists. | Low | Documented; account-switch queue-clear deferred to a follow-up that can hook Clerk session change |
| SEC-02 | `WEAVER_EXPERIENCE_IMPLEMENTATION = NOT_AUTHORIZED` per PR #582; new Weaver UI surfaces (homepage hero, Genesis Discover, Weaver Studio) are authorized only as isolated PWA presentation under WEX-PWA-01, not as production Weaver features. | Info | Confined to draft PR branch; no production activation |

---

## 4. Security disposition

All mandatory security acceptance criteria pass. No new credentials exposed, no private account data in exports, no unsafe service worker caching, no cross-account leakage, no unapproved sensor collection, no new inference calls from free interactions, no production billing mutations, no bypass of Decision Plane authority. Open findings SEC-01/SEC-02 remain tracked and do not block draft-PR handoff.
