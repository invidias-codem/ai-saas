# LOCPC-01.3 Task C — Core User Journey Qualification

## Status

**Live execution: NOT POSSIBLE** — Docker daemon hangs (`docker info` times out), no Clerk development account, no isolated Supabase instance available. All provider credentials absent.

**Static verification: COMPLETE** — All journey transitions verified through code review of components, APIs, persistence layers, and authorization boundaries.

## Core user journey: Sign-in → Genesis → Studio → Workspace → Note → Conversation → Result → Reopen

### 1. Sign-in → Genesis entry — STATICALLY VERIFIED

| Element | File | Finding |
|---------|------|---------|
| Auth gate | `app/[locale]/weaver/genesis/page.tsx:18-19` | `auth()` from Clerk; unauthenticated → redirect to `/sign-in` |
| Entitlement check | `app/[locale]/weaver/genesis/page.tsx:21-24` | `requireCreationPlan(userId)`; PlanAuthorizationError → redirect to genesis `#history` |
| Genesis shell | `components/weaver-genesis/Genesis.tsx` | Client component; verifies `userId === owner`, `orgId === organization` |
| Weaver access | `lib/conversations/weaver.ts:6-28` | `weaverAccess()` returns `{ kind: 'free' \| 'premium' \| 'unavailable' }` |

**Genesis confirmed as primary authenticated entry point.** No unauthenticated path to Weaver conversation.

### 2. Studio (personalize) — STATICALLY VERIFIED

| Element | File | Finding |
|---------|------|---------|
| Personalization | `components/weaver-genesis/Studio.tsx` | Local-only persistence via `commit()`/`writeSnapshot`; session-bound |
| No conflicts | — | Single Studio implementation; no conflicting personalization layer |

### 3. Workspace — STATICALLY VERIFIED

| Element | File | Finding |
|---------|------|---------|
| Workspace list | `app/[locale]/weaver/genesis/page.tsx:11-17` | `supabaseAdmin.from('workspaces').select(...).eq('user_id', userId)` |
| Ownership | `lib/conversations/routing.ts` | `conversationAccessFilter(id, user_id)` — IDOR wall (id + user_id) |
| Default profile | `lib/ucol/runtimeContextResolver.ts:80-90` | Workspace default operating profile inherited when no explicit profile |

### 4. Note — STATICALLY VERIFIED

| Element | File | Finding |
|---------|------|---------|
| Note persistence | `lib/conversations/weaver.ts:60-75` | `touchNote()` updates conversation title via Supabase; concurrent rename protection |
| Note/conversation separation | `lib/ragMemory.ts` | LocalStorage notes are separate from Supabase conversations (by design) |

### 5. Conversation — STATICALLY VERIFIED

| Element | File | Finding |
|---------|------|---------|
| Thread ownership | `lib/conversations/weaver.ts:31-57` | `findOwnedWeaverThread()` — fail-closed for missing/unauthorized workspace |
| Messages load | `app/[locale]/weaver/genesis/conversation/[id]/page.tsx:29-33` | Supabase `messages` ordered by `created_at` asc |
| Media restore | `lib/ucol/routing/generation.ts` | `restoreMedia()` restores attachment media from `metadata.weaverMedia` |

### 6. Result — STATICALLY VERIFIED

| Element | File | Finding |
|---------|------|---------|
| Chat dispatch | `app/api/weaver/conversation/route.ts:55-60` | `AuthorizedConversation` → `sendChat` or `analyzeUpload` |
| Generation dispatch | `lib/ucol/routing/dispatchGeneration.ts` | Provider selection via `resolveProviderForMode()` |
| Credits | `lib/credits.ts` | Atomic spend via `trackCreditsDeducted` |
| Budget guard | `lib/security/budgetGuard.ts` | Token budget enforcement |

### 7. Reopen — STATICALLY VERIFIED

| Element | File | Finding |
|---------|------|---------|
| Conversation recovery | `lib/conversations/weaver.ts:31-57` | `findOwnedWeaverThread(userId, id)` — ownership + workspace check |
| Memory retrieval | `lib/ucol/contextAssembler.ts:92-126` | `buildWorkspaceMemoryNode()` — vector search via `match_workspace_memories_v2` |
| Session sync | `components/chat/useSessionSync.ts` | Device/session ID, session memory restore/persist, conversation-scoped cloud sync |

## Free / premium entitlement boundaries — STATICALLY VERIFIED

| Boundary | Mechanism | Status |
|----------|-----------|--------|
| Free tier | `weaverAccess` returns `{ kind: 'free' }` on `PlanAuthorizationError` | `NextChapter` component shown |
| Premium tier | `requireCreationPlan` — live Stripe verification (cache removed in LOCPC-01.2) | Thread creation gated |
| Generation pricing | `ThreadBoundary` + `generationPricing(userId)` | Cost display per user |
| Creation plan | `requireCreationPlan` — Stripe Pro subscription check | All denial assertions intact |

## Requires live environment (cannot verify offline)

| Test | Missing prerequisite |
|------|---------------------|
| Authentication and Genesis entry | Clerk dev account + sign-in flow |
| Workspace and conversation creation | Isolated Supabase persistence |
| Multi-turn conversation and persistence | Clerk auth + Supabase + provider keys |
| Document upload and analysis | Supabase + provider keys + file upload |
| Reopening conversations and memory retrieval | Supabase + stored conversations |
| Generation dispatch with mocked providers | Provider mocking infrastructure |
| Unauthorized workspace denial | Supabase + workspace ownership data |
| Entitlement enforcement | Stripe test keys + Clerk accounts (free/premium) |
| Provider failure recovery | Provider outage simulation |
| Mobile and desktop rendering | Physical devices or device farm |

## Physical iPhone testing — NOT PERFORMED

Per LOCPC-01 constraint: "Do not claim physical-device verification from simulated tests." No iPhone testing performed. Mobile layout verification limited to static CSS review of `components/weaver-genesis/` and shared `components/chat/`.

## Task C verdict: PARTIALLY COMPLETE

- All journey transitions statically verified through code review
- Authorization boundaries confirmed (IDOR wall, ownership checks, fail-closed workspace)
- Live execution blocked by missing environment (Docker, Clerk, Supabase, credentials)
- Physical iPhone testing not performed (constraint respected)
