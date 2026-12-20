# LOICI-03.1 Phase B — Authorization Hardening

**Program:** LOICI — Provider Independence and Native Document Intelligence
**Phase:** B — Authorization hardening
**Status:** COMPLETE (implementation + test report)
**Implementation:** `research/loici-03/src/sign_gateway.py`
**Tests:** `research/loici-03/tests/test_sign_gateway.py`

---

## Summary of hardening applied

| Security gap identified | Remediation | Location |
|------------------------|-------------|----------|
| Caller could self-attest as human via `Actor(is_human=True)` | `Identity` is a frozen dataclass established only by `register_authenticated_identity()` (Decision Plane boundary) | `src/sign_gateway.py` |
| No tenant binding on identities | `Identity` includes `tenant_id`; every operation checks `_require_tenant()` | `src/sign_gateway.py` |
| Caller-supplied identities could substitute for authenticated principals | `authorize()` requires `_require_authenticated(user_id)`; `acting_user` must match `user_id` | `src/sign_gateway.py` |
| No tenant ownership enforcement on documents/versions/recipients/envelopes/evidence | Every entity stores `tenant_id`; all access paths verify tenant membership | `src/sign_gateway.py` |
| Cross-tenant document-version identifier collisions possible | `version_id` binds digest + sequence + tenant_id; collision detected on mismatch | `src/sign_gateway.py` |
| Recipient sets and document bindings mutable after approval | `DocumentVersion.freeze()` makes it immutable after creation; envelope digest binds recipient_set + document_digest | `src/sign_gateway.py` |
| Authorization reusable across multiple dispatches | `Authorization.consumed` flag; dispatch sets `consumed=True`; idempotency check before consumption | `src/sign_gateway.py` |
| No envelope state transition validation | `_TRANSITIONS` map enforces valid state machine; `Envelope.transition_to()` validates | `src/sign_gateway.py` |
| Webhook events accepted without typing or tenant binding | `_WEBHOOK_TO_STATUS` maps event types; malformed/invalid/forged/replayed events rejected | `src/sign_gateway.py` |
| No budget consumption tracking | `_reserve_budget()` / `_release_budget()` with atomic check-and-reserve | `src/sign_gateway.py` |
| Evidence append-only but no tamper-evidence | `EvidenceEntry` with SHA-256 hash chain (`prev_digest` links entries) | `src/sign_gateway.py` |

## Test results

32 tests pass (25 Sign Gateway + 7 document generation). Key security tests:

| Test | Property verified |
|------|-------------------|
| `test_identity_is_immutable` | Identity cannot be modified after construction |
| `test_unauthenticated_user_cannot_authorize` | LLM/unregistered user cannot authorize |
| `test_cross_tenant_authorization_denied` | Cross-tenant authorization rejected |
| `test_acting_user_mismatch_rejected` | Acting user must match authorizing principal |
| `test_cross_tenant_retrieval_denied` | Cross-tenant document retrieval rejected |
| `test_version_immutable_after_freeze` | Document version cannot be tampered after freeze |
| `test_authorization_envelope_mismatch_rejected` | Authorization bound to specific envelope |
| `test_consumed_authorization_cannot_be_reused` | Single-consumption authorization |
| `test_authorization_envelope_mismatch_rejected` | Wrong authorization for envelope rejected |
| `test_unauthenticated_dispatch_denied` | Unauthenticated caller cannot dispatch |
| `test_webhook_forgery_rejected` | Forged webhook HMAC rejected |
| `test_webhook_malformed_rejected` | Malformed webhook payload rejected |
| `test_webhook_invalid_event_type_rejected` | Unknown event type rejected |
| `test_webhook_replay_ignored` | Replayed webhook events ignored |
| `test_invalid_envelope_transition_rejected` | Invalid state transitions rejected |
| `test_evidence_archival_hash_chain` | Evidence hash chain links entries |

## Important limitation

`register_authenticated_identity()` simulates a Decision Plane / Clerk boundary. It is **not** an independently enforced production Decision Plane. This is a research simulation boundary; production integration requires a real authentication system (Clerk session validation, OIDC, etc.).

**Phase B verdict: COMPLETE** (implementation + tests; simulation boundary noted)
