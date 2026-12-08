# EI-5E.1 — Owner-controlled verifier registry

Disposition: isolated implementation candidate, not operationally qualified.
No live trust roots or private signing keys enrolled. Existing GitHubConnector acceptance stays denied.

## Authority separation

The owner authority signs registry snapshots, never execution evidence. The independent verifier signs execution attestations, never registry snapshots. The implementer has neither signing authority. The control-plane operator loads the owner public key fingerprint, immutable principal IDs (including all implementers), current registry checkpoint and trusted clock from outside candidate-controlled code, requests, PR jobs and artifacts.

The prototype checks distinct owner/verifier key fingerprints and distinct configured principal IDs. Actual identity governance, custody and organizational independence require separate deployment qualification; strings alone cannot prove independent control. Keep private keys in separate protected signing services or approved offline custody. Never put either key into source, PR CI, build caches, application logs or artifacts. No signing service is implemented in this slice. No owner key rotation or break-glass recovery is authorized here.

## Signed snapshot and checkpoint

Schema v1, Ed25519, fixed-order canonical JSON array, domain lattice.engineering-evidence.registry.v1. Sign registry ID, owner principal, owner key fingerprint, generation, predecessor digest (null only at genesis), issued/expiry epoch seconds and verifier entries sorted by lowercase key fingerprint. Each entry signs public SPKI PEM, verifier principal and version, repository, workflow ID, validity interval and revocation bit. Canonical Node SPKI PEM is required. Checkpoint digest is SHA-256 over the canonical message followed by the raw 64-byte signature. The checkpoint is an exact commitment, not a minimum revision.

Owner key fingerprint and genesis checkpoint must be provisioned via a separately authenticated, owner-approved out-of-band procedure. The application must not accept a self-selected checkpoint or pin the first snapshot received. A registry may intentionally be empty (deny all). Snapshot maximum lifetime is 24 hours; the trusted clock is fail-closed. Snapshot expiry is not a substitute for revocation.

## Registry transitions

Require current snapshot to match the protected checkpoint and remain valid. Candidate must be signed by the same pinned owner key, increment generation by exactly one, bind the predecessor digest, and advance issuance time. Existing keys cannot disappear or change any metadata other than irreversible false-to-true revocation. New key activation cannot be backdated before snapshot issuance. Duplicate fingerprints and overlap with configured owner/implementer identities are denied.

Rotation can enroll a replacement then revoke the previous key in one transition or use an explicit overlap window bounded by key expiry and later revocation. History (including tombstones) is retained. A cap of 64 keys bounds parsing; exhaustion requires independently approved registry migration. An expired predecessor cannot use the ordinary transition path; separately qualified recovery is needed.

verifyRegistryTransition returns a proposed checkpoint, not a state change. The independent host must atomically compare-and-swap the exact previous checkpoint, store the snapshot and checkpoint together, retain append-only audit evidence, and prevent restoring older checkpoint generations. Every authentication and later acceptance must reload authoritative current state; stale cached roots cannot establish revocation. Fork/race/restart/backup rollback testing is mandatory. This module does not implement durable storage or CAS.

## Authentication boundary

authenticateWithRegistry verifies the owner-signed registry and exact current checkpoint before invoking EI-5E.0 evidence authentication with its scoped keys. The result explicitly grants no authority and consumes no replay state. The raw EI-5E.0 primitive is for controlled use only; it is not a trust-store bypass for production callers. A signed FAILED or SKIPPED observation is not successful execution.

## Acceptance gates

- CI: frozen install, typecheck, new synthetic owner/verifier tests and existing cryptographic known-answer vector; record exact source identity and skipped checks.
- Independent security review: canonicalization, public-key type, owner substitution, authorization overlap, validity, lineage, revocation, historical rollback and malformed inputs.
- Operational qualification: separately controlled key custody, owner enrollment, authoritative principal mapping, durable checkpoint CAS, fork/race/restart/restore tests and revocation propagation.
- EI-5E.2: structured independently retrieved commands, test results and artifact digests with exact provider workflow/job/attempt identities.
- EI-5E.3: atomic durable challenge consumption with current registry/checkpoint and trusted-clock revalidation.
- EI-5E.4: only after prior gates, independently reviewed integration into receipt acceptance and Decision Plane policy.

Do not mark registry deployed or live authentication enabled on the basis of this prototype. No training, production release, credential modification, cloud provisioning or automatic merge authorized.
