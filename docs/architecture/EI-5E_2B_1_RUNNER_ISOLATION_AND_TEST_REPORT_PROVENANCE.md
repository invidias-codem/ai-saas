# EI-5E.2b.1 — Runner isolation and external test-report provenance

Disposition: isolated plan/oracle prototype only. No candidate code executed in a container, no provider provisioned, no live acceptance. EI-5E.2b.0 compiler failure repaired without inheriting parent process.env; exact-head hosted qualification pending.

## Trust model

Candidate image/process is untrusted. The external supervisor and test oracle are controlled independently of the candidate, and the signing service is separate from both. Protected controller pins repository numeric ID/name, commit, workflow/run/job/attempt, structured policy digest, immutable image manifest digest, independent harness digest, and fresh job/probe challenges. The controller must independently confirm the image is built from the claimed source and the pinned harness is actually running outside the candidate. IDs and digests are necessary bindings, not proof of provenance by themselves.

Only supervisor-observed exit status, signal, termination, output completeness, timing and captured stdout/stderr bytes feed the external oracle. Candidate stdout is data, not an attestation, even if it contains PASS or fabricated test reports. This v1 oracle handles exact expected output digests and exit zero for black-box probes, not arbitrary unit-test reports or proof of arbitrary internal behavior. Test cases and expected outputs must be independently defined; include held-out/negative probes before acceptance. No test-report parser supplied by candidate is trusted.

## Inert isolation plan

planIsolatedProbe builds Docker create argv for a fresh per-probe container with pinned local image digest, no implicit pull, network none, IPC none, nonroot UID/GID, read-only root, all capabilities dropped, no-new-privileges, fixed entrypoint, bounded CPU/RAM/PIDs/tmpfs, no host mount arguments and no shell. Probe arguments follow the image argument and cannot select engine flags. No subprocess or container launch occurs in this function. Timeout/output limits are policy for the external supervisor, not guarantees of docker create.

The plan requires additional independent host checks: dedicated ephemeral runner or VM, isolated rootless engine, no candidate access to engine socket, no image-declared volumes/secrets or unapproved healthcheck, pinned image/platform/config/source, verified seccomp and kernel policy, no privileged mounts/devices/host namespaces, verified cgroup limits, denied network and observer/signer access, and verified descendant termination and teardown. No candidate or PR job receives provider/signing credentials. Engine arguments alone cannot prove these invariants. Container isolation on a shared kernel is not equivalent to VM isolation; high-risk execution requires a separately qualified dedicated VM or stronger boundary. Do not launch the plan on a production host. Runtime adapter must independently validate the final created container configuration and image identity before start; attach bounded output capture before execution, enforce wall-clock deadline and terminate/remove all descendants/resources on any failure. Avoid executing image healthchecks or other unapproved commands.

## External oracle contract

A strict, separately pinned runner policy binds execution identity, structured policy, image and harness, resources, unique probe identities/challenges, argv and expected hashes. The external oracle accepts exactly one supervisor capture per required probe and distinct runtime instances, verifies per-probe bindings, chronology, output budget, complete process exit and actual stdout/stderr hashes. Nonzero exit or wrong bytes fails; timeout and incomplete/signal/overflow observations cannot pass. Unknown, duplicate, substituted, missing and malformed records deny derivation. The draft report digest commits policy pin, exact observations, outcome and captured byte hashes; retain the raw captures separately under protected custody.

deriveExternalOracleReport returns an unqualified draft with explicit provenanceQualified=false, isolationQualified=false, authorizationGranted=false. Its input must come from a protected supervisor; a caller can fabricate records in this prototype, so it cannot authenticate those inputs or prove actual execution. No signature, durable challenge consumption, protected report channel or mapping into accepted EI-5E.2a observations exists yet. The independent signer must revalidate current registry, policy and complete evidence before signing; future integration must cryptographically bind the external report digest into structured observations, not merely copy test outcome strings.

## Acceptance gates

1. Exact-head CI and executable synthetic fixtures, including prior collector regression and fixed subprocess-to-oracle capture.
2. Independent review of plan, policy pin, oracle, identity scopes, and failure behavior. Do not confuse synthetic fixture tests or mocked data with real container/provider isolation.
3. Dedicated disposable qualification runner approved separately: verify rootless engine and actual image/source, created configuration, egress and credential denial, candidate cannot mutate harness/reports, resource limits, descendant cleanup, fresh-instance identity, no residual data/resources. Include hostile synthetic fixtures (no real secrets), negative controls and independent observed evidence.
4. Protected observation transport and independently authenticated supervisor; immutable test harness, actual test inputs/results, exact process lifecycle, independently verified report digest, signature and artifact/run/job/attempt association. Exercise forged report, replay, cross-run and cross-job substitution.
5. EI-5E.3 durable atomic replay and registry checkpoint revalidation before any acceptance. EI-5E.4 Decision Plane integration remains locked.

No live provisioning, credential changes, deployment, merge, training authorization or production activation. Supabase evaluation credential failure remains an independent blocker. EI-5E.2b.1 is not operationally qualified until all relevant live negative tests pass.
