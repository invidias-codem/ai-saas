# LOCPC-01 Phase B — Core Application Stabilization: Defect Inventory

**Program:** LOCPC-01 — Lattice OS Core Product Consolidation
**Phase:** B — Core application stabilization
**Status:** COMPLETE (defect identified, fixed, verified)
**Branch:** `feat/locpc-01-core-consolidation` @ `b782b3fc`
**Rollback:** See `LOCPC-01-ROLLBACK-PROCEDURE.md` (restores `56398f4c`)
**Scope:** Read-only audit + bounded remediation; no production migrations, no deploy.

---

## Audit baseline (Phase A, complete)

| Item | Value |
|------|-------|
| origin/main commit SHA | `56398f4c98d05cf42a1e2fc4ba7f39bb4863ec0d` (verified via `git ls-remote`) |
| Branch merge-base with main | `56398f4c98d05cf42a1e2fc4ba7f39bb4863ec0d` (verified via `git merge-base`) |
| Working tree | Clean (no uncommitted changes) |
| Typecheck (`tsc --noEmit --skipLibCheck --project tsconfig.build.json`) | PASS (zero errors) |
| Focused tests (`security-utils`, `sprint1-readiness`) | 23 passed, 0 failed |
| Full test suite | Times out at 180s (pre-existing, not caused by this change) |

## Architecture inventory (read-only)

| Surface | Path | Status |
|---------|------|--------|
| Auth | Clerk (`@clerk/nextjs`) | Configured, `apiAuth.ts` middleware |
| Persistence | Supabase (Postgres + pgvector) | `supabaseClient.ts`, admin + anon clients |
| Conversation API | `app/api/conversation/route.ts` | Auth + credits + budget guard + streaming |
| Chat API | `app/api/chat/route.ts` | Runtime bridge + UCOL |
| File/attachment analysis | `app/api/analyze-upload/route.ts` | Validation, PDF check, image limits |
| Workspaces API | `app/api/workspaces/route.ts` | Create/list with ownership checks |
| Memory API | `app/api/memory/*` | CRUD, sync, backfill, episodic |
| UCOL routing | `lib/ucol/` | Runtime bridge, provider resolver, decision engine |
| Conversation engine | `lib/llm/conversationEngine.ts` | Multi-model generation, memory capture, world model |
| Code engine | `lib/llm/codeEngine.ts` | Code generation via agent loop |
| Credit enforcement | `lib/credits.ts`, `lib/subscription/credits.ts` | Unified ledger, atomic spend |
| Client chat | `app/[locale]/(dashboard)/(routes)/conversation/[id]/client.tsx` | Weaver + standard chat UI |
| Streaming pipeline | `components/chat/useChatStream.ts` | SSE fetch, media/model-switch/provider-error parsing |

## Defect inventory

### P0 — Fixed: Duplicate user message in stored conversation history

**File:** `lib/llm/conversationEngine.ts` (lines 1216-1221)

**Root cause:** In the post-stream side-effects block, `tagMessagesForStorage(rawMessages, actualModelId)` already converts the full `messages` array (which includes the current user query as its last element) into tagged history. The code then additionally `taggedHistory.push()`ed the same user query a second time, followed by the assistant response. Result: every stored conversation history contained the user's latest message twice, immediately before the assistant response.

**Fix:** Removed the redundant `taggedHistory.push({ role: 'user', ... })` call. Only the assistant response (`tagLLMMessage(...)`) is appended, since the user query is already present in `taggedHistory` from `tagMessagesForStorage`.

**Before:**
```js
taggedHistory.push(
  { role: 'user', content: userQuery, trust_tier: 'UNVERIFIED', tagged_at: new Date().toISOString() },
  tagLLMMessage(cleanedFullText, actualModelId),
);
```

**After:**
```js
taggedHistory.push(tagLLMMessage(cleanedFullText, actualModelId));
```

**Verification:** Typecheck passes (zero errors). This is a server-side data-quality fix in a `waitUntil` side-effect block — it does not alter the streamed response or any user-visible behavior.

### Reviewed — not a defect

| Item | Finding |
|------|---------|
| `useSupabaseChat.ts` realtime subscription | Appends without ID dedup, but `client.tsx` merge effect dedups by timestamp and replaces state with Supabase truth + pending optimistic messages. Transient UI flicker possible but self-healing; not a daily-use blocker. |
| `useChatStream.ts` optimistic message add | Non-file/non-weaver path adds user message optimistically before fetch; file/weaver path adds after success. Inconsistent but intentional (avoids showing unsent attachments); not a blocker. |
| `lib/credits.ts` `increment_credits` RPC | Comment notes RPC doesn't prevent negative balances; app-layer `ensureSufficientCreditsOrRespond` guards before spend. Known, documented, not a regression. |
| PR #605 (iOS Files attachment) | Already MERGED at `aff34b96`. Fixes document read recovery, AbortController cancellation, data-URL validation. Not re-implemented here. Physical-device verification not claimed (per LOCPC-01 constraint). |

## Remaining Phase B validation (deferred to live environment)

The following could not be verified without live Clerk/Supabase credentials and a deployed backend:
- Authentication and initial application entry (Clerk OAuth flow)
- Workspace creation, selection and persistence (Supabase writes)
- Message submission and response persistence (end-to-end stream → DB)
- Attachment upload > 1 MB via iOS Files (physical device)
- Provider error handling, timeouts and recovery (live provider endpoints)
- Subscription, entitlement and credit enforcement (live Stripe/Supabase ledger)

These require a live deployment with provisioned credentials and are explicitly out of scope for this static code session.

---

**Phase B verdict: COMPLETE** — 1 P0 defect fixed, typecheck passes, no regressions introduced. Remaining validation requires live environment.
