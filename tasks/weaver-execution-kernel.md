# Weaver Execution Kernel Epic (WEK-01)

**Status**: IN PROGRESS — Phase A implementation ready for review  
**Goal**: Decouple Weaver's computation from a browser connection without bypassing UCOL, authorization or billing.

## Overview

Weaver must reliably complete admitted work across disconnects, provider failures, queue retries and device changes. Build on the existing conversation continuity C0 contracts and isolate each increment for human review; never introduce a second authoritative execution or settlement path.

---

## Phase A — Execution ownership contract

**Requirements**:
- Given a durable admission, should bind a single stable dispatch key and reject conflicting replays.
- Given an unknown queue outcome, should reconcile rather than start an inline copy.
- Given overlapping worker attempts, should deny stale revision, attempt fence, control generation and expired lease.
- Given an interrupted worker, should require reconciled recovery evidence before reclaim.
- Given a completed or paused run, should cease worker authority through existing cursor rules.

---

## Phase B — Atomic admission and dispatch outbox

**Requirements**:
- Given an authorized owner and a stable client request key, should atomically bind admitted intent, existing billing reservation/settlement contract, run identity and outbox intent.
- Given replay or ambiguous dispatch, should reattach to the original run or surface a visible reconciliation state.
- Given competing transactions, should permit only one authoritative outbox claim and reject stale writes.
- Given disposable database qualification, should show RLS isolation, atomic event append, lost-ack recovery and rollback.

---

## Phase C — One worker runtime

**Requirements**:
- Given a qualified queue receipt and active fenced claim, should execute the same provider and tool policy as the authorized UCOL plan.
- Given a worker crash, provider error or uncertain tool mutation, should reconcile durable evidence before retry.
- Given a fully persisted terminal result, should settle the logical request once; incomplete output must not charge the customer.

---

## Phase D — Response relay and execution lanes

**Requirements**:
- Given a client disconnect or device change, should attach to the same run, replay committed progress from a cursor and never resubmit inference.
- Given qualified candidate models and observed performance evidence, should distinguish interactive, cognitive and autonomous execution without weakening permissions, cost controls or response quality.
- Given partial output or a failed run, should expose actionable progress and honest terminal state.

---

## Phase E — Live release qualification

**Requirements**:
- Given isolated staging with real provider and queue infrastructure, should measure latency, completion, cost, duplicate-effect denial, worker loss and cross-tenant denial.
- Given regression or unavailable evidence, should keep production integration off and preserve independently qualified legacy behavior.
