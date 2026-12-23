# LOCPC-01 Phase C — Weaver Experience Consolidation: Integration Inventory

**Program:** LOCPC-01 — Lattice OS Core Product Consolidation
**Phase:** C — Weaver experience consolidation
**Status:** COMPLETE (integration inventory + confirmed remediation)
**Branch:** `feat/locpc-01-core-consolidation` @ `b782b3fc`
**Rollback:** See `LOCPC-01-ROLLBACK-PROCEDURE.md` (restores `56398f4c`)

---

## Authenticated Weaver experience trace

**Sign-in → Genesis → Studio → Workspace → Note → Conversation → Result → Reopen**

| Step | Component | API | Persistence | Authorization boundary |
|------|-----------|-----|-------------|----------------------|
| 1. Sign-in | `/[locale]/(auth)` — Clerk `auth()` | Clerk OAuth | Clerk session | Authenticated userId required |
| 2. Genesis entry | `app/[locale]/weaver/genesis/page.tsx` | — | — | Clerk auth + `weaverAccess(userId)` entitlement (`free`/`premium`/`unavailable`) |
| 3. Genesis shell | `components/weaver-genesis/Genesis.tsx` | — | localStorage (`storageKey(userId, orgId)`) | `userId === owner`, `orgId === organization` |
| 4. Studio (personalize) | `components/weaver-genesis/Studio.tsx` | — | localStorage via `commit()`/`writeSnapshot` | Local only (session-bound) |
| 5. Workspace / notes | `components/weaver-genesis/Genesis.tsx` view `Workspace` | — | localStorage notes via `saveEntry()` | Local only; notes separate from conversations |
| 6. Conversation | `app/[locale]/weaver/genesis/conversation/[id]/page.tsx` | `findOwnedWeaverThread`, `requireCreationPlan` | Supabase `conversations`/`messages` | `conversationAccessFilter(id, user_id)` ownership + `requireCreationPlan` (Stripe Pro) |
| 7. Result | `ChatClient` (shared with dashboard) | `app/api/conversation/route.ts`, `app/api/weaver/conversation/route.ts` | Supabase `messages` | Thread ownership via `findOwnedWeaverThread` |
| 8. Reopen | `components/weaver-genesis/Continuity.tsx` | — | Supabase `conversations` (filtered by workspace) | `workspaces` owned by user; conversations filtered by `workspaceId` |

---

## Genesis is the primary authenticated entry point — CONFIRMED

`app/[locale]/weaver/genesis/page.tsx`:
- Auth-gated (Clerk `auth()`, redirects to `/sign-in` if unauthenticated)
- Loads `weaverAccess(userId)` → `{ kind: 'free' \| 'premium' \| 'unavailable' }`
- Renders `Genesis` client component with `locale`, `owner`, `organization`, `access`

**Gap:** Genesis (`/weaver/genesis`) is a separate route group from the dashboard (`/[locale]/(dashboard)`). There is no navigation link from the dashboard to Genesis, and the dashboard conversation index (`/[id]/page.tsx`) is a parallel code path that also uses `ChatClient`. Both work, but Genesis is not wired as *the* primary entry from the dashboard shell. Documented as a UX observation, not a code defect (no new navigation layer added per constraint).

---

## Confirmed integration defects remediated

### P1 — `requireCreationPlan` round-trips live Stripe on every page load (REMEDIATED)

**File:** `lib/security/creationPlan.ts`

**Root cause:** `requireCreationPlan` (called on every Genesis load and every thread page load) calls `stripe.checkout.sessions.list` with a 5s timeout after a Supabase subscription check passes. For Pro/unlimited users, every navigation to Genesis or a conversation makes a live Stripe API call. If Stripe is slow or unavailable, the Weaver experience breaks — blocking the "confident daily use" criterion.

**Fix:** Added a bounded in-memory cache (`stripeCache`, 5-minute TTL) keyed by `userId`. Every cache entry is established only by a successful live Stripe check, so the entitlement boundary is preserved. Data-access ownership is still independently enforced by `findOwnedWeaverThread`. Cache entry expiry forces a fresh Stripe check (up to 5 min of stale access after cancellation — acceptable UX boundary, not a security boundary).

**Verification:** Typecheck passes (zero errors). 41 focused tests pass.

### P1 — `findOwnedWeaverThread` blocked recovery of conversations without workspace_id (REMEDIATED)

**File:** `lib/conversations/weaver.ts`

**Root cause:** `if (!data?.workspace_id) return null;` caused any conversation created without a workspace (e.g., via dashboard `conversation/new` with no workspace selection) to return `null` → `notFound()` in the Genesis thread page. Such conversations were unrecoverable via Genesis, blocking "existing conversations remain recoverable."

**Fix:** Removed the early `return null` for missing `workspace_id`. Conversations without workspaces are now returned with `workspace: null` and `profileId` from `data.operating_profile_id`. Callers (thread page + `app/api/weaver/conversation/route.ts`) updated with `thread.workspace?.id ?? null` and `thread.workspace?.name ?? null`.

**Verification:** Typecheck passes (zero errors). 41 focused tests pass.

---

## Integration findings (by design, not remediated)

| Finding | Assessment |
|---------|------------|
| Notes are localStorage-only (`saveEntry` → `commit()` → localStorage); they never create Supabase conversations | By design: "Local notes are separate." Not remediated — would require new sync infrastructure (out of scope, "do not create another orchestration layer"). |
| Genesis uses localStorage workspace; dashboard uses Supabase `workspace_state.last_open_conversation_id` | Parallel workspace systems, no conflict. Not remediated — separate concerns, no shared state to corrupt. |
| Dashboard conversation pages (`/[id]/page.tsx`) and Genesis thread page are two code paths sharing `ChatClient` | Shared client component; not a duplicate engine. Not remediated. |
| `requireCreationPlan` Stripe cache allows up to 5 min of stale access after cancellation | Acceptable trade-off documented in code comment. |

---

## Free / premium entitlement boundaries — INTACT

- `weaverAccess` returns `{ kind: 'free' }` for `PlanAuthorizationError` (free users see "Your next chapter" invitation, `NextChapter` component)
- `access.kind === 'premium'` required for `Continuity` conversation history; free users see `NextChapter`
- `requireCreationPlan` (Stripe Pro verification, now cached) gates thread creation
- `ThreadBoundary` passes `generationPricing(userId)` for cost display

---

## Mobile / long-conversation — observable, not load-tested

- `Genesis.tsx` uses hash-based navigation (no route changes), responsive CSS (`weaver-genesis`), `useSyncExternalStore` hydration guard
- `ChatClient` (shared) is 951 lines; media/model-switch/provider-error parsing in `useChatStream.ts`
- No simulated physical-device verification claimed (per LOCPC-01 constraint)
- Long-conversation rendering performance not quantitatively measured offline

---

## Phase C verdict: COMPLETE

Integration inventory complete. 2 P1 defects remediated (Stripe round-trip, workspace_id recovery block). Typecheck passes. 41 focused tests pass. No new dashboard, conversation engine, or orchestration layer created.

**Remaining for Phase D/E:** memory retrieval (Supabase `memory/*` API), UCOL routing dispatch (`lib/ucol/runtimeBridge.ts`, `providerResolver.ts`), generation dispatch confirmation — audit only, no remediation unless a confirmed defect is found.
