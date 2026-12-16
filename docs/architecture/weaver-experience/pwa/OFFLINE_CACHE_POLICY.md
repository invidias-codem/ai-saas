# OFFLINE_CACHE_POLICY.md — WEX-PWA-01 Track C (C3)

**Work package:** WEX-PWA-01 Track C — Weaver Experience PWA offline cache policy  
**Repository:** /Users/jjem/Projects/ai-saas  
**Branch:** `wex-pwa-01-implementation` (baseline `f17d781b` — `docs(weaver-experience): WVR-PAR-01.7A surgical qualification closure`)  
**Status:** Read-only design artifact. No source writes, no merges, no deploys, no feature-flag activations.  
**File ownership:** `docs/architecture/weaver-experience/pwa/` (this doc + sibling `SOVEREIGN_CONTINUITY_NOTES.md`).  
**Related (read-only):** `docs/architecture/weaver-experience/pwa/PWA_SOURCE_INVENTORY.md` §5.2–5.5 (existing service-worker/cache inventory), `docs/architecture/weaver-experience/pwa/ENTITLEMENT_INTEGRATION.md`, `docs/architecture/weaver-experience/AUTHORITY_MATRIX.md`, `docs/architecture/weaver-experience/THREAT_MODEL.md`.

---

## 1. Purpose

Define the offline caching policy for the WEX-PWA-01 PWA surface based on the existing cache/service-worker mechanisms in the baseline. Policy is conservative: cache only what already exists, never expand the cache surface to include credentials, session material, local file contents, or command output, and never use the cache to authorize or queue execution.

**Exit condition:** existing offline behavior preserved without expanded authority; no unrestricted browser access to local files, shell execution, or OS resources via the cache.

---

## 2. Existing mechanisms (inspected, read-only)

### 2.1 Web app manifest — `public/lattice.webmanifest`

```json
{ "id": "/", "name": "Lattice OS", "short_name": "Lattice",
  "description": "Your AI workspace for conversations, projects and shared context.",
  "start_url": "/dashboard", "scope": "/", "display": "standalone",
  "background_color": "#0D1511", "theme_color": "#0D1511",
  "prefer_related_applications": false,
  "icons": [ {"src":"/lattice-icon-192.png","sizes":"192x192","type":"image/png","purpose":"any"},
             {"src":"/lattice-logo.png","sizes":"512x512","type":"image/png","purpose":"any"} ]}
```

Referenced by `app/layout.tsx` metadata (`manifest: '/lattice.webmanifest'`) and `app/[locale]/layout.tsx` (`manifest`, `appleWebApp: {capable: true}`). Scope is `/`; display is standalone; start_url is `/dashboard`. No `shortcuts`, no `screenshots`, no additional icon sizes (Track A gap, not filled by this work package).

### 2.2 Service worker — `public/sw-memory-center.js` (109 lines)

- `install`/`activate` with `skipWaiting()`/`clients.claim()`.
- IndexedDB database `lattice-os-memory-events`, store `memory-events` (keyPath `id`, autoIncrement).
- Intercepts **only** `POST /api/memory/events`: network-first; on failure persists the request body to IndexedDB and returns HTTP 202 `{queued: true}`.
- `flushQueue()` reads all queued items, clears the store, POSTs each; failures are re-persisted.
- Triggered by `message FLUSH_MEMORY_EVENTS` and `sync` tag `memory-events-sync`.
- Registered per-page in `app/[locale]/(dashboard)/(routes)/memory-center/page.tsx` via `navigator.serviceWorker.register('/sw-memory-center.js', { scope: '/' })` with online/offline status tracking.
- Role: offline-first write-behind queue for memory events only. No general asset caching, no stale-while-revalidate, no precaching.

### 2.3 Service worker — `public/sw-telemetry.js` (118 lines)

- "Sovereign AI Telemetry — client-side Service Worker (Phase 2.2)."
- Intercepts `POST /api/chat` and `POST /api/code` only. Parses requested `mode` from a body clone (stream never consumed), reads `x-telemetry-model` / `x-telemetry-provider` response headers, builds UDIF 2.0 `ai_interaction_audit` record, writes to IndexedDB `lattice-telemetry` / `udif_ledger` (keyed by `trace_id:span_id`).
- Pass-through fetch; **no caching**; non-blocking (errors swallowed; returns 502 on SW error).
- Registered via `components/telemetry/TelemetryServiceWorker.tsx`, mounted in `app/[locale]/(dashboard)/(routes)/telemetry/content.tsx`; graceful degradation when SW unsupported.

### 2.4 Application data caching (non-SW)

- SWR: `hooks/use-credits.tsx` (`user-credits`, `refreshInterval: 30000`).
- `getConversationsForUser` server prefetch + client re-validation on invalidation event.
- IndexedDB used by both SWs (`idb` dependency `^8.0.3`).

### 2.5 What does NOT exist (confirmed gaps, not filled here)

- No app-wide service worker; registration is ad hoc per page.
- No shell/asset precaching, no offline fallback page.
- No `beforeinstallprompt`-driven install prompt on the public homepage (install flow only via existing `InstallProvider` on `(home)`).
- No PWA/SW/install-manifest tests in `__tests__/`.
- No `next-pwa`/workbox dependency in `package.json`.

### 2.6 Companion manifests

- `public/memory-center-manifest.json`, `public/site-manifest.json` (109 bytes each; maskable `/lattice-logo.png` 512x512 icon entry).

---

## 3. Governing cache policy

**P1 — Authentication and credentials are never cached.** Service workers never handle Clerk session tokens, `SUPABASE_SERVICE_ROLE_KEY`, provider secrets, or credential-broker references. The credential broker (`src-tauri/credential-broker`) keeps secrets in OS-native stores (Keychain/Credential Manager/Secret Service) and returns opaque references only; nothing in the PWA cache duplicates or proxies that material.

**P2 — Local file contents and workspace grant contents are not cached by the PWA.** Local file access exists only in the native desktop path (`desktop/main.ts` → `lib/harness/nativeWorkspace.ts`): user-selected folder via native picker, grant-scoped read/list/stat, native-reviewed proposals, dispatch-once execution. The PWA browser context cannot reach `nativeWorkspace` (Tauri-only invoke). No IndexedDB store, cache, or queue in the PWA holds workspace file bodies or command output.

**P3 — The cache does not authorize or queue execution.** The IndexedDB write-behind queue (`sw-memory-center.js`) holds `/api/memory/events` POST bodies only — user-initiated memory events, not execution commands. Relay commands (`/api/relay/trigger` → `relay_commands`) remain online-only; poll/result are scoped to (user_id, device_id) and require an online session. No offline replay of side-effecting actions.

**P4 — No precaching of dynamic API responses.** Client data remains SWR + server-rendered; the SW intercepts `/api/memory/events` (network-first with queue), `/api/chat`, and `/api/code` (telemetry pass-through only). No `stale-while-revalidate` of production responses; no offline fallback page.

**P5 — Fail-closed replay.** `flushQueue()` runs on reconnect (`sync` tag `memory-events-sync`, `FLUSH_MEMORY_EVENTS` message); per-event retry; failures re-persisted; nothing is silently discarded. Queue flush is a best-effort delivery mechanism for memory events, not a durable execution log.

**P6 — Installed/standalone mode inherits the same auth gates.** `app/[locale]/(auth)/webview-auth.tsx` detects standalone display-mode (`window.navigator.standalone`, `matchMedia("(display-mode: browser)")`) and shows the dismissible "open in browser" warning. Clerk `requireAuth()` is enforced per route regardless of install state; `MOCK_USER_ID` bypass is restricted to `NODE_ENV === 'test'` (THREAT_MODEL T-04).

**P7 — Manifest scope unchanged.** `id: "/"`, `scope: "/"`, `start_url: "/dashboard"`, `display: "standalone"`; no expansion of scope or addition of launch handlers that would widen the cache surface.

---

## 4. Authorized vs prohibited cached paths

| Path / data | May be cached or queued | Must not be cached |
|---|---|---|
| `POST /api/memory/events` body | Yes — IndexedDB write-behind queue, `sw-memory-center.js` (existing behavior) | Clerk/session material inside the body (none expected; bodies are event payloads) |
| `POST /api/chat`, `POST /api/code` | Telemetry ledger record only (UDIF 2.0 `ai_interaction_audit`, write-only IndexedDB `lattice-telemetry`/`udif_ledger`) | Response bodies, request bodies beyond telemetry fields |
| Static shell assets | Per manifest scope (icons, manifest itself; browser HTTP cache) | No SW precaching of shell or API responses |
| Clerk session / tokens | — | Never cached by SW; handled by Clerk + server routes only |
| Credential-broker secrets / references | — | Never leave OS-native store; never in PWA cache |
| Workspace file contents, folder listings, grant entries | — | Not in PWA scope; native desktop path only (grant-mediated) |
| Relay command payloads, poll/result | — | Online-only; scoped to (user_id, device_id); no offline queue |
| Local command output (`native_command_output`) | — | Native desktop path only; not PWA-cacheable |

---

## 5. Relation to unapproved contracts

The proposed Weaver API gateway and PR #582 documentation artifacts are design-only (`WEAVER_EXPERIENCE_IMPLEMENTATION = NOT_AUTHORIZED`); they introduce no cache contract. No new cache endpoints, SW routes, or IndexedDB stores are added by this work package. Where a downstream contract remains unapproved (COMPONENT_BACKEND_MAP `UNMAPPED` entries, Relay T-01/T-02/T-03 mitigations), the PWA relies solely on the existing cache mechanisms above and does not implement production endpoints that would conflict with pending contracts.

---

## 6. Exit condition

Existing offline behavior preserved without expanded authority:

- `sw-memory-center.js` write-behind queue for `POST /api/memory/events` unchanged (network-first, 202 `{queued: true}`, reconnect flush).
- `sw-telemetry.js` telemetry-only pass-through unchanged (no caching).
- Manifest scope/id/display/start_url unchanged; no app-wide SW, no precaching, no offline fallback page added.
- No cache path exposes local files, shell execution, or OS resources; execution remains mediated by the qualified harness (native desktop propose/review/dispatch) and permissions; no feature-gated compute activated.

## 7. Browser storage eviction limitations

**IndexedDB is transient, not durable storage.** Both service workers persist to same-origin IndexedDB (`lattice-os-memory-events` / `memory-events` and `lattice-telemetry` / `udif_ledger`). Browsers may evict IndexedDB entries under storage pressure, and users can clear site data at any time, which removes queued memory events and the telemetry ledger without notifying the service worker. There is no persistence guarantee unless `navigator.storage.persist()` is granted — and even persisted storage can be cleared by the user.

**Consequences:**
- The `POST /api/memory/events` write-behind queue is best-effort: `flushQueue()` retries on reconnect and re-persists failures (fail-closed — nothing is silently discarded), but an evicted queue cannot be recovered and unflushed events are lost.
- The telemetry ledger is write-only and non-blocking; eviction loses only local audit records, never server state.
- No Cache API precaching is used, so there is no shared HTTP cache to evict. Static assets rely on the browser's normal HTTP cache, which is also subject to eviction.

**Operating assumption:** treat IndexedDB as a transient local buffer, never a source of truth. Server state is authoritative; the SW queue and ledger are local-only caches that the browser or the user may clear at any time.

End of policy.
