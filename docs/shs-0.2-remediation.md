# SHS-0.2 — security remediation evidence

Disposition: **SHS-0.1 remains FAILED / UNQUALIFIED and unpublished.** This document records remediation evidence only. SHS-0.3 independent review of the exact candidate commit is still required before any qualification or publication decision.

## Finding-to-remediation map

### SHS-0.2A — locking and revision integrity

- Root cause: the file lock used compare-then-unlink during stale recovery, allowing one recovering process to delete another process’s newly acquired lock. Revision checks and lock ownership could therefore be bypassed.
- Remediation: `.lock` is a container of unique PID+UUID contender directories. A contender creates its `active` marker only after deterministic election and re-verification. Release removes only its own contender; crash recovery removes only dead contenders, never a shared replacement lock or recovery guard. Checkpoint compare-and-swap remains under the active contender and the checkpoint file is the sole revision authority.
- Adversarial evidence: two real `tsx` processes and an eight-way same-process probe produce one CAS winner with no residual contenders. Concurrent dead cleanup is idempotent. Injected reconfirmation and persistent release-removal failures clean or quarantine the caller’s contender and allow the next write. Old/live-PID locks are not stolen, and residual recovery files cannot strand later writes.

### SHS-0.2B — filesystem security

- Root cause: leaf-only `lstat` checks ignored symlinked base/ancestor paths and check/open replacement races.
- Remediation: strict session IDs; required user/workspace scope; ancestor symlink rejection; owner/group/other-write checks on managed directories; `O_NOFOLLOW` opens; regular-file checks; parent/file device+inode verification around open and rename; safe atomic lock-directory ownership transitions. Windows fails closed as unsupported by this POSIX boundary.
- Adversarial evidence: traversal, checkpoint symlink, base symlink, ancestor symlink and event-target symlink cases reject without writing outside the configured root. Cross-user/workspace recovery is denied. All fixtures use canonical temporary paths.
- Qualification limit: Node has no installed native `openat`/`openat2` helper. This is not a `RESOLVE_BENEATH` kernel sandbox. The evidence covers the tested attacks, while an adversary with unrestricted same-UID mutation of all ancestors remains outside the qualified guarantee. The store requires a POSIX, owned, non-group/other-writable root. Independent review must decide whether this explicit runtime boundary is acceptable; no broader filesystem claim is made.

### SHS-0.2C — compaction integrity and continuity

- Root cause: deduplication trusted a context digest and any existing `HANDOFF.md`, while `readHandoff()` fabricated current metadata. An older handoff could certify a destructive flush after checkpoint changes.
- Remediation: handoff metadata is parsed from the persisted Markdown header and validated for trigger, timestamp and safe revision. Deduplication now requires an exact context digest, current checkpoint revision, a persisted compaction-completion event, and matching `CONTEXT_COMPACTION` handoff metadata. Summaries contain metadata only, not a second handoff copy. Structured objectives, unresolved tasks, verification evidence and pending operations remain in the same checkpoint.
- Adversarial evidence: a stale valid handoff plus a newer unresolved checkpoint obligation forces regeneration. Repeated identical compaction is deduplicated only while revision/event/handoff all match. Checkpoint failure and recursive compaction preserve the original context.

### SHS-0.2D — final prompt bounds and authority

- Root cause: the 2,000-token limit applied only to seed Markdown, not the final provider prompt. Generic SHS policy text could also enter the provider’s authority channel.
- Remediation: final `resumePrompt` and provider-facing `providerResumePrompt` are capped at 10,000 UTF-8 bytes after serialization. Truncation preserves continuation rules; pending tasks and evidence are individually bounded. Provider-facing context excludes SHS governing/authorization policy text and marks handoff data untrusted. Trusted scope comes only from the authenticated caller.
- Adversarial evidence: multibyte oversized task content remains within the byte cap and retains continuation rules. Provider context excludes `GOVERNING INSTRUCTIONS` and `AUTHORIZATION POLICY`. Malicious handoff text cannot change returned authorization or workspace scope.

### SHS-0.2E — circuit skip and lifecycle regression

- Root cause: a circuit-open primary continued without setting replacement state, allowing fallback execution without handoff or switch evidence.
- Remediation: circuit skips now record replacement state and every non-primary hop persists handoff before replacement construction/execution. Original error objects, including status-only 429, drive provider-failure classification. Preparation failures do not trip the replacement provider circuit.
- Adversarial evidence: the primary generator is never called, handoff exists before fallback construction, fallback executes once, and `switched=true`. Consecutive failures keep canonical messages unchanged and emit distinct `PROVIDER_FAILURE` / `RATE_LIMIT` events.

## Executed evidence

- Targeted SHS suites with `--detectOpenHandles`: **4 suites, 53 tests passed**.
- Full Jest with `--forceExit`: **197 suites, 1897 tests passed; 20 suites / 156 tests skipped**. Force-exit is required by existing post-test open handles and is not used to suppress a failure.
- `pnpm typecheck`: pass.
- `bash -n lib/cli/orchestrator.sh`: pass.
- `pnpm build`: pass. Existing Go toolchain absence is tolerated by the repository’s pre-existing harness build wrapper; Next.js compilation, TypeScript and static generation pass.
- Original SHS scenarios remain present alongside the adversarial additions.

## Second independent review follow-up

Commit `fbb479faef61465ea286f9ffa6b837e0aea1b4b2` failed SHS-0.3 review on three additional findings. The new remediation:

- Rejects initial checkpoint creation when residual session state exists, preventing session-ID reuse from re-scoping orphaned events or handoffs. The adversarial probe deletes only the checkpoint and verifies that another tenant cannot initialize or read the prior evidence.
- Replaces shared recovery guards with unique contender directories. Same-process contention, cross-process stale recovery and repeated writes after a residual recovery file are covered.
- Applies the 10,000-byte cap to the exact post-concatenation `generateStream` system instruction. Trusted base instructions remain verbatim; handoff context uses the remaining budget and oversized trusted bases fail closed. Multibyte input and continuation-rule preservation are asserted at the provider call.

The second review’s POSIX/no-`openat` limitation was accepted within the documented narrow local-only threat model. These corrections still require another exact-commit independent review and do not change the UNQUALIFIED disposition.

The third review at `4c704e4b9f86629145db87b761efa2692d88d3e5` rejected cleanup failure paths. Dead-contender removal now tolerates concurrent `ENOENT`; every acquisition exception attempts caller cleanup; release retries recursive removal and otherwise atomically quarantines the contender under `.released-*` for later cleanup. Eight-way dead cleanup, injected reconfirmation failure and persistent release-removal failure all verify forward progress and no live stranded lock. Publication remains held pending exact-commit re-review.

The fourth review at `97875fce62403740d3912381f64a7d070fc90f99` reproduced overlapping active ownership from stale election snapshots. Active-list returns are removed; entry now requires a reconfirmation with exactly one active marker owned by the caller, and every ambiguity withdraws the marker. A barrier-controlled regression forces the later contender’s sole-self snapshot and the earlier contender’s two-active snapshot, then verifies exactly one revision-2 success and no lost update. Qualification remains pending independent review.

## Qualification decision

Implementation and test execution do not establish SHS-0.3 qualification. The exact candidate commit must receive independent security review, including the POSIX/same-UID limitation and every adversarial result. No PR, merge, production activation or exactly-once claim is permitted by this document.
