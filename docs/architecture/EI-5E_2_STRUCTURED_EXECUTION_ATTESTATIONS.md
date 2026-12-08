# EI-5E.2a — Structured execution attestations

Disposition: isolated single-job verification component; not independently qualified or connected to production.

## Trust and evidence boundaries

EI-5E.0 authenticates an Ed25519 statement; EI-5E.1 establishes the owner-signed verifier registry. EI-5E.2a verifies the content of a successful statement against an independently pinned structured policy, normalized provider job metadata, structured command/test observations and independently acquired artifact bytes.

The caller is a protected, independently governed collector, not an HTTP client, candidate job, or engineering agent. It must independently retrieve provider metadata and execution observations. Passing arbitrary JSON into the verifier does not authenticate the source of that JSON. A collector and signer isolated from candidate-controlled code are NOT implemented in this slice. No log scraping or job-name inference is accepted by this module.

## Structured contracts

- Exact repository, candidate commit, workflow ID, run ID, job ID and attempt. Single job only; multi-job aggregation is deferred.
- Policy v1: exact environment and feature set, required step numbers, command IDs and exact argument vectors, test identities scoped to command IDs, artifact IDs and optional pinned content hashes, maximum duration.
- Observations v1: job start/end, environment/features, complete step outcomes, command IDs/step numbers/argument vectors, command start/end, actual exit code and structured outcome, and command-scoped test IDs/outcomes.
- Artifact manifest v1: exact artifact IDs, size in bytes and SHA-256 of bytes; no file-path resolution or archive extraction. Required artifact bytes are obtained independently and compared with manifest and any pinned policy hash.
- Provider job metadata: exact identity, completed run/job, outcomes, environment, start/end and step observations. This is a normalized input contract, not a provider transport implementation.
- Domain-separated SHA-256 over canonical JSON (sorted object properties, array order significant). All schema strings are bounded ASCII; integers are bounded. Strict schemas reject extra fields. The three digests are bound into the existing signed attestation and recomputed, never copied from its claims.
- The signed outcome, provider run/job, mandatory steps, commands and required tests must pass. All observed commands must be exactly the approved set; all observed tests must pass and belong to a known command. Duplicate identities, contradictions, nonzero or absent exit codes, wrong environment/features and invalid chronology deny. Optional skipped/not-executed provider steps are permitted but cannot fulfill mandatory checks.
- Artifact set equality and byte-level hashing are mandatory. 64 artifacts, 32 MiB per artifact and 32 MiB aggregate cap in this prototype. No zero-artifact policy in v1. Do not persist secret-bearing argv or raw sensitive outputs; commands must be approved secret-free arguments with separate protected credential injection.

## Qualification and limits

A positive component result is not a receipt, acceptance decision, replay consumption or execution authorization. A signed failed statement can be authenticated by EI-5E.0 but cannot pass this successful-execution verifier. Caller-supplied trusted inputs must not be sourced from the signed envelope. Durable registry checkpoint and challenge state are not implemented. No policy migration from legacy receipts or live connector wiring is performed.

EI-5E.2b must implement and independently qualify exact provider API run/job/attempt selection, protected structured observation capture (including real subprocess exit status and test report provenance), artifact acquisition with run/attempt association, size enforcement before download, and isolated signer custody. Provider metadata alone does not prove actual argv, feature configuration or individual tests. Candidate-generated reports alone are not trusted. The next slice must demonstrate these boundaries with real executions and negative substitutions, not mocked provider responses alone.

EI-5E.3 requires durable atomic challenge consumption and registry checkpoint revalidation across instances. EI-5E.4 integrates independently qualified evidence with receipts and the Decision Plane only after prior gates pass.

No production activation, key enrollment, credential changes, infrastructure provisioning, merge or training authorization. Require fresh exact-head CI and independent review; Supabase evaluation failure remains a separate blocker.
