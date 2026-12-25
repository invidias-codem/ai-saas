# EI-5E — Cryptographic Evidence Authentication

Status: EI-5E.0 implementation candidate; not independently qualified.
Production acceptance: DISABLED. Legacy GitHubConnector.verifyVerifierIdentity remains default-deny.
No production trust root has been enrolled. No credentials, migrations, deployment, or training authorization changes.

## Security contract

- Ed25519 detached signatures using Node native crypto; SHA-256 fingerprints over DER SPKI public keys.
- Signature input is UTF-8 JSON of a fixed-order array: domain, schema version, issuer key ID, audience, repository, candidate commit SHA, workflow ID, workflow run ID, job ID, run attempt, verifier ID, verifier version, policy digest, artifact manifest digest, observations digest, challenge, issuedAt, expiresAt, structured outcome.
- Strict schemas, fixed Ed25519 algorithm, exact lowercase hex digests, canonical unpadded base64url signature, ASCII identifiers. Signature domain: lattice.engineering-evidence.attestation.v1.
- Trusted registry is supplied by an independently governed host, not by an envelope, candidate repository, PR workflow, or request parameter controlled by the implementer.
- Key scope is exact repository, workflow ID, verifier ID/version; key fingerprint must match actual public key bytes. Deny unknown, ambiguous, revoked, out-of-window, wrong-scope or malformed roots.
- Trusted host supplies expected context and current epoch seconds. Attestation maximum TTL is 600 seconds; expiration is exclusive. No clock-skew allowance in this slice.
- All observed outcomes including FAILED and SKIPPED may be authenticated. Authentication never implies success or authorization.
- Expected artifact manifest and observation digests must be independently computed from actual bytes and trusted structured execution evidence. A valid signature alone cannot prove execution happened.
- A challenge binds the signed statement to a trusted request. Pure verification does not consume it; repeat calls can authenticate the same statement. Durable replay prevention is a separate required boundary.

## Implementation and executable qualification

- lib/engineering-evidence/signed-attestation.ts — verification primitive.
- __tests__/contracts/engineering-evidence-attestation.contract.test.ts — synthetic independent keys, forgery/tamper, scope, freshness, algorithm, encoding, outcome and replay-boundary cases.
- Known-answer vector reproduced using Node.js 22 and Python cryptography with a public RFC 8032 test seed. The repository test includes public key and signature only. Never enroll that public test key in a real registry.
- Expected key fingerprint: 06e3fd8fda29bb60ab59557de61edb0aecdb231134be30e75b455f8e1b792fa9.
- Expected signing-byte SHA-256: 3ec5b481f5cc210058e3146aa813902e1000a7f60673d5ab797a8e7ef0aee692.
- Reproduction is cryptographic component evidence, not a run of the repository's TypeScript implementation or Jest suite.
- Require frozen install, typecheck, exact candidate Jest results, independent review and adversarial parser testing before EI-5E.0 acceptance.

## Subsequent gates (not implemented)

EI-5E.1: owner-controlled trust registry and key lifecycle, isolated signer, revocation and rotation policy, separate signer/implementer authority; no production private signing key in repository or PR jobs.

EI-5E.2: exact provider workflow ID/run/job/attempt selection, structured signed command/test/step observations with actual exit codes, artifact content digests and independently retrieved provider metadata. Do not infer execution from job names or logs alone.

EI-5E.3: durable challenge issuance and atomic consumption, replay/race tests across instances, expiry and revocation checks at consumption, fail-closed persistence and recovery.

EI-5E.4: wire authenticated and independently verified evidence to the receipt and Decision Plane gates; reject self-issued, stale, replayed, skipped mandatory, contradictory or unauthorized evidence. Migrate single-command receipt format explicitly. Independent negative tests and operator approval required.

No live activation until all gates are qualified. No automatic merge of this draft. Preserve Weaver training gates and other production capability flags.
