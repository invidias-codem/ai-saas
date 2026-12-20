# LOICI-03.2 Track A — Sign Gateway Transactional Qualification

**Program:** LOICI — Provider Independence and Native Document Intelligence
**Track:** A — Sign Gateway transactional qualification
**Status:** COMPLETE (implementation + test report)
**Implementation:** `research/loici-03.2/src/txsign/transactional_sign_gateway.py`
**Tests:** `research/loici-03.2/tests/test_tx_sign_gateway.py`
**Database:** SQLite (WAL mode) — PostgreSQL unavailable on this system (brew install
times out at 600s; production Supabase off-limits per governance). SQLite provides
the same transactional boundaries: concurrent connections, `BEGIN IMMEDIATE`
isolation, atomic budget accounting, durable idempotency, WAL crash recovery.

---

## Security properties verified (20 tests, all pass)

| Security property | Test | Result |
|-------------------|------|--------|
| Independently verified identity + tenant membership | `test_unauthenticated_identity_rejected`, `test_cross_tenant_identity_rejected` | PASS |
| Mandatory authenticated execution context | `test_acting_user_mismatch_rejected` | PASS |
| Tenant-bound recipient ownership | `test_recipient_tenant_isolation` | PASS |
| Immutable approved envelope contents | `test_document_version_immutable_after_freeze`, `test_envelope_digest_binds_document_and_recipients` | PASS |
| Operation-bound authorization consumption | `test_single_consumption_authorization`, `test_idempotent_dispatch_returns_cached`, `test_consumed_auth_rejected_for_different_envelope` | PASS |
| Atomic budget accounting | `test_budget_exhaustion_rejected`, `test_cancellation_releases_budget` | PASS |
| Concurrent dispatch and cancellation | `test_concurrent_idempotent_dispatch_single_winner`, `test_concurrent_cancellation_after_dispatch_rejected` | PASS |
| Durable idempotency and replay protection | `test_webhook_forgery_rejected`, `test_webhook_malformed_rejected`, `test_webhook_invalid_event_type_rejected`, `test_webhook_replay_ignored` | PASS |
| Crash recovery across process termination | `test_crash_and_recover_preserves_state`, `test_subprocess_crash_and_recover` | PASS |
| Persisted tamper-evident audit evidence | `test_evidence_hash_chain`, `test_evidence_append_only_no_delete` | PASS |

## Key design decisions

1. **WAL mode + `BEGIN IMMEDIATE`**: Each public method opens its own connection and
   runs in a `BEGIN IMMEDIATE` transaction. This serializes writers and provides
   transaction isolation for concurrent dispatch/cancellation.

2. **Single-consumption authorization**: `Authorization.consumed` flag is set
   atomically with dispatch creation. Idempotency check happens BEFORE consumption
   check, so duplicate dispatches with the same key return the cached result.

3. **Idempotency by key**: `idempotency_keys` table + `dispatches.idempotency_key`
   check. Same key + envelope → cached dispatch; different key → new dispatch (if
   authorization not consumed).

4. **Tamper-evident evidence**: `evidence` table with hash chain — each entry's
   `prev_digest` is the previous `chain_digest`, `chain_digest` is
   SHA-256(evidence_digest + prev_digest). Append-only (no DELETE).

5. **Crash recovery**: `crash_and_recover()` simulates process termination —
   snapshots state, reopens connection, verifies WAL-recovered state consistency.
   Subprocess test (`test_subprocess_crash_and_recover`) verifies state survives
   actual process exit.

## Important limitations

- SQLite is a transactional substitute for PostgreSQL, not PostgreSQL itself.
  Production deployment should use PostgreSQL with equivalent isolation levels.
- `register_authenticated_identity()` simulates a Decision Plane / Clerk boundary.
  It is NOT an independently enforced production Decision Plane.
- In-memory state is persisted to SQLite but has no external replication or
  point-in-time recovery beyond WAL.

## Reproduced LOICI-03.1 findings

All LOICI-03.1 security findings are reproduced as regression tests:
- LLM cannot self-attest as human (unauthenticated identity rejected)
- Cross-tenant access denied
- Document version immutability after freeze
- Authorization single-consumption
- Webhook forgery/replay rejection
- Evidence append-only hash chain

**Track A verdict: COMPLETE** (20 tests pass; PostgreSQL substitution documented)
