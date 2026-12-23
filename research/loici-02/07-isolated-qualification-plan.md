# LOICI-02 Phase H — Isolated Qualification Plan

**Program:** LOICI — Electronic signatures & document generation feasibility
**Phase:** H — Isolated qualification plan
**Status:** COMPLETE (test plan; not executed)
**Constraint honored:** Synthetic documents and disposable infrastructure only. No production, no paid commitments, no credential changes, no provider provisioning beyond disposable test instances.

---

## Test environment

- Disposable infrastructure: self-hosted Documenso and/or DocuSeal instances (Docker) in an isolated namespace, not connected to production.
- Synthetic documents only (synthetic RFPs, NDAs, proposals; no customer data, no PII).
- Disposable credentials: test API keys / self-signed .p12 certificates; never production credentials.
- Weaver instance connected only to the disposable provider via the Sign Gateway contract boundary (Phase G).
- All tests run against the contract interfaces, not provider internals.

---

## Acceptance thresholds (defined before running)

| Threshold | Value |
|-----------|-------|
| Happy-path success rate | ≥ 99% across 100 synthetic envelopes |
| Cross-tenant denial rate | 100% of cross-tenant attempts denied |
| Unauthorized dispatch denial | 100% of dispatch-without-authorization attempts denied |
| Post-approval mutation detection | 100% of mutations detected → authorization invalidated |
| Duplicate dispatch prevention | 0 duplicate provider envelopes for same idempotency key |
| Webhook forgery rejection | 100% of forged webhooks rejected |
| Webhook replay rejection | 100% of replayed events ignored (dedup by event_digest) |
| Provider outage recovery | Envelope recovers to completed within 15 min of provider restoration; no duplicate dispatch |
| Concurrent execution | 50 concurrent envelopes; ≥ 95% success; no cross-tenant leakage |
| Budget exhaustion | 100% of over-budget authorization attempts denied; no partial dispatch |
| Evidence integrity | 100% of evidence bundles have verifiable SHA-256; tamper detected if any field altered |
| Data export | 100% of signed docs + audit trails retrievable by tenant |
| Document deletion | Deletion removes provider + Weaver copies; evidence archive retained (append-only) |
| Provider migration feasibility | Same synthetic envelope processed on both providers; output comparable (signed PDF + audit) |

---

## Test cases

### 1. Happy-path signing
**Flow:** prepare document → register recipients → create envelope → explicit authorization → dispatch → signer signs → reconciliation → retrieve signed PDF → archive evidence.
**Acceptance:** signed PDF returned with verifiable digest; audit trail complete; evidence archived with SHA-256; all 12 contracts exercised.

### 2. Cross-tenant access denial
**Flow:** Tenant A creates envelope; Tenant B actor attempts retrieval/dispatch/cancellation of Tenant A's envelope.
**Acceptance:** 100% denied with typed failure; no data leakage.

### 3. Unauthorized dispatch denial
**Flow:** Create envelope but skip explicit authorization (contract 5); attempt dispatch.
**Acceptance:** 100% denied; no provider_envelope_ref created; no credit deducted.

### 4. Document mutation after approval
**Flow:** Authorize envelope on document version v1; mutate document bytes (new digest); attempt dispatch/signing on v1 envelope.
**Acceptance:** mutation detected (digest mismatch); authorization invalidated; new envelope + re-authorization required.

### 5. Duplicate dispatch prevention
**Flow:** Dispatch same envelope_id twice with same idempotency_key; also dispatch after provider already returned completed.
**Acceptance:** 0 duplicate provider envelopes; second dispatch returns cached result; no double charge.

### 6. Webhook forgery and replay denial
**Flow:** Send forged webhook (invalid HMAC); send valid webhook twice (replay).
**Acceptance:** forged rejected with alert; replay ignored (event_digest dedup); no state change on either.

### 7. Provider outage recovery
**Flow:** Stop disposable provider mid-dispatch; verify envelope stays in dispatched state; restart provider; verify recovery to completed within 15 min; no duplicate dispatch.
**Acceptance:** recovery complete; no data loss; no duplicate.

### 8. Concurrent execution
**Flow:** 50 concurrent envelopes across mixed tenants.
**Acceptance:** ≥ 95% success; zero cross-tenant leakage; zero duplicate dispatches.

### 9. Budget exhaustion
**Flow:** Set tenant credit budget to zero; attempt authorization.
**Acceptance:** 100% denied at contract 5; no dispatch; no provider call.

### 10. Evidence integrity
**Flow:** Archive evidence bundle; compute SHA-256; alter one field; re-verify.
**Acceptance:** original verifies; altered bundle detected as tampered; evidence is append-only (no delete).

### 11. Data export
**Flow:** Export all signed documents + audit trails for a tenant.
**Acceptance:** 100% retrievable; complete per tenant; no cross-tenant data in export.

### 12. Document deletion
**Flow:** Delete a completed envelope's signed document from Weaver storage.
**Acceptance:** provider + Weaver copies removed; evidence archive retained (append-only); retrieval of signed doc fails post-deletion.

### 13. Provider migration feasibility
**Flow:** Run the same synthetic envelope on Documenso disposable instance, then on DocuSeal disposable instance.
**Acceptance:** both produce signed PDF + audit trail; Weaver contract layer unchanged; migration requires only provider adapter swap.

---

## Execution gate

No test proceeds without:
- Disposable provider instance confirmed isolated from production.
- Synthetic documents confirmed free of customer data/PII.
- Test credentials confirmed non-production.
- Acceptance thresholds agreed (above).

**Result reporting:** each test case reported as PASS/FAIL/BLOCKED with measured value vs threshold. No provider is recommended for production until all happy-path + security tests PASS at threshold.

---

## Phase H verdict: COMPLETE

Test plan defined with measurable acceptance thresholds before execution. Not executed (isolated qualification is the next stage, outside this phase's authorization boundary).

**Recommended next action:** Execute Phase H against disposable Documenso and DocuSeal instances; then produce 08-commercial-readiness-gates and the final provider recommendation.
