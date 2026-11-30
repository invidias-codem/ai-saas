# TF-1A — OCI foundation qualification

Status: draft review. Repository implementation and read-only qualification only. No infrastructure mutation, IAM deployment, compartment creation, apply, import, destroy or billable provisioning is authorized.

Baseline: `origin/main` `4a151797c5413dac296f50cba3b83349df566d4e`; PR #542 merged at that commit. PR #543 is an open, separate GCS candidate and is not adopted here.

## WP-A — reconciliation and implementation gaps

### Existing boundary retained

- `infrastructure/terraform/fixtures/ownership` remains the canonical provider-neutral, credential-free fixture.
- Terraform stays an operator-controlled management plane outside application requests. UCOL routes, the Decision Plane authorizes, Execution performs, and independent evidence verifies.
- The OCI API root and HCP state smoke root are separate so backend-free provider validation stays simple. No second state implementation, provider registry, resource module or production executor was added.
- Existing deployment owners are unchanged: Vercel application deploys, Supabase SQL/RLS, Upstash runtime keys, Account Compute leases, Trigger.dev workers, model routing, and existing Docker/GPU assets.

### GCP-specific assumptions not silently carried into OCI

- `firebase.json` and `.firebaserc` select Firebase project `genie-ai-1ca85`; `deploy-cloud-run.yml` uses a long-lived Firebase service-account JSON secret, Cloud Build/Cloud Run, `us-central1`, and unauthenticated service ingress. That is an existing deployment path, not an OCI qualification target.
- Gemini/Vertex and `lib/gcp/storage` couple model/attachment behavior to Google APIs and `gs://` buckets. These application adapters are not provider-neutral infrastructure contracts and are not migrated by TF-1A.
- PR #543 proposes `hashicorp/google` `7.30.0`, a dedicated GCS state bucket, bucket-scoped service-account IAM, and US locations. It is open and unqualified. TF-1A uses HCP Terraform state instead of adding another GCS bootstrap.
- The infrastructure architecture calls GCS a candidate, not a selected backend. No GCP project, bucket, federation, service account, or provider credential is reused for OCI.

### Gap disposition

- **Closed in this slice:** pinned official OCI provider; signed cross-platform lockfile; read-only tenancy/compartment discovery; credential-free mocked plan tests; protected manual workflow; partial HCP backend; IAM/cost design; provider-independent Decision Plane contracts.
- **Blocked by missing infrastructure:** accessible HCP organization/workspace, protected GitHub environment, CI OCI private-key/HCP secrets, and a dedicated OCI qualification compartment.
- **Deferred by authorization boundary:** IAM policies, budget resources, compartment/resource creation, state-lock write tests, apply/destroy, production adoption.

## WP-B — OCI authentication and read-only discovery

Implementation: `infrastructure/terraform/qualification/oci`.

- Terraform `1.16.7`; `oracle/oci` `9.15.0`.
- `oci_identity_tenancy` and `oci_identity_compartments` are the only provider calls. No `resource`, `module`, or `provisioner` blocks exist.
- Local authentication uses `~/.oci/config` (`DEFAULT`) and its existing key file; both files are mode `0600`. Direct `OCI_*` values are reserved for protected CI.
- Live result: `authenticated=true`, `active_compartment_count=0`, `mutations_enabled=false`. Tenancy and compartment APIs both returned successfully. Zero accessible active child compartments means a scoped qualification compartment does not currently exist; it is not evidence of one.
- Terraform logs can include OCIDs even when outputs are sanitized. The manual workflow redacts `ocid1.*` before printing. No raw OCI config, key, token, state or plan is committed.

Credential-free checks use three mocked plan tests: discovery, invalid tenancy rejection, and invalid region rejection. Provider lock verification uses `init -backend=false -lockfile=readonly` followed by cross-platform lock regeneration and a no-diff check.

### Protected workflow

`.github/workflows/terraform-oci-qualification.yml` is manual-only, `main`-only, uses the `oci-qualification` protected environment, requires `QUALIFY_READ_ONLY`, sets `contents: read`, and serializes runs with `cancel-in-progress: false`. It contains no apply, import, destroy, artifact upload, or saved-plan step.

Current GitHub blockers:

- `oci-qualification` environment does not exist (GitHub API 404).
- `OCI_PRIVATE_KEY` and `TF_TOKEN_app_terraform_io` secrets are absent.
- `TF_CLOUD_ORGANIZATION` and `TF_WORKSPACE` variables are absent.
- No credential-enabled workflow was dispatched. Untrusted pull requests cannot reach this path.

## WP-C — HCP Terraform state and Local execution

`infrastructure/terraform/qualification/oci-state` has one partial `remote` backend. Organization/workspace are supplied only through a gitignored backend file after approval. The workflow verifies `execution-mode=local` and `auto-apply=false` before initialization.

Observed local HCP API result: the `app.terraform.io` token was accepted by `/api/v2/organizations` and returned **zero accessible organizations**. Therefore organization, workspace, state access, workspace execution mode and state locking are **not verified**. No organization/workspace was created or modified.

GitHub workflow concurrency prevents overlapping credential-enabled runs. Concurrent read-only HCP plans test only read concurrency; they do not prove state-write lock contention. A write-lock/recovery drill requires a separate control-plane mutation approval and a disposable workspace.

### State recovery procedure (future approved operation)

1. Stop new qualification/execution runs and record the HCP workspace ID, state version ID, serial, plan digest and incident correlation ID.
2. Identify the last known-good finalized state version through the restricted HCP API. Do not treat a Git revert as state rollback.
3. An independently reviewed recovery proposal must bind the recovered state version, current serial, expected resources and ownership. Unknown or drifted state fails closed.
4. Only after separate approval, publish a new recovery state version through the supported HCP path; never overwrite/delete history or commit state to Git.
5. Verify provider resources independently, reconcile ownership, then unlock admission. Preserve restricted recovery evidence and redact state content in logs.

### Token/key rotation procedure (future approved operation)

- HCP: issue a replacement least-privilege token scoped to the qualification workspace, update only the protected environment secret, run read-only connectivity verification, then revoke the old token. Never copy the token into backend files, plans, logs or artifacts.
- OCI: create a second API key for the dedicated planner identity through the separately approved OCI control-plane path, update the protected private-key/fingerprint secrets, verify read-only calls, then remove the old public key. The application Firebase/GCP credentials are unrelated and are not rotated by this procedure.

## WP-D — identity and cost governance design

No identity or budget resource is deployed. The following is the approval contract for a later dedicated compartment.

### Dedicated identities

- `lattice-oci-planner`: API-key or future short-lived workload identity; compartment read plus tenancy/compartment discovery only. Cannot manage resources, IAM, budgets or state.
- `lattice-oci-mutator`: separate identity disabled by default. Later limited to explicitly approved resource families in the qualification compartment. No identity policy administration, no tenancy-level writes, no credential read, no unapproved public network services.
- `lattice-oci-auditor`: independent read-only identity for compartments, approved resources, budget/usage and state evidence. Cannot plan-execute as the mutator or approve its own observations.
- HCP state writer is separate again and scoped to one Local-execution workspace. OCI resource credentials are not HCP state credentials.

### IAM policy shape (design, not deployed HCL)

- Planner: `read compartments in tenancy` and `read all-resources in compartment lattice-qualification`.
- Mutator: only the minimum verbs for later-approved compute/network/object-storage families in `lattice-qualification`; no `manage all-resources`, no IAM family, no users/groups/credentials, no cross-compartment access.
- Auditor: read-only resource, usage, budget and logging inspection in the same compartment. Independent provider reads are mandatory evidence.
- Every policy is compartment-scoped and resource-family-specific. Exact statements require OCI policy-schema verification and an independent IAM review before deployment.

### Approved pilot resource envelope (candidate, not approval)

- Compute: at most one `oci_core_instance`; candidate shapes `VM.Standard.E2.1.Micro` or a bounded `VM.Standard.A1.Flex`. Actual free-tier eligibility, quota, capacity, price and region must be verified before selection.
- Network: at most one VCN and one subnet; zero public instance IPs, NAT gateways, load balancers or public endpoints by default.
- Storage: at most one private Object Storage bucket with versioning and public access blocked. HCP remains the state store; this bucket is not a second state backend.
- Governance: budget and alert rules only after separate approval. Budget alerts are monitoring, not a hard spend stop.
- Pilot quota: zero resources in TF-1A. Any later pilot requires explicit type/shape/region/quota/budget approval and a reviewed plan containing only approved actions.

The Decision Plane must deny unknown prices, unbounded actions, public exposure, destructive/replacement/import actions, and any resource outside the approved compartment. Existing application budget kill switches are soft controls and are not reused as proof of OCI cost enforcement.

## WP-E — Decision Plane contracts

`lib/intelligence/decision/contracts/infrastructure.ts` defines strict provider-independent request, plan, approval, execution, verification and receipt schemas. `__tests__/contracts/infrastructure-decision.contract.test.ts` has ten passing tests.

Required sequence:

1. Request identifies provider, environment, backend workspace, requester and objective.
2. Plan references restricted plan content by opaque reference, exact SHA-256 of the saved plan bytes, backend workspace, state serial, expiry, actions and owners.
3. Approval binds the same plan/digest; requester cannot approve and approval cannot execute.
4. Execution must match request, plan, approval, digest, backend and state serial. Delete, replace and import deny by default.
5. Verification must be independent of the executor, match the same digest, and include provider evidence references.
6. Receipt must match execution, verification, digest and `MATCH` outcome, and record resource ownership (`ADOPTED`, `CANDIDATE`, `EXTERNAL`, or `UNKNOWN`). Unknown/drift is not success.

The schema rejects unknown fields. No raw state, saved plan, credentials or private reasoning is embedded in these contracts. This is a deterministic policy contract only; no production executor or self-approval/self-verification path was activated.

## Evidence and remaining blockers

- Pinned Terraform archive SHA-256 verified; local binary is `1.16.7`.
- OCI provider `9.15.0` downloaded for Linux/macOS/Windows targets with HashiCorp partner signature verification.
- Existing ownership fixture: 3/3 plan tests pass.
- OCI mocked fixture: 5/5 plan tests pass, including government and dedicated multi-segment regions.
- OCI live read-only authentication and compartment discovery: pass; zero accessible active child compartments.
- HCP organization/workspace connectivity: blocked by zero accessible organizations.
- Decision Plane contracts: 10/10 Jest tests pass; TypeScript compilation passes.
- Full application suite: 195 passed suites / 1863 passed tests; 20 suites / 156 tests skipped. Jest required `--forceExit` for existing post-test open handles.

## Independent review remediation

The first independent review failed on four findings: Terraform stderr bypassed OCID redaction; execution could predate approval; verification could predate execution or be future-dated; receipts were not bound to the plan’s mutation resources; and region validation rejected valid government/dedicated regions. Corrections now merge stdout+stderr into redaction on every plan path, enforce approval→execution→verification chronology, bind receipt addresses/owners/provider IDs to plan mutations with `ADOPTED` ownership, and accept multi-segment regions. Regressions cover each finding. A second independent review is required before publication; this remediation is not a self-qualification claim.

The second review confirmed those four corrections but rejected whitespace-only identifiers and evidence references. The shared ID schema now rejects blank content without trimming/normalizing valid identifiers, with regressions for whitespace provider IDs and evidence references. Publication remains held pending another exact-commit review.

Recommended disposition: **draft only; do not merge or enable production behavior**. Re-review after the protected environment, least-privilege OCI identity, dedicated compartment, HCP Local-execution workspace and required secrets/variables exist. State-write lock/recovery and all mutation behavior remain unqualified.
