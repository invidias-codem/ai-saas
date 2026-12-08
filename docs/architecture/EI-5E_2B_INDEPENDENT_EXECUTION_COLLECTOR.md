# EI-5E.2b.0 — Independent execution collection components

Disposition: isolated implementation, not independently qualified. No operational collector or trusted signer deployed.

## Provider identity

The read-only collector requests the exact GitHub Actions workflow run attempt and its attempt-scoped job list. The independently pinned target includes repository numeric ID and name, candidate SHA, workflow ID, run ID, attempt and job ID. Reject mismatches, duplicate identities, unfinished jobs/steps, unknown conclusions, malformed responses and truncated pagination. HTTPS origin is fixed to api.github.com; redirects are denied; response body is limited to 2 MiB and each request uses a 15-second deadline. Tokens are protected-host inputs and must never be supplied to candidate code. No credential enrollment or network request from CI tests.

Runner labels are returned as labels, never inferred into a verified runtime environment. GitHub job metadata does not prove actual command arguments, feature activation, individual test execution or independent signer custody. This collector intentionally does not emit a complete ProviderJob accepted by EI-5E.2a.

Provider API references:
- https://docs.github.com/en/rest/actions/workflow-runs
- https://docs.github.com/en/rest/actions/workflow-jobs
- https://docs.github.com/en/rest/actions/artifacts

## Real execution capture

The fixed-fixture observer launches only hardcoded trusted Node probes on Linux/macOS, using the host Node executable, no shell, empty environment, ignored stdin and a temporary working directory. Capture real exit status, signal, wall/monotonic timing, output byte counts, and complete stdout hash. Timeout, signal, output overflow and spawn failure cannot establish success. Incomplete output has no claimed complete digest. No arbitrary input command, candidate code, signing key or application credential is supplied.

This is deliberately not a sandbox or an independent production execution environment. Same-user processes, filesystem/network access, binary integrity, resource limits and containment of untrusted descendants require a separately qualified runtime. The fixtures do not spawn descendants. The output limit is 64 KiB, timeout 25–10000 ms. No test result is inferred from subprocess success or free-form output.

## Artifact boundary

The stream reader checks declarations before consuming bytes, rejects duplicate IDs, enforces 64 artifacts, 32 MiB aggregate, declared byte counts, bounded chunk count and SHA-256 content. It does not fetch a remote URL or extract archives. Sources must already be independently acquired with verified provenance, deadline and cancellation guarantees. GitHub artifact metadata includes workflow-run information but does not alone establish exact job and attempt provenance. Require a protected upload record binding repository/run/attempt/job, artifact ID, digest and byte size; verify this against independently acquired provider metadata and bytes before acceptance. Download redirect handling, archive format, extraction and upload provenance remain unimplemented. No real artifact download is claimed.

## Remaining EI-5E.2b gates

1. Exact-attempt provider API execution from a protected read-only collector with authenticated credentials; test real data and rerun mismatch.
2. Independent runner isolation (no candidate access to collector/signing credentials, immutable harness, bounded subprocess tree, runtime identity and feature observations). Capture actual process exit status and independently monitored test reports with command/test identity, including failed/skipped/missing results. Candidate-controlled stdout or self-issued reports cannot prove tests.
3. Protected artifact upload record and bounded provider acquisition, exact job/attempt association, byte verification and cancellation; establish source/format of artifact digests.
4. Independently governed collector and signer; combine the collected structured observations with the EI-5E.2a verifier using externally pinned policy and registry. Negative real execution qualification and independent review.
5. EI-5E.3 durable replay and registry checkpoint enforcement before any decision-plane integration.

The current tests use mocked provider HTTP responses, actual trusted fixture subprocesses when run on POSIX, and synthetic artifact streams. Passing these does not qualify real provider collection, report provenance, untrusted execution isolation or artifact acquisition. No release, receipt, signing authority, production activation or training gate changes. Existing Supabase eval credential blocker remains separate.
