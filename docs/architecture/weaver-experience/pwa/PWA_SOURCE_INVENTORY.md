# PWA_SOURCE_INVENTORY.md — WEX-PWA-01 Track A (Frontend & PWA Integration)

**Work package:** WEX-PWA-01 Track A — Lattice OS PWA modernization, frontend + PWA integration plan.
**Repository:** /Users/jjem/Projects/ai-saas
**Branch inspected:** `wex-pwa-01-implementation` (baseline commit `f17d781b` — `docs(weaver-experience): WVR-PAR-01.7A surgical qualification closure`)
**HEAD verified:** `f17d781b` matches the task baseline. Working tree has untracked artifacts only (`BACKEND_SOURCE_INVENTORY.md` at repo root, `go1.27.4...tar.gz`, `packages/ucol-node/dist/`) — none created by this task, none modified.
**File ownership:** `docs/architecture/weaver-experience/pwa/` (this doc + sibling `ENTITLEMENT_INTEGRATION.md`) and `app/[locale]/(home)/` (this doc only inspects; no source writes).
**Method:** read-only inspection only. No source components modified, no merges, no deploys, no production mutations. Sibling Track C entitlement doc (`ENTITLEMENT_INTEGRATION.md`) is read for context, not altered.

---

## 1. Purpose

Produce a source-grounded frontend and PWA integration plan for Track A: an exact affected-file inventory of the existing frontend surface relevant to PWA modernization, each component classified `PRESERVE | REFACTOR | REPLACE_PRESENTATION_ONLY | NEW | BLOCKED`, plus the dependencies on unresolved PR #582 architecture findings. Exit condition: a source-grounded frontend and PWA integration plan (this document).

---

## 2. Root route & homepage component tree

Canonical root route: `app/[locale]/(home)/page.tsx` (locale-scoped, `generateStaticParams` from `i18n.ts` locales `['en']`).

- `app/[locale]/(home)/page.tsx` (6 lines) — imports `MineralLaunch` from `@/components/marketing/product-hunt/MineralLaunch`, imports `./home.css`, renders `<MineralLaunch />`. Covered by `__tests__/contracts/mineral-root-homepage.contract.test.tsx` (asserts `MineralLaunch` present, one canonical indexed homepage, root outside shared landing layout).
- `app/[locale]/(home)/layout.tsx` (26 lines) — wraps children in `InstallProvider` with `desktopPanels` (windows/macos/linux `DesktopDownloads`) and `terminalPanels` (`TerminalInstall`). No `LandingNavbar`/`LandingFooter` (root moved outside shared marketing layout per contract test).
- `app/[locale]/(home)/home.css` (2 lines) — `@import "../(launch)/launch/launch.css"` (reuses launch candidate styles).
- `components/marketing/product-hunt/MineralLaunch.tsx` (173 lines) — `'use client'`; theme via `useTheme()` (`next-themes` wrapper at `hooks/use-theme.tsx`); skip-to-content link; header nav (logo link to `/`, workflow/why/availability links, theme toggle, "Open Code Builder" CTA to `/en/code/builder`); hero, workflow (`ExamplePreview`), features, availability sections; footer (Privacy/Support/Documentation/Downloads/Blog). Uses `lm-*` classes (presentation only; no design-system token dependency beyond `useTheme`).
- Expert variants: `app/[locale]/(home)/expert/v/[variant]/page.tsx` — `MineralCopperExpertLandingLayout`, `VALID_VARIANTS` + `generateStaticParams` + `notFound()` (referenced by contract test, direct expert variants preserved).

Root layout: `app/layout.tsx` (ClerkProvider, ThemeProvider, ModalProvider, DesktopAuthProvider, Analytics, metadata `manifest: '/lattice.webmanifest'`).
Locale layout: `app/[locale]/layout.tsx` (next-intl, `notFound` for unsupported locales, `appleWebApp: {capable: true}`, manifest `/lattice.webmanifest`, canonical `/${locale}`).

---

## 3. Authenticated vs unauthenticated entry points

No Next.js middleware exists at the app root (confirmed: `find middleware*` returns only `__tests__/contracts/*` and `node_modules`). Authentication is enforced per-route/session via Clerk, not edge middleware — consistent with `docs/architecture/weaver-experience/BACKEND_SOURCE_INVENTORY.md` §3.

**Unauthenticated (public) entry points:**
- `app/[locale]/(home)/page.tsx` — MineralLaunch homepage (public, no auth).
- `app/[locale]/(landing)/...` — marketing landing (public; `LandingNavbar`/`LandingFooter` in `app/[locale]/(landing)/layout.tsx`).
- `app/[locale]/(public)/...` — public beta/creators.
- `app/[locale]/(auth)/(routes)/sign-in/[[...sign-in]]/page.tsx` — `WebviewAwareAuth` (Clerk `<SignIn>`), appearance with `/lattice-logo.png`.
- `app/[locale]/(auth)/(routes)/sign-up/[[...sign-up]]/page.tsx` — `WebviewAwareAuth` (Clerk `<SignUp>`).
- `app/[locale]/(auth)/webview-auth.tsx` — `'use client'`; webview detection (UA indicators + `standalone`/display-mode), in-webview sign-in guard with dismissible "open in browser" warning. Relevant to PWA standalone display-mode.
- `app/[locale]/(auth)/layout.tsx` — `lattice-auth.css`, centered `max-w-sm` auth shell.

**Authenticated entry points:**
- `app/[locale]/(dashboard)/layout.tsx` — `force-dynamic`, server-prefetches conversations via `lib/conversations/list`, shell: `components/sidebar.tsx` (desktop, fixed `md:w-72`) + `components/navbar.tsx` (top bar). Child routes under `app/[locale]/(dashboard)/(routes)/`: admin, code, conversation, creator, dashboard, expert, image, memory-center, music, onboarding, previews, settings, telemetry, under-construction, video, workspaces.
- Auth enforcement: `lib/security/apiAuth.ts` `requireAuth()` → Clerk `auth()`, throws `AuthenticationError` (401) / `AuthorizationError` (403); test bypass `MOCK_USER_ID` only when `NODE_ENV === 'test'` (THREAT_MODEL T-04, test-gated).
- Per-route Clerk usage across `lib/security`, `lib/entitlements`, `lib/conversations/*`, `app/api/v1/mcp/*`, `app/api/settings/*`, `app/api/memory/*`, `app/api/music/*`, `app/api/video/*`, `app/api/referral/capture/route.ts`, dashboard page components.

---

## 4. Desktop / mobile navigation

**Desktop:** `components/sidebar.tsx` (server wrapper, prefetches conversation list once per RSC request) → `components/SidebarClient.tsx` (`'use client'`, `useUser` from Clerk, `useSubscriptionStore` for credits, fetches `/api/user/credits`, `ConversationSeed` interface, label map → route constants `@/app/constants`). Top bar: `components/navbar.tsx` (`MobileSidebar` toggle on mobile; `MemoryIndicator` hidden `lg:flex`; `CreditDisplay` + `RuntimeIndicator` always; `LanguageSwitcher` hidden `md:flex`; `ModeToggle`; Clerk `UserButton`).

**Mobile:** `components/mobile-sidebar.tsx` (`'use client'`, `Sheet` from `@/components/ui/sheet`, `Menu` trigger `md:hidden`, `SheetTitle`/`SheetDescription` `sr-only`, re-renders `SidebarClient`, closes on route change).

**PWA standalone consideration:** `webview-auth.tsx` already detects standalone display-mode (`window.navigator.standalone`, `matchMedia("(display-mode: browser)")`) — relevant when the PWA runs installed.

---

## 5. PWA installation behavior

No `next-pwa`/workbox dependency in `package.json`. Service workers are registered manually, ad hoc per page — there is **no app-wide SW registration** and **no install prompt on the homepage** (a Track A gap).

### 5.1 Web app manifest — `public/lattice.webmanifest` (16 lines)
```json
{ "id": "/", "name": "Lattice OS", "short_name": "Lattice",
  "description": "Your AI workspace for conversations, projects and shared context.",
  "start_url": "/dashboard", "scope": "/", "display": "standalone",
  "background_color": "#0D1511", "theme_color": "#0D1511",
  "prefer_related_applications": false,
  "icons": [ {"src":"/lattice-icon-192.png","sizes":"192x192","type":"image/png","purpose":"any"},
             {"src":"/lattice-logo.png","sizes":"512x512","type":"image/png","purpose":"any"} ]}
```
Referenced by `app/layout.tsx` metadata (`manifest: '/lattice.webmanifest'`) and `app/[locale]/layout.tsx` (`manifest: '/lattice.webmanifest'`, `appleWebApp: {capable: true, title: 'Lattice OS', statusBarStyle: 'default'}`). Viewport themeColor `#F2EFE5` (light) / `#0D1511` (dark) in both root and locale layouts.

### 5.2 Service worker — `public/sw-memory-center.js` (109 lines)
"Memory Center Service Worker — offline-first + Background Sync." `install`/`activate` with `skipWaiting()`/`clients.claim()`. IndexedDB `lattice-os-memory-events` / store `memory-events` (keyPath `id`, autoIncrement). Intercepts only `POST /api/memory/events`: network-first; on failure persists body to IndexedDB and returns HTTP 202 `{queued: true}`. `flushQueue()` reads all, clears store, POSTs each; failures re-persisted. Triggered by `message FLUSH_MEMORY_EVENTS` and `sync` tag `memory-events-sync`. Registered in `app/[locale]/(dashboard)/(routes)/memory-center/page.tsx` via `navigator.serviceWorker.register('/sw-memory-center.js', { scope: '/' })` with online/offline status tracking.

### 5.3 Service worker — `public/sw-telemetry.js` (118 lines)
"Sovereign AI Telemetry — client-side Service Worker (Phase 2.2)." Intercepts `POST /api/chat` and `/api/code` only. Parses requested `mode` from request body clone (stream never consumed), reads `x-telemetry-model` / `x-telemetry-provider` response headers, builds UDIF 2.0 `ai_interaction_audit` record, writes to IndexedDB `lattice-telemetry` / `udif_ledger` (keyed by trace_id:span_id). Non-blocking (errors swallowed; on SW error returns 502). Registered via `components/telemetry/TelemetryServiceWorker.tsx` (`'use client'`, `useEffect`, graceful degradation), mounted in `app/[locale]/(dashboard)/(routes)/telemetry/content.tsx`. Related: `lib/telemetry/clientEmitter.ts` documents `emitToClientLedger()` called by the SW.

### 5.4 Companion manifests
- `public/memory-center-manifest.json` (109 bytes) — icon `/lattice-logo.png` 512x512 `any maskable`.
- `public/site-manifest.json` (109 bytes) — identical icon entry.
- Icons: `/lattice-icon-192.png`, `/lattice-logo.png` (512x512), `/apple-touch-icon.png` (180x180 via locale layout icons.apple), `/favicon.png` (64x64), `/favicon.svg`.

### 5.5 Cache strategies (existing)
- `sw-memory-center.js`: network-first with IndexedDB write-behind queue for `/api/memory/events` POST only. No general asset caching, no stale-while-revalidate, no precaching.
- `sw-telemetry.js`: pass-through fetch, no caching (telemetry-only interception).
- Application data: SWR (`use-credits.tsx`, `refreshInterval: 30000`); `getConversationsForUser` server prefetch + client re-validation on invalidation event.
- IndexedDB used by both SWs (`idb` is a dependency, `^8.0.3`).

**Gap (Track A):** no app-wide SW, no precaching of shell/assets, no offline fallback page, no `beforeinstallprompt`-driven install prompt on the public homepage (install flow only surfaces via `InstallProvider` on `(home)` and `InstallEntry`).

---

## 6. Existing design tokens — `app/mineral-copper.css` (53 lines)

Shared palette for public pages and workspace (`@layer base`, `:root` / `:root.dark`, `color-scheme`):
- Mineral Ink `#101916` (`--lattice-mineral-ink`, `--lattice-text`)
- Limestone `#F2EFE5` (`--lattice-limestone`, `--lattice-canvas`, `--lattice-on-verdigris`)
- Mist Sage `#A5B7A6` (`--lattice-mist-sage`, dark `--lattice-text-muted`)
- Copper `#CD7A53` (`--lattice-action`, hover `#EBAD8A`)
- Verdigris `#286D50` (`--lattice-verdigris`, dark `#83B998`)
- Plus canvas/chrome/panel, text-muted, border, control-border, focus, selection, copper-text, warning, danger surfaces.
Clerk `appearance` in `app/layout.tsx` maps to these tokens (`colorPrimary: var(--lattice-verdigris)`, etc.).

MineralLaunch uses hardcoded `lm-*` classes (not the `--lattice-*` tokens) — presentation-only; theme via `useTheme()` (dark attribute on `<html>` via `ThemeProvider attribute="class"`).

---

## 7. Feature flags

No dedicated feature-flag service. Env-gated flags (read-only, `lib/ucol/runtime/portability.ts` exposes a `getFeatureFlag(feature)` interface):
- `ENABLE_JEPA_WASM` (`lib/jepa/treeSitterLoader.ts`, stub mode when off)
- `ENABLE_PREVIEW_SANDBOX` (`lib/code-builder/sandboxAdapter.ts`)
- `ENABLE_ACCOUNT_COMPUTE` (`app/api/account/compute/route.ts`, default off)
- `ENABLE_LLM_BUDGET_ENFORCEMENT` (Redis kill switch, fail-open when Redis down)
- `CONTEXT_SIEVE_SHADOW` (fail-open, keep-all)
- `TRIGGER_SECRET_KEY` (Trigger.dev durable offload), `JKLAW_API_KEY` (JKlaw dispatch)
- `DEV_BYPASS_TOKEN` on `app/api/code-builder/stream/route.ts` (disabled in production)

---

## 8. Accessibility utilities

No dedicated a11y utility module. Patterns in use (PRESERVE as-is):
- `sr-only` / `focus:not-sr-only` skip link: `app/[locale]/(landing)/layout.tsx` (`<a href="#main-content">`), `components/mobile-sidebar.tsx` (SheetTitle/Description), `components/runtime-indicator.tsx`, `app/[locale]/(dashboard)/(routes)/conversation/[id]/client.tsx` (SheetDescription).
- `MineralLaunch.tsx`: `#main` skip link, `aria-hidden` decorative logo, `aria-label`/`aria-pressed` theme toggle, `aria-live="polite" aria-atomic="true"` preview body, `role="group"` tabs.
- `components/install/install-provider.tsx`: dialog with `aria-label`, `aria-pressed` segment controls, `role="status"`, `data-install-primary`, focus-return on close.
- Color-scheme dark mode via `next-themes` (`hooks/use-theme.tsx`), Clerk appearance tied to `--lattice-*` tokens.
- `prefers-color-scheme` viewport theme colors.

Gap: no centralized a11y helper; skip link exists on landing but not on the Mineral homepage (`#main` anchor present but no skip link in MineralLaunch — actually it does have `<a href="#main" className="lm-skip">Skip to content</a>`).

---

## 9. Subscription interfaces

- `lib/subscription/packs.ts` — single source of truth: `CREDITS_PER_DOLLAR = 50`, `WELCOME_CREDITS = 200`, `CreditPack` interface, `PACKS` (starter 5 USD / 250 credits, pro, …).
- `lib/store/subscription-store.ts` — zustand: `computeCredits` (init `WELCOME_CREDITS`), `showKofiModal`, `setCredits`, `setShowKofiModal`, `triggerPaywall`.
- `hooks/use-credits.tsx` — SWR `user-credits` via `app/actions/credits` `getCreditsAction`, 30s refresh.
- `components/credit-display.tsx` — credit pill + top-up button (Ko-fi `NEXT_PUBLIC_PAYPAL_DONATION_URL`).
- Routes: `app/api/plan/check/`, `app/api/stripe/checkout/route.ts` (`mode: 'subscription'`, cancel_url `/pricing`), `app/api/checkout/kofi/*`.
- Enforcement gates (PR #582 / Track C): `lib/security/requirePlan.ts`, `lib/credits.ts` `hasUnlimitedUsageAccess()`, `lib/security/budgetGuard.ts`, atomic `spend_credits` RPC single ledger.
- SidebarClient seeds credits from `/api/user/credits` (Clerk-gated).

---

## 10. Protected application routes

- `(dashboard)` layout + all `(dashboard)/(routes)/*` children require authenticated Clerk session (enforced per route via `requireAuth`/Clerk); `force-dynamic`.
- No central middleware → no single allowlist to audit; protection is distributed (BACKEND_SOURCE_INVENTORY.md §3).
- Gated capabilities (Authority Matrix AUTHORITY_MATRIX.md §3): Free = gesture/pulse/basic identity; Premium+ = qualified conversational intelligence; Agent Pro+ = authorized agentic tools, private compute, workflows, execution; Business = org-scoped collaboration/policies/RBAC/audit. G5 is the only tier-differing gate.
- `app/api/auth/user/route.ts` — GET returns Clerk user context, 401 when unauthenticated.

---

## 11. Current frontend regression coverage

- `jest.config.js` — `ts-jest` preset, `testEnvironment: node`, roots `<rootDir>/__tests__` + `<rootDir>/lib`, `testMatch: **/?(*.)+(spec|test).ts?(x)`, `moduleNameMapper` for `@/(.*)`, public JSON, and ESM-only stubs (`@lattice-os/core`, `uuid`, `@noble/ed25519`, `langfuse`).
- `jest.setup.js` — `NODE_ENV=test`, mocks `@supabase/supabase-js`, `firebase-admin`, `axios`, `@google/generative-ai`, `next/server`; `SLACK_SIGNING_SECRET` deleted.
- `__tests__/` — 188 test files: `agents`, `analytics`, `api`, `cli`, `context`, `contracts`, `credits`, `execution`, `fixtures`, `gcp`, `harness`, `integration`, `lib`, `quarantinePromotionManager`, `rag`, `readiness`, `security`, `slack`, `support`, `sync`, `telemetry`, `ucol`, `utils`; plus root `bjepa-*.test.ts`, `compression*.test.ts`, `gemini.test.ts`, `submitFeedback.test.ts`, `vectorStore.test.ts`.
- `__tests__/contracts/` — contract tests incl. `mineral-root-homepage.contract.test.tsx` (canonical homepage), `middleware-runtime.contract.test.ts`, `middleware-public-routes.contract.test.ts` (behavioral contract for the absent middleware), `auth-hardening.contract.test.ts`.
- Coverage is backend/contract-heavy; **no PWA/SW/install-manifest tests** found (no `__tests__` references to `sw-memory-center`, `sw-telemetry`, `lattice.webmanifest`, or `InstallProvider`).

---

## 12. Exact affected-file inventory (Track A)

Classifications: `PRESERVE` = keep as-is; `REFACTOR` = rework internals, same presentation/behavior contract; `REPLACE_PRESENTATION_ONLY` = swap visuals, keep logic; `NEW` = create; `BLOCKED` = cannot proceed until unblocking finding lands.

### A. Homepage (owned: `app/[locale]/(home)/`)

| File | Classification | Rationale |
|---|---|---|
| `app/[locale]/(home)/page.tsx` | PRESERVE | Canonical root; renders `MineralLaunch`; contract-tested. |
| `app/[locale]/(home)/layout.tsx` | PRESERVE | InstallProvider wrapper; no landing navbar/footer. |
| `app/[locale]/(home)/home.css` | PRESERVE | Reuses launch.css; no change needed. |
| `app/[locale]/(home)/expert/v/[variant]/page.tsx` | PRESERVE | Direct expert variants, contract-tested. |

### B. MineralLaunch + presentation

| File | Classification | Rationale |
|---|---|---|
| `components/marketing/product-hunt/MineralLaunch.tsx` | PRESERVE | Client component; theme + skip link + nav; presentation stable. |
| `app/mineral-copper.css` | PRESERVE | Design tokens; source of truth for palette. |
| `app/globals.css` | PRESERVE | Global styles (imported by root/locale layouts). |
| `app/[locale]/(launch)/launch/launch.css` | PRESERVE | Imported by home.css; shared launch styles. |

### C. PWA installation surface

| File | Classification | Rationale |
|---|---|---|
| `public/lattice.webmanifest` | REFACTOR | Keep id/scope/display/start_url; add shortcuts, additional icon sizes (144/512 maskable), screenshots, `description` tweak for install surface. |
| `public/sw-memory-center.js` | PRESERVE | Offline-first + Background Sync for `/api/memory/events`; scope `/`. |
| `public/sw-telemetry.js` | PRESERVE | Telemetry-only interception; no app-cache role. |
| `public/memory-center-manifest.json` | PRESERVE | Companion maskable icon manifest. |
| `public/site-manifest.json` | PRESERVE | Companion maskable icon manifest. |
| `components/install/install-provider.tsx` | PRESERVE | Custom `beforeinstallprompt` capture + install dialog; desktop/terminal/mobile panels. |
| `components/install/terminal-install.tsx` | PRESERVE | CLI install panel. |
| `components/install/copy-command.tsx` | PRESERVE | Copy command helper. |
| `lib/install/platform.ts` | PRESERVE | `detectInstallDevice`, `recommendedInstallMode`, `isDesktopPlatform`. |
| `lib/install/web-install.ts` | PRESERVE | `createWebInstallController` (single-use prompt events). |
| `components/telemetry/TelemetryServiceWorker.tsx` | PRESERVE | Registers `sw-telemetry.js`, graceful degradation. |
| `app/[locale]/(dashboard)/(routes)/memory-center/page.tsx` | PRESERVE | Registers `sw-memory-center.js`; online/offline status. |
| `app/[locale]/(dashboard)/(routes)/telemetry/content.tsx` | PRESERVE | Mounts `TelemetryServiceWorker`. |
| **NEW: app-wide SW registration + shell precaching** | NEW | No app-wide SW exists; homepage has no install prompt. Track A addition (doc only; implementation deferred). |

### D. Layout / shell / navigation

| File | Classification | Rationale |
|---|---|---|
| `app/layout.tsx` | PRESERVE | Root; ClerkProvider, manifest metadata. |
| `app/[locale]/layout.tsx` | PRESERVE | Locale; appleWebApp capable; manifest. |
| `app/[locale]/(auth)/layout.tsx` | PRESERVE | Auth shell. |
| `app/[locale]/(dashboard)/layout.tsx` | PRESERVE | Dashboard shell: Sidebar + Navbar. |
| `components/navbar.tsx` | PRESERVE | Top bar; UserButton, CreditDisplay, RuntimeIndicator, ModeToggle, LanguageSwitcher. |
| `components/sidebar.tsx` | PRESERVE | Desktop sidebar, server prefetch. |
| `components/SidebarClient.tsx` | PRESERVE | Client sidebar; credits + conversation seeds. |
| `components/mobile-sidebar.tsx` | PRESERVE | Mobile sheet navigation. |
| `components/marketing/product-hunt/MineralLaunch.tsx` | PRESERVE | (see B) |

### E. Auth entry points

| File | Classification | Rationale |
|---|---|---|
| `app/[locale]/(auth)/(routes)/sign-in/[[...sign-in]]/page.tsx` | PRESERVE | Clerk SignIn via WebviewAwareAuth. |
| `app/[locale]/(auth)/(routes)/sign-up/[[...sign-up]]/page.tsx` | PRESERVE | Clerk SignUp via WebviewAwareAuth. |
| `app/[locale]/(auth)/webview-auth.tsx` | PRESERVE | Standalone-display detection (PWA-relevant). |

### F. Subscription / entitlement (read-only context)

| File | Classification | Rationale |
|---|---|---|
| `lib/subscription/packs.ts` | PRESERVE | Credit economy SSOT (Track C reference). |
| `lib/store/subscription-store.ts` | PRESERVE | zustand credit/paywall state. |
| `hooks/use-credits.tsx` | PRESERVE | SWR credits. |
| `components/credit-display.tsx` | PRESERVE | Credit pill UI. |
| `lib/security/apiAuth.ts`, `requirePlan.ts`, `budgetGuard.ts`, `workspaceAccess.ts`, `orgAccess.ts`, `credits.ts` | PRESERVE | Server enforcement gates (untouched; Track C). |

### G. Feature flags / a11y

| File | Classification | Rationale |
|---|---|---|
| `lib/ucol/runtime/portability.ts` | PRESERVE | `getFeatureFlag` interface (env-based flags). |
| `hooks/use-theme.tsx` | PRESERVE | `next-themes` wrapper (dark/system). |
| `app/[locale]/(landing)/layout.tsx` (skip link) | PRESERVE | Existing skip-to-content pattern. |

### H. Regression coverage

| File | Classification | Rationale |
|---|---|---|
| `__tests__/contracts/mineral-root-homepage.contract.test.tsx` | PRESERVE | Homepage contract. |
| `jest.config.js` | PRESERVE | Test config (roots, transform, moduleNameMapper). |
| `jest.setup.js` | PRESERVE | Mocks (supabase, firebase, axios, genai, next/server). |
| `__tests__/` (all 188 files) | PRESERVE | Existing suites; no PWA tests to add (doc only). |

### I. PR #582 architecture artifacts (read-only, docs/architecture/weaver-experience/)

| File | Classification | Rationale |
|---|---|---|
| `BACKEND_SOURCE_INVENTORY.md` | PRESERVE | Read-only, pinned to `dcbf122f` (origin/main). |
| `AUTHORITY_MATRIX.md` | PRESERVE | Seven-gate authority model (read-only). |
| `COMPONENT_BACKEND_MAP.md` | PRESERVE | UI-to-backend traceability (design-only). |
| `API_CONTRACTS.md` | PRESERVE | API contracts (design-only). |
| `EXPRESSION_PROTOCOL.md` | PRESERVE | State event protocol (design-only). |
| `THREAT_MODEL.md` | PRESERVE | Threat register T-01…T-11 (read-only). |
| `B_RECONCILE_REPORT.md` | PRESERVE | Reconciliation report (read-only). |
| `docs/architecture/weaver-experience/pwa/PWA_SOURCE_INVENTORY.md` | NEW | This document (Track A deliverable). |

---

## 13. Dependencies on unresolved PR #582 architecture findings

PR #582 artifacts (`docs/architecture/weaver-experience/`) are pinned to baseline `dcbf122f` (origin/main) and are **design-only** (`WEAVER_EXPERIENCE_IMPLEMENTATION = NOT_AUTHORIZED`, `IMPLEMENTATION_VERIFIED = FALSE`, `TRAINING_AUTHORIZED = FALSE`). They are **not** pinned to the current branch `f17d781b`; treat as reference context, not implemented contract.

Open findings that block or condition Track A PWA work:

1. **THREAT_MODEL T-01 / T-02** — Relay `/api/relay/exchange` upserts `relay_devices` on `device_id` conflict without verifying `user_id` ownership; `/api/relay/observe` inserts `relay_observations` without device-ownership check. Any PWA feature that binds an installed PWA instance to a device or ingests device observations inherits these cross-tenant risks. → **BLOCKED** for PWA device-binding / relay integration until ownership checks land.

2. **THREAT_MODEL T-03** — Relay `/api/relay/trigger` hardcodes `requires_approval: false` (agent self-approval). PWA-initiated side-effecting actions cannot rely on trigger dispatch for authorized execution. → **BLOCKED** for PWA action/execution flows.

3. **THREAT_MODEL T-10** — No explicit per-entity neural-training consent gate. PWA telemetry/memory capture must not imply training authorization. → **BLOCKED** for PWA telemetry opt-in tied to training.

4. **THREAT_MODEL T-04** — `MOCK_USER_ID` Clerk bypass restricted to `NODE_ENV === 'test'`; CI must assert production builds never set it. PWA install/auth flows run in production builds → **PRESERVE** the guard; verify no production leak.

5. **WEAVER_EXPERIENCE_IMPLEMENTATION = NOT_AUTHORIZED** — New Weaver-experience UI components (COMPONENT_BACKEND_MAP LO-/WE-/AP-catalog) are design proposals only. Track A must not implement Weaver UI; PWA work stays within the existing MineralLaunch/homepage shell. → **BLOCKED** for new Weaver frontend surfaces.

6. **COMPONENT_BACKEND_MAP "UNMAPPED" entries** — GP/WE/AP components with `UNMAPPED` server state (discover feed, play session, journal, nearby devices, notifications, …) have no authoritative backend; PWA offline/queue designs referencing them cannot be implemented against existing routes. → **BLOCKED** until backend mapped.

7. **Entitlement gaps (Track C ENTITLEMENT_INTEGRATION.md §4)** — Code Builder build/stream, agentic tools, compute, workflows, local execution, professional workspaces lack G5 commercial entitlement enforcement. PWA must not expose these as available Premium capabilities. → **BLOCKED** for premium PWA features; show as gated/locked only.

---

## 14. Integration plan (Track A)

Phase 0 — Read-only baseline (complete): inventory above; no source writes.

Phase 1 — PWA manifest hardening (REFACTOR `public/lattice.webmanifest`): add `shortcuts` (dashboard, conversation, downloads), additional icon sizes incl. maskable 512, `screenshots`, keep `id: "/"`, `scope: "/"`, `display: "standalone"`, `start_url: "/dashboard"`. Verify root + locale layout metadata references remain consistent. No new dependencies (no `next-pwa`).

Phase 2 — App-wide Service Worker registration (NEW): centralize SW registration so the public homepage and shell register `sw-memory-center.js` / `sw-telemetry.js` once (scope `/`) instead of per-page registration; preserve existing per-SW behavior (memory events queue, telemetry ledger) and graceful degradation when SW unsupported. Add install prompt surface on the homepage via existing `InstallProvider`/`InstallButton` pattern.

Phase 3 — Offline strategy (REFACTOR `sw-memory-center.js` scope): keep network-first + IndexedDB write-behind for `/api/memory/events`; add offline fallback handling and `sync` flush on reconnect; no precaching of dynamic API responses (client data stays SWR + server-rendered).

Phase 4 — Accessibility + theme continuity in PWA standalone mode: preserve `sr-only` skip links, `useTheme` dark/system, `webview-auth.tsx` standalone detection; ensure `lm-skip` skip link present on Mineral homepage (already present) and focus management in install dialog (already present).

Phase 5 — Regression gate: run `pnpm test` (jest, `__tests__` roots) and `pnpm typecheck`; assert no new test failures; add no PWA tests unless requested (coverage gap documented, not filled).

Exit condition: this document is the source-grounded plan; no source modified.

---

## 15. What was skipped / when to add it

- Skipped: implementing any PWA code (SW registration, manifest edits, install prompt) — ownership covers docs only; implementation is a separate work package. Add when Track A implementation is authorized.
- Skipped: new Weaver UI components — `WEAVER_EXPERIENCE_IMPLEMENTATION = NOT_AUTHORIZED`; add after PR #582 findings resolve and authorization flips.
- Skipped: PWA unit tests — no existing SW/test infrastructure for service workers; add when `jest` DOM environment or Playwright PWA coverage is chartered.
