# LOICI-02 Phase G — Provider-Independent Capability Contracts (Sign Gateway)

**Program:** LOICI — Electronic signatures & document generation feasibility
**Phase:** G — Provider-independent capability contracts
**Status:** COMPLETE (specification only — no production implementation)
**Constraint honored:** No production integration implemented. No Weaver code changed.

---

## Design basis (reused, not rebuilt)

Per LOICI-01 ADRs C-1 to C-5 and Phase C findings:
- **UCOL** (`lib/ucol/`) remains the independent authorization authority (RuntimeBridge, agentRouter, toolRegistry/toolExecutor).
- **Lattice Native Connector Framework** (`packages/lattice-mcp-local/`, `lattice-mcp-remote/`) provides MCP stdio + HTTP adapters.
- **Durable execution:** Inngest + cron + Trigger.dev task workers (`src/trigger/`).
- **Credential broker:** `lib/credentials/credential-broker-client.ts` (Tauri IPC; opaque refs, no raw-key readback).
- **Billing/entitlement:** `lib/budget/`, `lib/subscription/credits.ts`, `BILLING.md` (atomic `spend_credits`, idempotency keys, upfront charging, auto-refunds) — the only production-qualified surface per Phase C.
- **Decision Plane:** independent authorization authority; every capability invocation gated before execution.
- **Persistent state:** Supabase (existing store; no new schema introduced by this spec).

**Do not duplicate:** no new durable execution engine, no new authorization engine, no new credential store, no new event bus. The Sign Gateway is a provider facade over Documenso/DocuSeal accessed via isolated service boundary.

---

## Signer integrity rules (non-negotiable)

1. A language model must **never** impersonate a signer.
2. A language model must **never** independently authorize execution.
3. A language model must **never** modify an approved agreement after authorization.
4. All authorization binds to: exact document digest + recipient set + operation + tenant + budget + expiration.
5. Any post-approval document mutation invalidates the authorization and requires re-authorization.

---

## Capability contracts

### 1. Document preparation
**Purpose:** Accept a document for signing; compute its canonical digest; return a document identity.
**Contract:**
- Input: document bytes (PDF/DOCX/HTML), tenant_id, workspace_id, content_type
- Output: `document_id`, `document_digest` (SHA-256 of canonical bytes), `size_bytes`, `page_count`, `prepared_at`, `expires_at`
- Idempotency: same document bytes + tenant → same `document_id` (content-addressed)
- Authorization: tenant entitlement + credit budget checked before storage
- Provider: isolated e-sign service (Documenso/DocuSeal) upload endpoint
- **Model restriction:** LLM may supply bytes only via user-initiated upload; may not generate document content for signing without explicit user approval of the exact bytes

### 2. Document version identity
**Purpose:** Bind every signature event to an immutable document version.
**Contract:**
- `document_version_id` = SHA-256(document_bytes) + version_seq
- Any byte change → new `document_version_id` → invalidates all pending signature requests on prior version
- Audit: append-only log of (document_id, version_id, digest, actor, timestamp)
- Authorization: version identity is read-only after creation; no update operation exists

### 3. Recipient registration
**Purpose:** Enroll signers before envelope creation.
**Contract:**
- Input: recipient email, name, role (signer/cc), auth_method (email/sms/none), tenant_id
- Output: `recipient_id`, `recipient_ref` (opaque), `verified_at` (null until authenticated)
- Authentication: provider-native (email link, SMS code per DocuSeal Pro); Weaver never sees signer credentials
- Dedup: same email + tenant → same `recipient_id`; re-registration is a no-op
- Authorization: tenant-scoped; recipient belongs to exactly one tenant

### 4. Signature request creation (envelope)
**Purpose:** Create an envelope to be signed.
**Contract:**
- Input: `document_version_id`, `recipient_set` (ordered list of recipient_refs + signing_order), `fields` (signature field placements), `tenant_id`, `budget_code`, `expiration`, `idempotency_key`
- Output: `envelope_id`, `envelope_digest` (SHA-256 of canonical envelope definition), `status` (draft/awaiting_authorization/authorized/dispatched/completed/cancelled/expired), `created_at`
- Authorization: **explicit authorization required before dispatch** (see contract 5). Creation alone does not authorize sending.
- Binding: envelope is bound to document_version_id + recipient_set + operation + tenant + budget + expiration. Any change → new envelope_id.

### 5. Explicit authorization
**Purpose:** Decision Plane gates dispatch. No implicit authorization.
**Contract:**
- Input: `envelope_id`, `authorizing_actor` (must be a human user, not a model), `tenant_id`, `budget_code`, `expiration`
- Output: `authorization_id`, `authorized_at`, `authorization_digest`
- Preconditions: (a) document_version_id immutable and matches envelope; (b) recipient_set verified; (c) budget reservation held (atomic credit pre-charge per BILLING.md pattern); (d) entitlement check passed; (e) authorizing_actor is human-verified (Clerk session)
- Decision Plane records allow/deny with reason (auditable)
- **Model restriction:** LLM cannot call this contract. Only a human actor via authenticated session.
- Revocation: authorization can be revoked before dispatch; revocation invalidates the envelope

### 6. Envelope dispatch
**Purpose:** Send the signature request to recipients via the provider.
**Contract:**
- Input: `envelope_id`, `authorization_id`, `idempotency_key`
- Output: `dispatch_id`, `dispatched_at`, `provider_envelope_ref` (opaque provider ref), `delivery_method` (email/embedded)
- Preconditions: valid `authorization_id` not revoked; budget reserved; idempotency key prevents duplicate dispatch
- Provider: isolated e-sign service dispatch endpoint (Documenso/DocuSeal API)
- Authorization: bound to authorization; dispatch without valid authorization = failure
- Model restriction: LLM may not trigger dispatch; only post-authorization system action

### 7. Status reconciliation
**Purpose:** Keep Weaver's envelope state consistent with provider state.
**Contract:**
- Trigger: webhook event (provider) OR scheduled poll (Inngest/cron)
- Input: `provider_envelope_ref`, `event_type` (sent/viewed/signed/declined/expired/cancelled), `event_digest`, `event_timestamp`
- Output: updated `envelope.status`, `reconciled_at`
- Idempotency: same `event_digest` processed once; duplicates ignored
- Auth: webhook signature verified (provider webhook secret via credential broker, opaque ref)
- Reconciliation is read + state update only; never modifies the signed document

### 8. Verified event processing
**Purpose:** Authenticate and deduplicate provider events before acting on them.
**Contract:**
- Input: raw webhook payload, `provider_signature`, `timestamp`
- Output: `verified_event` or `rejection` (forgery/replay)
- Checks: (a) HMAC/signature verification against provider secret; (b) timestamp within tolerance (replay window); (c) event_digest not previously processed; (d) envelope exists and belongs to tenant
- Rejected events: logged, no state change, alert raised
- **Model restriction:** LLM never processes webhook events directly; system-only

### 9. Signed-document retrieval
**Purpose:** Return the signed PDF + audit trail to Weaver.
**Contract:**
- Input: `envelope_id`, `tenant_id`, `actor`
- Output: `signed_document_ref` (opaque storage ref), `signed_pdf_digest` (SHA-256), `audit_trail_ref`, `retrieved_at`
- Preconditions: envelope.status == completed; tenant has access to envelope
- Storage: signed PDF + audit trail archived to existing Supabase store (organizational memory)
- Authorization: tenant-scoped; actor must have entitlement
- Model restriction: LLM may summarize the audit trail but may not alter the signed PDF

### 10. Evidence archival
**Purpose:** Tamper-evident archive of the full signing lifecycle.
**Contract:**
- Input: `envelope_id`, `document_version_id`, `authorization_id`, `dispatch_id`, `audit_trail`, `signed_pdf_digest`
- Output: `evidence_id`, `evidence_digest` (SHA-256 of canonical evidence bundle), `archived_at`
- Storage: append-only; evidence is immutable after write; no delete operation on evidence
- Authorization: tenant-scoped; retained per retention policy (not implemented here)

### 11. Cancellation
**Purpose:** Cancel an envelope before completion.
**Contract:**
- Input: `envelope_id`, `tenant_id`, `actor`, `reason`
- Output: `cancellation_id`, `cancelled_at`
- Preconditions: envelope.status in {draft, awaiting_authorization, authorized, dispatched}; actor has tenant authorization
- Effect: provider cancellation called (if dispatched); Weaver status → cancelled; budget reservation released; credit refunded per BILLING.md refund pattern
- Post-completion: cannot cancel; signed document is immutable evidence

### 12. Recovery
**Purpose:** Handle provider outage, partial failure, budget exhaustion.
**Contract:**
- Provider outage: dispatch retried with exponential backoff (Inngest durable execution); envelope stays in dispatched state; no duplicate dispatch (idempotency key)
- Budget exhaustion: authorization denied at contract 5; credit top-up required; no partial dispatch
- Duplicate dispatch prevention: idempotency key + provider_envelope_ref dedup
- Webhook replay: event_digest dedup (contract 8)
- Document mutation after approval: new document_version_id invalidates envelope; requires re-authorization (contract 5)
- Rollback: credit auto-refund on failed dispatch (BILLING.md pattern)

---

## Authorization binding (exact)

Every authorization record binds, immutably:
- `document_digest` (SHA-256 of exact bytes)
- `recipient_set` (ordered recipient_refs + roles)
- `operation` (e.g., "signature_request")
- `tenant_id`
- `budget_code` + reserved amount
- `expiration` (absolute ISO-8601 UTC)
- `authorizing_actor` (human Clerk user ID)
- `authorization_digest` (SHA-256 of the above canonical bytes)

Any change to any field invalidates the authorization. A language model cannot be `authorizing_actor`.

---

## Phase G verdict: COMPLETE

Contracts specified for all 12 capabilities plus authorization binding and signer-integrity rules. No production implementation. No Weaver code changed.

**Recommended next action:** Phase H (isolated qualification plan) — execute these contracts against disposable Documenso/DocuSeal instances on synthetic documents.
