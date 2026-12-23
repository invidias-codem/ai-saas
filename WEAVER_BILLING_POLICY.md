# Weaver Billing Integrity Policy v1.0

**Status:** Proposed (Phase A — Policy and Implementation Reconciliation)
**Owner:** Lattice OS / Weaver billing workstream (LOCPC-03.2)
**Date:** 2026-12-23
**Scope:** All customer-facing paid execution surfaces in the ai-saas repository

---

## 1. Purpose

Establish a single, enforceable billing contract for Weaver so that it is
mathematically and transactionally defensible that Weaver:

1. Never charges a customer twice for one logical request.
2. Never charges a customer for an incomplete answer.
3. Never creates credits without a legitimate accounting event.

This policy replaces the independently managed per-endpoint billing behaviors
currently scattered across the codebase. Billing is treated as a foundational
subsystem of UCOL (Unified Context Orchestration Layer), not a collection of
endpoint behaviors.

---

## 2. Invariants (non-negotiable)

Every billable execution surface must satisfy all of the following:

| # | Invariant | Rationale |
|---|-----------|-----------|
| I-1 | **No charge for incomplete responses.** A customer is debited only when a response is verified complete via a completion receipt, not merely when text is produced. | Prevents charging for truncated, silently-terminated, or diagnostic responses. |
| I-2 | **Automatic reprinting incurs no additional customer charge.** Recovery of an interrupted response reuses the original reservation; no second debit. | Prevents double-charging across provider substitutions, browser refreshes, and connection interruptions. |
| I-3 | **Exactly-once settlement per logical request.** A single logical customer request produces at most one final debit, regardless of internal retries, HTTP retries, or provider substitutions. | Prevents duplicate billing across network retries. |
| I-4 | **Refunds cannot exceed the original debit.** A refund is issued only against a recorded, successful debit and is capped at that debit's amount. | Prevents credit inflation for customers who never spent (e.g., unlimited-access customers receiving refunds for failed generations). |
| I-5 | **Pricing disclosed before paid execution.** The customer knows the price or authorized spending limit before initiating a paid operation. Insufficient balance must be rejected before any provider execution. | Transparent pricing; no unauthorized paid execution. |
| I-6 | **Provider expenditure accounting independent of customer billing.** Provider expenses (actual token usage, API charges, unsuccessful attempts) are recorded from authoritative usage receipts, never derived from customer credit cost. Customer credits, actual dollar expenditures, and computational budgets are distinct quantities and are never interchangeable. | Prevents unit inconsistency and under/over-reporting of provider spend. |
| I-7 | **Unauthorized or unverified billing operations fail closed.** Missing idempotency keys, malformed counters, missing completion receipts, or unavailable persistence result in denial, not fallback. | Fail-closed billing; no silent bypass. |
| I-8 | **Every financial transaction attributable and auditable.** Every debit, reservation, release, and refund carries: operation ID, customer ID, timestamp, amount, type, idempotency key, and linked provider receipt ID. | Auditability and forensic traceability. |

---

## 3. Authoritative Billing Lifecycle

The canonical lifecycle for every paid operation:

```
Customer request
    │
    ▼
Stable operation ID (idempotency key, generated client-side, echoed server-side)
    │
    ▼
Authorize and reserve credits (durable reservation; no final debit yet)
    │
    ▼
UCOL executes request (provider call)
    │
    ▼
Record provider expenditure independently (authoritative receipt, including failed attempts)
    │
    ▼
Verify completion (completion receipt, not merely nonempty text)
    │
    ├────────────── Completed ──────────────┐
    │                                       │
    ▼                                       ▼
Persist answer                      Reprint answer
    │                                       │
    ▼                                       │
Settle credits once                   Bounded recovery attempts
    │                                       │
    │                                    Exhausted → Release reservation, 0 credits charged
    │                                       │
    └────────────── Interrupted ────────────┘
                         │
                         ▼
                  Release reservation, 0 credits charged
```

The same logical operation must survive browser refreshes, connection interruptions,
provider substitutions, and automatic reprinting.

---

## 4. Three Ledgers (architectural separation)

| Ledger | Responsibility |
|--------|---------------|
| **Customer credit ledger** | Reservations, settlements, releases, refunds, and balances. Customer-facing. |
| **Provider expenditure ledger** | Actual token usage, API expenses, unsuccessful attempts absorbed by the company, provider charges. Recorded from authoritative receipts. |
| **Computational budget ledger** | Execution limits, spending authorization, retry ceilings. |

**Example:** Weaver spends $0.04 on a failed response and $0.03 successfully reprinting it.
- Provider expenditure ledger: $0.07 recorded.
- Customer credit ledger: customer pays only the authorized credit price for the completed response.
- If both attempts fail: customer pays $0.

---

## 5. Pricing Contract (current, subject to Phase E centralization)

| Feature | Documented (BILLING.md) | Implemented (CREDIT_COSTS) | Status |
|---------|------------------------|---------------------------|--------|
| Standard conversation | 1 credit | 1 credit | Match |
| Agentic reasoning | — | 5 credits | Undocumented |
| Conversation with attachments | 5 credits | 5 credits | Match |
| Reasoning with attachments | 9 credits | 9 credits | Match |
| Code generation | 5 credits | 2 credits | Mismatch |
| Legacy image generation | 3 credits | 10 credits | Mismatch |
| Legacy music generation | 10 credits | 10 credits | Match |
| Legacy video generation | 25 credits | 50 credits | Mismatch |

Conversion: 50 credits per USD. Welcome allocation: 200 credits.
Starter pack blurb advertises "~250 chats or 5 images" but at 10 credits/image,
250 credits = 25 images. Pricing documentation and implementation are
inconsistent; a single authoritative pricing registry is required (Phase E).

---

## 6. Out of Scope for Phase A (pending owner decisions)

The following must be identified as pending decisions, not silently assumed:

- **Premium:** Which capabilities and quantities are included versus charged through credits?
- **BYOK:** When customers supply their own API keys, is there a separate Weaver orchestration charge?
- **Asynchronous generation:** How should credits be handled when an image, video, or music provider accepts a job but fails to deliver the artifact?

No pricing or subscription entitlement changes are made in Phase A.

---

## 7. Constraints (Phase A)

- Read-only assessment and policy drafting only.
- No production settings or customer balance changes.
- No pricing or subscription entitlement changes.
- No weakening of existing authorization or tenant isolation.
- PR #620 remains blocked from release until recovery behavior is properly qualified.
- CI passing alone does not establish production qualification.
