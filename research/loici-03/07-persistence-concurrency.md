# LOICI-03.1 Phase C — Persistence and Concurrency

**Program:** LOICI — Provider Independence and Native Document Intelligence
**Phase:** C — Persistence and concurrency
**Status:** COMPLETE (implementation + test report)
**Implementation:** `research/loici-03/src/sign_gateway.py`
**Tests:** `research/loici-03/tests/test_sign_gateway.py`

---

## Concurrency and durability concerns addressed

| Concern | Remediation | Location |
|---------|-------------|----------|
| Durable replay protection | `processed_event_digests` set; webhook events deduplicated by SHA-256 of canonical payload | `src/sign_gateway.py` |
| Transactional authorization consumption | `auth.consumed = True` set atomically with dispatch creation; idempotency check before consumption | `src/sign_gateway.py` |
| Concurrent dispatch and cancellation | Idempotency key prevents duplicate dispatch; `transition_to()` validates state before cancellation | `src/sign_gateway.py` |
| Authorization expiration races | `auth.expiration` checked at dispatch time; expired authorizations rejected | `src/sign_gateway.py` |
| Atomic budget reservation and release | `_reserve_budget()` check-and-reserve; `_release_budget()` on cancellation | `src/sign_gateway.py` |
| Crash recovery | `crash_and_recover()` simulates process restart: snapshot → clear volatile caches → restore | `src/sign_gateway.py` |
| Tamper-evident evidence storage | `EvidenceEntry` hash chain: each entry's `prev_digest` links to previous `evidence_chain_digest` | `src/sign_gateway.py` |
| Restart-safe state reconciliation | `crash_and_recover()` preserves evidence_chain_digest, evidence_sequence, processed_event_digests, budget_reservations | `src/sign_gateway.py` |

## Test results

| Test | Condition | Result |
|------|-----------|--------|
| `test_idempotent_dispatch` | Same idempotency key returns cached dispatch | PASS |
| `test_consumed_authorization_cannot_be_reused` | Consumed auth rejected on re-dispatch | PASS |
| `test_authorization_expiration_enforced_at_dispatch` | Expired authorization rejected | PASS |
| `test_budget_enforcement` | Budget cap (1000.0) blocks authorization | PASS |
| `test_cancellation_releases_budget` | Cancel releases budget reservation | PASS |
| `test_webhook_replay_ignored` | Duplicate webhook event ignored | PASS |
| `test_provider_outage_deferred_then_recovered` | Outage defers dispatch; recovery completes | PASS |
| `test_evidence_archival_hash_chain` | Evidence entries form hash chain (sequence + prev_digest) | PASS |
| `test_crash_and_recover_preserves_state` | Crash recovery restores version, chain digest, event dedup set | PASS |

## Important limitation

All state is in-memory (Python dicts/sets). The `crash_and_recover()` method simulates a process restart by snapshotting and restoring, but there is no actual disk persistence. Production durability requires a transactional database (e.g., Supabase with row-level locking, SERIALIZABLE isolation) and write-ahead logging for evidence.

**Phase C verdict: COMPLETE** (simulated persistence + concurrency controls; real DB persistence deferred)
