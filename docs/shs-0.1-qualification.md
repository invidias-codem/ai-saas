# SHS-0.1 qualification

Status: draft; implementation readiness and runtime qualification are reported separately.

## Pre-edit evidence

- Source: `feat/ei-5a-engineering-evidence` at `5fe7ae56`; the source branch was not modified.
- Split: `feat/shs-0-session-handoff` created from `origin/main` at `4a151797`.
- `pnpm jest lib/context/handoff/__tests__/handoff.test.ts --runInBand`: 1 suite, 11 tests passed after converting Vitest imports/options to Jest.
- `pnpm jest lib/llm/routing/fallbackRouter.abort.test.ts __tests__/contracts/stream-lifecycle.contract.test.ts lib/__tests__/conversation-routing.test.ts --runInBand`: 3 suites, 28 tests passed.
- The untracked `packages/ucol-node/dist/` directory predates this slice and is not included.

## Actual execution and authority boundaries

- The API routes authenticate the user. `app/api/chat/route.ts` resolves runtime/workspace context and supplies `userId`, `workspaceId`, `conversationId`, and `requestId` to the conversation engine. `app/api/conversation/route.ts` authenticates but does not supply a conversation or request ID.
- `lib/ucol/routing/providerResolver.ts` owns initial provider selection. `fallbackRouter.ts` owns fallback order and circuit state. SHS must not select providers.
- `conversationEngine.ts` owns the request-local canonical message history. The API/database layers own persisted conversation state. SHS checkpoints are derived recovery state, not the conversation system of record.
- Agentic execution does not pass through `fallbackRouter.ts`: `conversationEngine.ts` calls `runNimReactLoop` or `runReActLoop`. Those loops call `ToolRegistry.executeTool`.
- `ToolRegistry.executeTool` (`lib/agents/core/registry.ts:96-230`) is the execution/authorization boundary: org context firewall, role checks, approval gates, schema validation, sandbox dispatch, and audit emission. `reactLoop.ts:158-240` and `nimReactLoop.ts:144-212` own trajectory observations. `durableApprovalStore.ts` owns paused approval state. SHS has no authoritative execution-receipt interface and must not replay tools.
- The non-agentic fallback path has no tool execution loop. Its provider messages can be continued without replaying tools; pending-operation records in SHS are informational and remain manual-reconciliation-only.

## Lifecycle ownership

- Session identity: API/conversation engine (`conversationId`, otherwise request-scoped identity). SHS validates and stores it; it does not mint authorization identity.
- User/workspace identity: authenticated API/runtime context. SHS only compares persisted scope against that trusted scope.
- Conversation state: conversation engine and existing persistence routes. SHS stores a bounded derived checkpoint.
- Provider selection: provider resolver and fallback router.
- Pending tool operations: `ToolRegistry` and agent loops own execution. SHS may record derived pending state but cannot authorize or resume it.
- Completed execution receipts: agent trajectories and existing audit/durable-approval stores. SHS does not claim those stores as SHS receipts.
- Checkpoint revisions: SHS store, using optimistic revision checks under a local filesystem lock.
- Recovery eligibility: trusted caller scope plus valid checkpoint integrity. Pending/uncertain operations require manual reconciliation; there is no automatic SHS tool replay.

## Pre-edit findings and bounded corrections

### SHS-F01 — Critical — replacement executes before handoff

- Observed: `fallbackRouter.ts:331-352` awaits replacement output; only at `:371-394` does it call `onModelSwitch`.
- Invariant: checkpoint, scope validation, and bounded resume context precede replacement provider initialization/execution.
- Correction: prepare the handoff before `generateStream` on every fallback hop.

### SHS-F02 — High — generated resume context is unused

- Observed: `fallbackRouter.ts:375-391` logs handoff metadata and discards `resumePrompt`.
- Invariant: the replacement provider consumes the generated context without duplicate user messages.
- Correction: append one bounded, explicitly untrusted handoff block to that hop's trusted system instruction; keep the canonical message array unchanged and never accumulate prior-hop prompt blocks.

### SHS-F03 — Critical — checkpoint failure is explicitly non-blocking

- Observed: `fallbackRouter.ts:392-394` catches persistence errors and continues; `lifecycle.ts:165-169` returns null on handoff-write failure.
- Invariant: failed persistence or integrity checks block SHS-qualified replacement.
- Correction: throw a typed handoff-preparation error; do not execute that replacement hop.

### SHS-F04 — Critical — process-global session is not tenant-safe

- Observed: `lifecycle.ts:34,51,76` stores one mutable `activeSession` for every caller.
- Invariant: concurrent requests cannot replace each other's execution scope.
- Correction: allow explicit request-local session state for router use; retain the singleton only for the existing local lifecycle API, not concurrent web requests.

### SHS-F05 — Critical — no user scope and unsafe session-path normalization

- Observed: `contracts.ts:24-48` has workspace but no user; `seedStore.ts:11-13` replaces invalid characters, causing aliases rather than rejecting traversal; reads at `:61-65,140-176` have no tenant check.
- Invariant: exact session IDs and trusted user/workspace scope are required; cross-tenant reads fail closed.
- Correction: persist `userId`, validate strict session IDs, reject symlinks, and enforce scope on checkpoint/event/handoff reads and recovery.

### SHS-F06 — High — corruption is swallowed or only warned about

- Observed: `seedStore.ts:61-65,140-144` converts parse failures to empty state; `lifecycle.ts:47-50,212-213` continues after integrity failure.
- Invariant: corrupt or schema-invalid state is not recovery-eligible and is never silently overwritten.
- Correction: validate schema and JSONL, throw on corrupt reads, and refuse initialization/recovery/checkpoint writes over corrupt state.

### SHS-F07 — High — revisions are not compare-and-swap and have two-file crash state

- Observed: `seedStore.ts:79-99` trusts a mutable `.revision` file, accepts caller-selected revisions, then writes checkpoint and revision separately.
- Invariant: revisions increase monotonically; stale writers fail; readers see one authoritative checkpoint revision.
- Correction: read the existing checkpoint under the lock, require its exact revision for updates, increment it, and atomically rename one authoritative checkpoint file. Legacy `.revision` is not authoritative.

### SHS-F08 — High — locks do not recover and release lacks ownership

- Observed: `seedStore.ts:38-58` waits forever on a crash-left lock until timeout and can unlink another owner's lock.
- Invariant: local stale locks recover safely; release only removes the lock owned by this acquisition.
- Correction: use unique ownership tokens, dead-PID/stale-age recovery, compare-before-unlink, and symlink rejection. This is a local filesystem lock, not a distributed lock.

### SHS-F09 — High — failed writes corrupt in-memory state and hook failures are ignored

- Observed: `lifecycle.ts:95-98` mutates before persistence; `:101-142` ignores checkpoint/event failures.
- Invariant: memory changes only after successful persistence; failed lifecycle persistence reaches the caller.
- Correction: copy-on-write checkpoint updates and check every store result.

### SHS-F10 — High — completed/uncertain operations are not reconciled safely

- Observed: `resumeContext.ts:106-133` returns completed operations as pending; recovery at `lifecycle.ts:207-219` leaves active PENDING operations unchanged.
- Invariant: completed receipts are not replay candidates; interrupted or transition-active non-idempotent operations become UNKNOWN and require manual reconciliation.
- Correction: deduplicate by operation ID, reconcile all tool events, exclude completed/failed operations from pending resume entries, and mark unresolved transition operations UNKNOWN. No automatic replay is added.

### SHS-F11 — High — secrets can enter checkpoints and generated markdown

- Observed: `seedGenerator.ts:59-130` renders raw fields/events/messages; `seedStore.ts` persists raw arguments/results.
- Invariant: common credentials are excluded at both persistence and generation boundaries.
- Correction: reuse `lib/security/pii.ts` (`scrubText`/`scrubObject`) plus sensitive-key redaction while preserving session identity and commit/evidence identifiers.

### SHS-F12 — Medium — bounds are incomplete

- Observed: checkpoint/event files have no byte caps; `seedGenerator.ts:20-26` can exceed the requested token budget by appending a suffix.
- Invariant: checkpoint, event, handoff, and replacement context sizes are bounded without destroying the previous valid checkpoint.
- Correction: enforce byte caps before writes/reads and make truncation budget-inclusive.

### SHS-F13 — Critical — shell compaction discards context after failure and recurses

- Observed: `orchestrator.sh:161-164` ignores compaction failure then calls destructive `flush_context`; `:330-346` calls `lattice_prompt`, which can re-enter compaction; `:85-94` overwrites the summary.
- Invariant: checkpoint/handoff success precedes destructive compaction; no recursive prompt or duplicate handoff; existing thresholds remain unchanged.
- Correction: invoke the existing SHS lifecycle through the installed `tsx` runtime, make flush conditional on success, remove the recursive LLM summarization path, and deduplicate by context digest.

### SHS-F14 — High — no authoritative SHS/tool-receipt seam exists

- Observed: `ToolRegistry` and agent loops do not call SHS; fallbackRouter serves only the non-agentic path.
- Invariant: only authoritative, eligible operations resume.
- Correction for SHS-0.1: do not invent a parallel receipt protocol or automatic replay. Qualify non-agentic provider continuation and local SHS pending-state accounting only. Agentic receipt integration remains a blocker.

## Atomicity versus durability

The planned temp-file-plus-rename tests establish atomic visibility and local lock behavior on the test filesystem. They do not establish power-loss durability, cross-process durability after machine failure, distributed locking, or Vercel/serverless persistence. No distributed persistence is introduced under SHS-0.1.

## Remaining qualification boundaries

- Production fallback requires a stable trusted session identity. Request-scoped fallback checkpoints are useful within one transition but are not discoverable for later process recovery when no `conversationId` exists.
- Serverless deployment durability remains unqualified until a supported persistent store and deployment-runtime proof exist. Local filesystem success is not production durability.
- Agentic provider transitions and execution-receipt reconciliation remain unqualified because they do not traverse fallbackRouter and no SHS/ToolRegistry receipt contract exists.
- No exactly-once execution claim is made. Completed operations are excluded from resume candidates and uncertain operations are manual-only.

## Independent review disposition — BLOCKED

The independent SHS-0.1 reviewer returned `passed=false`. The branch must not be committed, published, merged or described as approved in its current state.

Findings retained for the next bounded correction cycle:

- **Critical/local filesystem:** leaf-only symlink checks do not establish safe ancestor traversal; event append also has a check/open race. A verified no-follow directory/openat boundary or an explicit runtime limitation is required. Local filesystem tests alone do not close this finding.
- **High/concurrency:** stale-lock compare-then-unlink can delete a replacement lock. Recovery needs an atomic lock-directory ownership transition with a contested-recovery test.
- **High/compaction:** deduplication must require an exact context digest, checkpoint revision and persisted compaction-completion event/handoff metadata. A digest alone cannot certify a retry for destructive flush.
- **High/context bounds:** the final formatted provider prompt, not only handoff markdown, needs a hard token/byte bound that preserves continuation rules.
- **Fixed in the uncommitted working tree after the reviewed snapshot:** circuit-open primary hops now set replacement state and prepare handoff before every non-primary provider. The generic SHS policy text is also excluded from the provider-facing authority channel, and scoped reads are required. These fixes still require the full regression/review cycle.

Suggested reviewer cases are accepted: circuit-open primary, contested stale-lock recovery, stale-handoff compaction retry, base/ancestor symlink substitution, and final prompt token limits. SHS-0.1 remains **UNQUALIFIED** until each blocking finding has deterministic evidence and independent re-review passes.
