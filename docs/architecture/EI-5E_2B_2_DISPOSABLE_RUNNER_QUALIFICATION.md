# EI-5E.2b.2a — Disposable runner preflight and authenticated supervisor observations

Disposition: implementation-only qualification preparation. No live container run, protected supervisor deployment, key enrollment or gate transition. Previous aefe842b candidate CI: 2077 passed, 156 skipped; Supabase evaluation credential failure remains. Current exact-head CI pending.

## Corrections and pre-start boundary

Disable image-defined HEALTHCHECK in the inert create plan. Before start, the independently controlled host must inspect the actual created container by its full engine instance ID, normalize and validate configuration with validatePreStartInspection, compare approved image manifest/config and environment digests, and prevent configuration mutation between inspection and start. Matching normalized configuration is not launch authorization or evidence of kernel enforcement. Verify source-to-image and harness provenance independently. No engine adapter is implemented here.

The read-only scripts/evidence/runner-host-preflight.sh requires explicit disposable-host confirmation, Linux nonroot operator, owned local rootless Docker socket, cgroup v2/systemd, built-in seccomp and reported resource controller support. It uses an empty temporary CLI config and scrubbed environment, fixed local socket and bounded docker info request. Run only on a dedicated qualification host. A pass establishes prerequisites only, not actual resource enforcement. The available assistant environment lacks Docker/Podman/bubblewrap and is not a qualified dedicated nonroot runner.

Command (after independently reviewing exact source on a disposable host):
bash scripts/evidence/runner-host-preflight.sh --disposable-host-confirmed

Docker references: https://docs.docker.com/engine/security/rootless/tips/ and https://docs.docker.com/reference/cli/docker/container/create/ . Rootless cgroup-related resource limits require cgroup v2 and systemd.

## Authenticated supervisor envelope

Distinct Ed25519 supervisor key is independently pinned outside candidate control; the controller must configure independent principal IDs and owner/verifier key fingerprints. The module rejects configured role/key overlap, incorrect session challenge, runner policy pin, malformed signature, stale/future evidence or validity longer than 300 seconds. Actual authority separation and key custody must be independently demonstrated; identity strings alone are not proof. No private key or network endpoint in this slice.

Domain-separated signed schema v1 binds all records to a session and policy. Per-probe record binds normalized pre-start inspection, exact process observation, captured stdout/stderr size/hash, and teardown observation to one unique instance. Signature bytes use strict schema-order JSON with arrays ordered; untrusted actual capture bytes are rehashed and compared. Normalized state must match the policy for rootless, cgroup v2/systemd, network/IPC/PID restrictions, user, read-only root, no added capabilities/devices/mounts/ports, no-new-privileges, seccomp, fixed argv, disabled healthcheck and resource envelope. Cleanup claims must report the container absent and no residual processes/mounts/volumes. Unknown/missing/duplicate/contradictory records fail closed. The oracle separately derives test outcomes; authentication of failure is not success.

Raw inspection/cleanup digests are signed references only in this component. A future adapter must retain raw independently acquired bytes, recompute those digests, normalize from trusted engine/host metadata, enforce resource/capture budgets and compare real pre/post state. This code does not authenticate the engine, measure cgroup enforcement or guarantee cleanup. The signature is an application-layer envelope, not deployed authenticated transport or replay defense. Repeated verification remains possible; durable session/probe challenge consumption is a separate gate. No acceptance receipt or Decision Plane integration.

## Required real qualification on dedicated disposable infrastructure

- Obtain separately authorized dedicated nonproduction Linux VM or equivalent disposable runner. No real secrets, production source mounts, cloud credentials, or signer credentials inside candidates. Pin trusted harness and synthetic image; check rootless daemon and cgroup preflight.
- Implement independent engine adapter: create unique container from preloaded immutable approved image, inspect and compare actual raw configuration before start, attach bounded capture before execution, enforce deadline and output cap, record real exit status, stop/kill all descendants, remove and independently verify absence. Treat teardown failure as quarantine and deny; no reuse.
- Positive and negative tests: network denial using a synthetic reachable control service outside candidate namespace (prove control reachability); credential canary denial using synthetic values; read-only filesystem and harness/report tamper denial; actual CPU/memory/PID enforcement from host cgroup observations; bounded timeout and output overflow; descendant cleanup and post-removal absence; fresh instances; image/config substitution denial. No exploit payloads or actual secrets required.
- Establish protected supervisor transport and independent signing custody. Verify actual raw inspection, capture and cleanup evidence, cross-session/job/attempt substitution, forged reports, expiry, key revocation and replay. Associate artifacts with provider run/job/attempt and verify actual bytes. Operational tests must execute on the selected runner, not merely assert configuration.
- Require independent review and exact candidate/source/harness/image identity. EI-5E.3 durable replay and registry storage, then EI-5E.4 integration, remain locked.

No provisioning, production release, merges, credentials or training changes authorized by this component. All positive results retain liveIsolationQualified=false, provenanceQualified=false, replayConsumed=false and authorizationGranted=false.
