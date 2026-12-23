# LOCPC-03.2 — Phase A Evidence Report
## Billing Integrity and Policy Alignment

**Status:** Phase A — Policy and implementation reconciliation (read-only)
**Date:** 2026-12-23
**Repo:** invidias-codem/ai-saas (@ main `ad6a4f5e`)
**PR #620:** Draft, unmerged, CI green (all six workflows passed at run 51231826906), blocked from release pending recovery qualification

---

## A1. Authoritative Billing Policy

Drafted at `WEAVER_BILLING_POLICY.md`. Eight invariants (I-1 through I-8) cover:
no charge for incomplete responses, free automatic reprinting, exactly-once
settlement, refund cap at original debit, pre-execution price disclosure,
independent provider expenditure accounting, fail-closed unverified operations,
and full auditability.

---

## A2. Billable Execution Surface Inventory

Every endpoint capable of incurring provider expenditure, traced from admission
through provider execution, result persistence, settlement, and recovery.

| # | Execution surface | Entry point | Billing core | Admission check | Provider execution | Settlement | Recovery |
|---|-------------------|-------------|--------------|-----------------|--------------------|------------|----------|
| S-1 | Conversation (text chat) | `app/api/conversation/route.ts:17` | None (checks only) | `ensureSufficientCreditsOrRespond` line 71 | `generateConversationReply` line 86 | **Missing** — no `deductUserCredits`/`spendCreditsAtomic` call after generation | None |
| S-2 | Weaver conversation | `app/api/weaver/conversation/route.ts:19` | Delegates to S-1 / S-9 | `requireCreationPlan` line 27 (Premium gate) | `sendChat` / `analyzeUpload` line 58 | Delegated (S-1 has no settlement) | None |
| S-3 | Weaver dispatch | `app/api/weaver/dispatch/route.ts:181` | None | `requireAuth` line 23, `requireCreationPlan` line 27 | `dispatchProviderCall` line 407 (deepseek/gemini) | **Missing** — no credit deduction anywhere | None |
| S-4 | Weaver retry | `app/api/weaver/retry/route.ts:163` | None | `Bearer` secret check line 167 | None (critic re-evaluation only) | None | None |
| S-5 | Image generation | `app/api/image/route.ts:11` | `lib/media/image.ts:39` | `requireAuth` line 14, `ImageCreditInsufficientError` line 64 | `generateImage` (Replicate) line 65 | `spendCreditsAtomic` BEFORE generation line 47, `refundCredits` on failure line 74/82 | Idempotency key line 49; refund unless duplicate |
| S-6 | Music generation | `app/api/music/route.ts:1` | `lib/media/music.ts:42` | `requireAuth`, `CreditInsufficientError` line 52 | `replicate.predictions.create` line 60 | `spendCreditsAtomic` BEFORE submission line 49, `refundCredits` on failure line 72 | Idempotency key line 45; refund unless duplicate |
| S-7 | Video generation | `app/api/video/route.ts:1` | `lib/media/video.ts:50` | `requireAuth`, `VideoCreditInsufficientError` line 100 | `replicate.predictions.create` line 109 | `spendCreditsAtomic` BEFORE submission line 89, `refundCredits` on failure line 115 | Idempotency key + video job reservation lines 70-83; refund unless duplicate/bypassed |
| S-8 | Runtime bridge (UCOL chat/code) | `lib/ucol/runtimeBridge.ts:113` | `defaultBilling` line 74 | `hasUnlimitedUsageAccess` line 153, `billing.remaining < billing.cost` line 158 | `execute(execInput)` line 184 | `deductUserCredits` in `waitUntil` AFTER response lines 266-269, 292-295 | None — no completion receipt, no idempotency key on deduction |
| S-9 | File analysis (upload) | `app/api/analyze-upload/route.ts:55` | Delegates to `generateConversationReply` | `requireAuth` line 57 | `generateConversationReply` line 217 | **Missing** — same as S-1 (no settlement) | None |
| S-10 | Memory (embedding/retrieval) | `app/api/v1/memory/route.ts` | Not found in audit scope | — | — | — | — |
| S-11 | Code generation | Various (weaver dispatch `task.format === 'code'`) | None identified | `requireCreationPlan` | `dispatchGeneration` | **Missing** | None |
| S-12 | Third-party connectors | Webhooks (`app/api/webhooks/*`) | Not billing surfaces | — | — | — | — |
| S-13 | BYOK execution | Not found in codebase | N/A | — | — | — | **Pending decision** |

**Notable:** The weaver dispatch surface (S-3) makes actual provider calls to deepseek/gemini with no credit deduction at all — a complete billing bypass. The conversation surface (S-1) gates on credit balance but never settles.

---

## A3. Policy-to-Code Compliance Matrix

| Invariant | S-1 Conversation | S-3 Weaver dispatch | S-5 Image | S-6 Music | S-7 Video | S-8 Runtime bridge | Overall |
|-----------|-----------------|---------------------|-----------|-----------|-----------|--------------------|---------|
| I-1 No charge for incomplete | N/A (no settlement) | N/A (no settlement) | PASS (refunds on failure) | PASS (refunds on failed submission) | PASS (refunds on failed submission) | **FAIL** — `text ? 'success' : 'failed'` line 302, nonempty text = success, no completion receipt | FAIL |
| I-2 Free automatic reprint | N/A | N/A | N/A (sync, not async) | N/A (sync, not async) | N/A (async, reservation reused) | **FAIL** — no reprint/reservation logic | FAIL |
| I-3 Exactly-once settlement | N/A (no settlement) | N/A (no settlement) | PASS (idempotency key line 49) | PASS (idempotency key line 45) | PASS (idempotency key + job reservation line 70) | **FAIL** — no idempotency key on deduction line 247-250 | FAIL |
| I-4 Refunds ≤ original debit | N/A | N/A | **FAIL** — `refundCredits` unconditional line 74/82, no cap | **FAIL** — `refundCredits` unconditional line 72, no cap | **FAIL** — `refundCredits` unconditional line 115, no cap | N/A | FAIL |
| I-5 Price disclosed before execution | **FAIL** — check but no settlement; price not re-verified at settlement | **FAIL** — no pricing at all | PASS (cost known before `spendCreditsAtomic`) | PASS | PASS | **FAIL** — `defaultBilling` calculates but never enforces settlement | FAIL |
| I-6 Independent provider expenditure | N/A | N/A | N/A | N/A | N/A | **FAIL** — `estimatedCostUsd: billing.cost` line 228 uses credit cost as USD | FAIL |
| I-7 Fail-closed unverified ops | **FAIL** — check passes but no debit (billing bypass) | **FAIL** — provider calls with no credit check | PASS | PASS | PASS | **FAIL** — `waitUntil` deduct after response, non-atomic | FAIL |
| I-8 Attributable and auditable | **FAIL** — no transaction recorded | **FAIL** — no transaction recorded | PASS (spend + trackCreditsDeducted line 93) | PASS (line 78) | PASS (line 141) | **FAIL** — no durable reservation record | FAIL |

**Result: 0 of 8 invariants fully satisfied across all surfaces.**

---

## A4. Verified Defect Register

| ID | Severity | Defect | Location | Reproduction conditions |
|----|----------|--------|----------|------------------------|
| D-1 | P0 | Incomplete answers classified as completed | `lib/ucol/runtimeBridge.ts:302` (`text ? 'success' : 'failed'`) | Provider silently terminates stream; response truncated by token limit; diagnostic mistaken for answer; agentic returns without completion receipt |
| D-2 | P0 | Exactly-once billing not guaranteed | `lib/ucol/runtimeBridge.ts:247-250` (deduction call without idempotency key); no durable reservation before generation | Retry across separate HTTP requests for the same billable operation |
| D-3 | P0 | Refund inflation — credits created without spend | `lib/media/image.ts:74,82`; `lib/media/music.ts:72`; `lib/media/video.ts:115` | `refundCredits` called unconditionally after failed generation; unlimited-access customers (`bypass: true`) still receive refunds despite never spending |
| D-4 | P0 | Billing enforcement varies by endpoint | `app/api/conversation/route.ts:68-81` (checks, never debits); `app/api/weaver/dispatch/route.ts` (provider calls, no credit check); `app/api/analyze-upload/route.ts` (delegates to S-1, no settlement) | Conversation succeeds without debit; weaver dispatch executes provider calls free |
| D-5 | P0 | Kill switch fails open / disabled by default | `lib/budget/redisKillSwitch.ts:148-150` (enforcement off unless `ENABLE_LLM_BUDGET_ENFORCEMENT === "true"`); lines 153-158, 195-202 (Redis unavailable → allow through) | Redis down or flag unset → unlimited provider spend |
| D-6 | P0 | Unit inconsistency: credit cost treated as USD | `lib/ucol/runtimeBridge.ts:228` (`estimatedCostUsd: billing.cost`); `redisKillSwitch.ts` model pricing vs credit cost | Provider expenditure recorded in credit units, not actual dollars |
| D-7 | P0 | `deductCredits` allows negative balance | `lib/credits.ts:46-47` ("RPC doesn't currently prevent negative") | Concurrent requests bypass app-level balance check |
| D-8 | P1 | Pricing doc vs implementation mismatch | `BILLING.md` vs `lib/credits.ts:4-11`; image 3 vs 10, video 25 vs 50, code 5 vs 2 | Customer sees wrong expected cost |
| D-9 | P1 | Starter pack blurb arithmetic wrong | `lib/subscription/packs.ts:37` ("~250 chats or 5 images" but 250 credits/10 = 25 images) | Marketing material misstates purchasing power |
| D-10 | P1 | No token-to-credit reconciliation | `lib/security/budgetGuard.ts` (separate token budget) vs `lib/credits.ts` (credit ledger) — two independent systems | Customer can exhaust token budget with credits remaining, or vice versa |

---

## A5. Database and Ledger Architecture Proposal

Three ledgers, all on Supabase (existing `supporter_credits` + `credit_transactions` pattern extended):

### 5.1 Customer credit ledger (existing, extend)

| Table | Purpose |
|-------|---------|
| `supporter_credits` | Current balance per user (exists) |
| `credit_transactions` | Ledger: spend, purchase, refund, reservation, release (exists; add `operation_id`, `reservation_id`, `completion_receipt_id`, `provider_receipt_id`) |
| `credit_reservations` | **NEW** — durable pre-execution reservations (operation_id, user_id, amount, status: pending/settled/released/expired, created_at, expires_at, idempotency_key) |

### 5.2 Provider expenditure ledger (NEW)

| Table | Purpose |
|-------|---------|
| `provider_expenditure` | Authoritative receipts per attempt (operation_id, user_id, provider, model, input_tokens, output_tokens, actual_cost_usd, status: succeeded/failed, receipt_id, created_at) |

### 5.3 Computational budget ledger (NEW, extends redisKillSwitch)

| Table | Purpose |
|-------|---------|
| `compute_budgets` | Per-user spend caps, retry ceilings, execution limits (user_id, cap_usd, spent_usd, reset_at, enforcement_enabled) |

**Settlement flow (transactional):**
1. Reserve credits → insert `credit_reservations` (pending)
2. Execute provider → record `provider_expenditure` (regardless of outcome)
3. Verify completion receipt → if complete: settle (move reservation to settled, deduct balance once); if failed: release (delete reservation, 0 charged)
4. All steps in one DB transaction or saga with compensating release on failure

---

## A6. Regression Testing and Production Qualification Plan

| Test | Scenario | Expected customer debit | Pass criterion |
|------|----------|------------------------|----------------|
| R-1 | Successful response | Authorized price, once | Single `credit_transactions.USAGE` row, balance reduced by price |
| R-2 | Interrupted response | 0 credits | Reservation released, no settlement row |
| R-3 | Successful automatic reprint | Authorized price, once | Original reservation reused; no second debit row |
| R-4 | Exhausted recovery attempts | 0 credits | Reservation released, no settlement |
| R-5 | Duplicate HTTP request | No additional debit | Idempotency key returns cached result, no new transaction |
| R-6 | User cancellation before completion | 0 credits | Reservation released |
| R-7 | Failed generation, no original debit | No refund | `refundCredits` not called when `spendResult.success` false |
| R-8 | Insufficient balance | No paid execution | 402 before provider call |
| R-9 | Kill switch unavailable | Fail closed | Request denied when enforcement flag on and Redis unreachable |
| R-10 | Concurrent duplicate requests | Single debit | Both requests serialize on idempotency key; one debit row |

**Production qualification gate (Phase H):** All R-1 through R-10 pass against a staging database with real provider mocks, plus failure injection (provider mid-stream termination, Redis outage, DB write failure, duplicate concurrent requests).

PR #620 CI green (run 51231826906) is necessary but not sufficient — R-1 through R-10 must pass before any release consideration.

---

## A7. Outstanding Policy Decisions (owner approval required)

| Decision | Question | Phase |
|----------|----------|-------|
| Premium | Which capabilities and quantities are included vs charged through credits? | E |
| BYOK | When customers supply their own API keys, is there a separate Weaver orchestration charge? | E |
| Asynchronous generation | How are credits handled when an image/video/music provider accepts a job but fails to deliver? | E |

No prices or subscription entitlements are changed in Phase A.

---

## A8. Constraints Observed

- PR #620: not merged, not touched. CI green but production-qualification pending.
- No production settings or customer balances modified.
- No pricing or subscription entitlement changes.
- No weakening of authorization or tenant isolation.
- Phase A is read-only assessment and policy drafting; implementation begins at Phase B.
