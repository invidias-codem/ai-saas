# Weaver Execution Kernel — WEK-01

Status: Phase A policy implementation only. Baseline main `ad6a4f5eb6e0bc9e51bfc3a4509a2b439e13b6cd`. No production execution path, environment variable, migration, billing logic or provider is changed. This is an extension of [conversation continuity C0–C5](conversation-continuity-and-generation-coordinator.md) and [AP0 failure model](AP0_FAILURE_MODEL.md), not another run store or authorization plane.

## Incident and direction

The December 23 production requests reached NVIDIA NIM with HTTP 200 and first-token delays of 30.7–38.9 seconds. One ended at the 240-second deadline; the other completed at approximately 205 seconds. The normal conversation path runs inference inline; the agentic path can best-effort dispatch a second copy alongside inline execution. The worker currently invokes a different ReAct provider path. A longer timeout cannot fix ownership, latency or client continuity.

UCOL chooses the plan; the Decision Plane authorizes it; the kernel owns execution policy; a scheduler such as Trigger.dev transports durable work; Supabase holds the authoritative admission, event journal, claims and result references. Existing billing policy remains independently authoritative. The kernel does not inspect private knowledge, grant tools, choose provider prices or replace the Decision Plane.

## Phase A: dispatch and worker policy

Implementation: `lib/ucol/continuity/executionKernel.ts`, extending the existing `RunCursor` and `transitionRun` without changing C0 semantics.

| Boundary | Contract |
|---|---|
| Admission | An already-authorized, owner-scoped row binds run ID, owner, workspace, conversation, request key and canonical server-computed intent digest. The existing database unique request-key constraint is reused; no digest computation or credit reservation is performed here. Conflicting scoped replays fail closed. |
| Dispatch | Derive `conversation-turn:<runId>`. Commit ready → uncertain before network access. Only the holder of that durable CAS may send. An uncertain outcome requires reconciliation, never inline execution or blind resend. |
| Receipt | Bind one verified scheduler execution ID. Exact repeat receipt is harmless; conflicting IDs are denied. An authenticated worker may prove acceptance before the gateway receives an acknowledgment. |
| Worker claim | Each invocation receives a fresh attempt identity and increasing attempt fence, separate from C0 control generation. Acquire only under acknowledged dispatch and a fresh revision. Reject overlapping lease, mismatched execution ID and expired proof. |
| Recovery | After expiry, a new attempt requires a trusted reconciliation evidence reference; old fences cannot update the run. Until actual reconciliation is implemented/qualified, the adapter must refuse recovery. |
| Output | Reuse existing cursor ordering and approval generation. Require an explicitly persisted result reference before completion. Release the lease when paused or terminal. |

The policy returns proposed immutable state. It performs **no I/O**. The repository must later enforce the compare-and-swap with a real transactional database writer. Treat a lost CAS as a reload, not a successful write. The separate row revision tracks dispatch plus lease changes; the existing cursor sequence tracks only committed run events. The worker must derive identity from the authoritative admission, not payload fields; verify approval, budget, checkpoint and effect receipts in their owning services. References are opaque identifiers, not proof merely because present.

A renewable 60-second maximum lease is an initial policy bound, not a production inference timeout or SLA. It requires a trusted database clock, an appropriate heartbeat cadence, atomic renewal, and worker-cancellation qualification. Fencing protects durable state; it does not undo provider execution or make arbitrary external effects exactly-once.

## Dependency order and activation gates

1. **B — database/admission:** Extend existing `conversation_runs` in additive, reversible migration; add request digest, dispatch state, revision, attempt fence/lease and transactional outbox (or equivalent explicit persisted dispatch intent). Use restricted RPCs, CAS and atomic cursor event append. Do not create duplicate run tables or customer ledgers. Bind one scheduler execution ID to at most one run. Verify owner/workspace/conversation, server authorization and credit reservation with the authoritative settlement policy; fail closed on unavailable evidence. Replay by original request key; different intent returns conflict. Prove with a disposable PostgreSQL database, two simultaneous transactions, RLS, lost-ack/reconciliation tests and rollback. No production migration.
2. **C — runtime adapter:** Implement the queue dispatcher with stable idempotency key, observable acknowledgment, bounded retry/reconciliation and verified queue context. Implement `conversation-turn` worker backed by the same authorized provider/tool executor as the current foreground path; do not reuse a mismatched Vertex loop for a NIM plan. Fence every durable commit and reauthorize external mutations. Reconcile uncertain provider effects rather than blindly retry. Bind billing and terminal response to one logical run; keep provider expenditure separate.
3. **D — relay and routing:** Return admitted run ID promptly; stream/relay events independently of the worker and support cursor polling on iOS/desktop. Batch output checkpoints, not individual database rows per token; store protected content references, not prompts, secrets or reasoning traces in the journal. Distinguish first meaningful user-visible output from provider reasoning deltas. Qualify interactive model candidates with actual p50/p95 latency, quality, cost and failure rates before selecting; UCOL maintains capability/authorization eligibility and independently scores latency, expenditure and failure risk. The admission/relay overhead must be measured before broad rollout.
4. **E — release:** fault-inject lost acknowledgments, duplicate queue delivery, two concurrent claims, worker kill, browser closure, reconnect, provider outage, revocation, approval interruption and failed/partial settlement. Prove tenant denial, no duplicate authoritative execution or charge, no blind external mutations, complete trace correlation and recovery of the exact same run. Keep `ENABLE_CONVERSATION_CONTINUITY` off until live qualification and explicit owner approval. No automatic merge.

Do not claim this phase provides durable production execution, guarantees exactly-once inference, fixes the observed latency or validates a live Trigger.dev deployment. The proposed contract is intentionally conservative: if an unknown queue outcome cannot be resolved, the run waits for operator/reconciler action rather than silently duplicating work.

## Verification evidence

Phase A tests are colocated with the policy and Jest-compatible (Node strict assertions with test globals). Executed in a dependency-free scratch environment using Node 24's TypeScript stripping and a temporary test-global/relative-import loader; this exercises the exact source and test assertions, not the full repository Jest/TypeScript or CodeQL pipeline. The full repository checks must run on the draft PR before review. No model calls, queue submissions, database writes or customer credit changes were made.

Local results: 17/17 assertions passed. Five targeted guard-removal mutations (revision CAS precheck, uncertain-dispatch resend, attempt fence, expiry, recovery evidence) each caused at least one assertion to fail; original bytes were restored and the suite reran successfully. These are in-process contract checks, not concurrent database tests.
