# LOICI-03 Phase F — Synthetic End-to-End Demonstration

**Program:** LOICI — Provider Independence and Native Document Intelligence
**Phase:** F — Isolated end-to-end demonstration
**Status:** COMPLETE (prototype demonstrated; labeled non-binding)
**Implementation:** `research/loici-03/src/e2e_demo.py`
**Constraint honored:** Synthetic documents and mock identities only. No real agreements, recipients, or legally binding signatures. No production changes.

---

## Demonstration flow (7 steps)

The prototype (`src/e2e_demo.py`) executes the complete document → sign → evidence flow:

| Step | Action | Implementation |
|------|--------|---------------|
| 1 | User requests an agreement through Weaver | `WeaverFrontend.request_agreement()` — simulated UI accepts agreement text |
| 2 | Weaver generates a document | `docgen_feasibility.build_docx()` — stdlib DOCX generation (paragraphs + tables) |
| 3 | User reviews and approves contents | `WeaverFrontend.present_for_review()` — simulated human approval |
| 4 | Decision Plane evaluates the proposed signature operation | `DecisionPlane.evaluate()` — binds authorization to document_digest + recipient_set + operation + tenant + budget + expiration; returns ALLOW |
| 5 | Sign Gateway submits operation to mock provider | `SignGateway` 12 contracts: prepare_document → create_version → register_recipient ×2 → create_envelope → authorize (human) → dispatch |
| 6 | Simulated signature events update agreement state | `process_webhook_event()` — HMAC-verified webhook transitions envelope to COMPLETED |
| 7 | Completed evidence package available for inspection | `retrieve_signed_document()` + `archive_evidence()` — signed doc ref + audit trail + evidence archive |

---

## Authorization and integrity properties demonstrated

- **Document digest binding:** `document_digest` (SHA-256 of DOCX bytes) is identical at generation, Sign Gateway `prepare_document`, `create_version`, and Decision Plane authorization bindings. Any byte mutation changes the digest.
- **Recipient-set immutability:** recipient set is captured in the envelope digest; changes require a new envelope.
- **Explicit authorization:** `authorize()` requires a Decision Plane-registered human user (`register_human_user`); an unregistered/LLM user ID raises `PermissionError`.
- **Authorization expiration:** expired authorizations are rejected at dispatch.
- **Idempotency:** duplicate dispatch with the same idempotency key returns the same `dispatch_id`.
- **Webhook authentication & replay:** forged HMAC rejected (`rejected`); replayed events ignored (`ignored` via event_digest dedup).
- **Evidence archival:** evidence bundle archived with SHA-256 digest; append-only (no delete).
- **Provider failure/recovery:** mock provider outage defers dispatch; recovery completes the envelope.
- **LLM cannot impersonate:** `Actor` is a frozen dataclass; authority comes from Decision Plane trust registry, not caller-constructed boolean.

---

## Evidence package (sample output)

The completed evidence package includes:

```json
{
  "envelope_id": "...",
  "envelope_digest": "...",
  "document_digest": "SHA-256 of DOCX bytes",
  "version_id": "...",
  "authorization_id": "...",
  "authorization_digest": "SHA-256 of authorization bindings",
  "dispatch_id": "...",
  "provider_envelope_ref": "prov-...",
  "signed_document_ref": "doc-...",
  "signed_pdf_digest": "...",
  "audit_trail_ref": "audit-...",
  "evidence_id": "...",
  "evidence_digest": "SHA-256 of evidence bundle",
  "decision": { "envelope_id", "authorizing_actor", "decision": "ALLOW", "authorization_digest", "bindings", "decided_at" },
  "status": "completed"
}
```

The authorization `bindings` capture exactly: `document_digest`, `recipient_set`, `operation`, `tenant_id`, `budget_code`, `expiration` — matching the Sign Gateway contract (LOICI-02 Phase G / LOICI-03 Phase B).

---

## Verification

Run the demonstration:
```
PYTHONPATH=research/loici-03/src python3 research/loici-03/src/e2e_demo.py
```
Output: all 7 steps complete, status = `completed`, non-binding prototype disclaimer printed.

Run the supporting test suites:
```
PYTHONPATH=research/loici-03/src python3 -m unittest discover -s research/loici-03/tests
```
24 tests pass (17 Sign Gateway authorization/isolation + 7 document generation feasibility).

---

## Label

**NON-BINDING ENGINEERING PROTOTYPE.** This demonstration:
- Uses synthetic documents and mock identities only
- Creates no real agreements, recipients, or legally binding signatures
- Uses a mock provider (not Documenso/DocuSeal)
- Makes no claim of legal enforceability, ESIGN/UETA/eIDAS compliance, or commercial readiness
- Is isolated under `research/loici-03/` with zero production imports

---

## Limitations

- Signature capture is simulated (webhook event), not a real signer interface
- Certificate/trust infrastructure (PKCS#7, PAdES, RFC-3161 TSA) not implemented — deferred to Path 2 candidate evaluation (Phase D)
- Document preview, revision history, and template management not implemented (identified as gaps in Phase C)
- Evidence package is in-memory; no persistent storage integration

**Recommended next action:** Phase D licensing alternatives established Path 2 (permissive candidate) as preferred; Phase G/H commercial readiness gates remain unsatisfied — no production or commercial readiness declared.
