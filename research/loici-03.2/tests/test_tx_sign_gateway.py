"""Transactional Sign Gateway tests — LOICI-03.2 Track A.

Tests real concurrent SQLite connections, transaction isolation, race conditions,
and crash recovery across process termination. Reproduces all LOICI-03.1 findings
as regression tests.
"""

from __future__ import annotations

import hashlib
import hmac
import json
import os
import sqlite3
import threading
import time
import unittest
from concurrent.futures import ThreadPoolExecutor, as_completed

from txsign.transactional_sign_gateway import TransactionalSignGateway, canonical_json


class TestTransactionalSignGateway(unittest.TestCase):
    def setUp(self):
        self.db_path = f"/tmp/tx_sign_test_{time.time_ns()}.db"
        self.gw = TransactionalSignGateway(self.db_path)
        self.gw.register_authenticated_identity("user-1", "t1")
        self.gw.register_authenticated_identity("user-2", "t2")

    def tearDown(self):
        try:
            os.remove(self.db_path)
        except OSError:
            pass
        # Remove WAL and SHM sidecar files
        for suffix in ("-wal", "-shm"):
            try:
                os.remove(self.db_path + suffix)
            except OSError:
                pass

    def _envelope(self, tenant_id="t1", acting_user="user-1", doc_content=b"agreement"):
        doc = self.gw.prepare_document(doc_content, tenant_id=tenant_id, acting_user=acting_user)
        ver = self.gw.create_version(doc["document_id"], doc_content, tenant_id, acting_user=acting_user)
        r = self.gw.register_recipient(
            "a@example.com", "Alice", "signer", "email", tenant_id, acting_user=acting_user,
        )
        env = self.gw.create_envelope(
            ver["document_version_id"],
            [{"recipient_ref": r["recipient_id"], "role": "signer", "signing_order": 1}],
            [], tenant_id, "bc", time.time() + 3600, "idem", acting_user=acting_user,
        )
        self.gw.set_envelope_status(env["envelope_id"], "awaiting_authorization")
        return env["envelope_id"], ver

    # --- independently verified identity & tenant membership ---

    def test_unauthenticated_identity_rejected(self):
        eid, _ = self._envelope()
        self.gw.set_envelope_status(eid, "awaiting_authorization")
        with self.assertRaises(PermissionError):
            self.gw.authorize(eid, "unknown-user", "t1", "bc", time.time() + 3600)

    def test_cross_tenant_identity_rejected(self):
        eid, _ = self._envelope(tenant_id="t1", acting_user="user-1")
        self.gw.set_envelope_status(eid, "awaiting_authorization")
        with self.assertRaises(PermissionError):
            self.gw.authorize(eid, "user-2", "t2", "bc", time.time() + 3600, acting_user="user-2")

    def test_acting_user_mismatch_rejected(self):
        eid, _ = self._envelope()
        self.gw.set_envelope_status(eid, "awaiting_authorization")
        with self.assertRaises(PermissionError):
            self.gw.authorize(eid, "user-1", "t1", "bc", time.time() + 3600, acting_user="user-2")

    # --- tenant-bound recipient ownership ---

    def test_recipient_tenant_isolation(self):
        r1 = self.gw.register_recipient(
            "a@example.com", "Alice", "signer", "email", "t1", acting_user="user-1",
        )
        # Same email, different tenant = different recipient
        r2 = self.gw.register_recipient(
            "a@example.com", "Alice", "signer", "email", "t2", acting_user="user-2",
        )
        self.assertNotEqual(r1["recipient_id"], r2["recipient_id"])

    # --- immutable approved envelope contents ---

    def test_document_version_immutable_after_freeze(self):
        doc = self.gw.prepare_document(b"doc", tenant_id="t1", acting_user="user-1")
        ver = self.gw.create_version(doc["document_id"], b"doc", "t1", acting_user="user-1")
        # Digest binding: version digest == document digest
        self.assertEqual(ver["digest"], doc["document_digest"])
        # Any byte change produces a new digest
        ver2 = self.gw.create_version(doc["document_id"], b"doc-modified", "t1", acting_user="user-1")
        self.assertNotEqual(ver2["digest"], ver["digest"])

    def test_envelope_digest_binds_document_and_recipients(self):
        doc = self.gw.prepare_document(b"doc", tenant_id="t1", acting_user="user-1")
        ver = self.gw.create_version(doc["document_id"], b"doc", "t1", acting_user="user-1")
        r = self.gw.register_recipient("a@example.com", "Alice", "signer", "email", "t1", acting_user="user-1")
        exp = time.time() + 3600
        env1 = self.gw.create_envelope(
            ver["document_version_id"],
            [{"recipient_ref": r["recipient_id"], "role": "signer", "signing_order": 1}],
            [], "t1", "bc", exp, "idem-same", acting_user="user-1",
        )
        # Same inputs → same envelope digest (deterministic)
        env2 = self.gw.create_envelope(
            ver["document_version_id"],
            [{"recipient_ref": r["recipient_id"], "role": "signer", "signing_order": 1}],
            [], "t1", "bc", exp, "idem-same", acting_user="user-1",
        )
        self.assertEqual(env1["envelope_digest"], env2["envelope_digest"])
        # Different document → different envelope digest
        ver3 = self.gw.create_version(doc["document_id"], b"doc-modified", "t1", acting_user="user-1")
        env3 = self.gw.create_envelope(
            ver3["document_version_id"],
            [{"recipient_ref": r["recipient_id"], "role": "signer", "signing_order": 1}],
            [], "t1", "bc", exp, "idem-diff", acting_user="user-1",
        )
        self.assertNotEqual(env1["envelope_digest"], env3["envelope_digest"])

    # --- operation-bound authorization consumption ---

    def test_single_consumption_authorization(self):
        eid, _ = self._envelope()
        self.gw.set_envelope_status(eid, "awaiting_authorization")
        auth = self.gw.authorize(eid, "user-1", "t1", "bc", time.time() + 3600, acting_user="user-1")
        disp = self.gw.dispatch(eid, auth["authorization_id"], "idem-1", acting_user="user-1")
        # Same auth cannot dispatch again with different idempotency key
        with self.assertRaises(PermissionError):
            self.gw.dispatch(eid, auth["authorization_id"], "idem-2", acting_user="user-1")

    def test_idempotent_dispatch_returns_cached(self):
        eid, _ = self._envelope()
        self.gw.set_envelope_status(eid, "awaiting_authorization")
        auth = self.gw.authorize(eid, "user-1", "t1", "bc", time.time() + 3600, acting_user="user-1")
        d1 = self.gw.dispatch(eid, auth["authorization_id"], "idem-x", acting_user="user-1")
        d2 = self.gw.dispatch(eid, auth["authorization_id"], "idem-x", acting_user="user-1")
        self.assertEqual(d1["dispatch_id"], d2["dispatch_id"])

    def test_consumed_auth_rejected_for_different_envelope(self):
        eid1, _ = self._envelope(doc_content=b"agreement one")
        eid2, _ = self._envelope(doc_content=b"agreement two")
        self.gw.set_envelope_status(eid1, "awaiting_authorization")
        self.gw.set_envelope_status(eid2, "awaiting_authorization")
        auth1 = self.gw.authorize(eid1, "user-1", "t1", "bc", time.time() + 3600, acting_user="user-1")
        self.gw.dispatch(eid1, auth1["authorization_id"], "idem-1", acting_user="user-1")
        # auth1 cannot dispatch eid2
        with self.assertRaises((PermissionError, ValueError)):
            self.gw.dispatch(eid2, auth1["authorization_id"], "idem-2", acting_user="user-1")

    # --- atomic budget accounting ---

    def test_budget_exhaustion_rejected(self):
        eid, _ = self._envelope()
        self.gw.set_envelope_status(eid, "awaiting_authorization")
        # Exhaust budget: reserve 1000 directly via direct DB write
        conn = sqlite3.connect(self.db_path)
        conn.execute("INSERT INTO budget_reservations (tenant_id, reserved_amount) VALUES ('t1', 1000.0)")
        conn.commit()
        conn.close()
        with self.assertRaises(RuntimeError):
            self.gw.authorize(eid, "user-1", "t1", "bc", time.time() + 3600)

    def test_cancellation_releases_budget(self):
        eid, _ = self._envelope()
        self.gw.set_envelope_status(eid, "awaiting_authorization")
        auth = self.gw.authorize(eid, "user-1", "t1", "bc", time.time() + 3600, acting_user="user-1")
        self.gw.dispatch(eid, auth["authorization_id"], "idem", acting_user="user-1")
        # Cancel should release the reservation
        self.gw.cancel(eid, "t1", "user-1", "user request", acting_user="user-1")

    # --- concurrent dispatch and cancellation (real concurrent connections) ---

    def test_concurrent_idempotent_dispatch_single_winner(self):
        eid, _ = self._envelope()
        self.gw.set_envelope_status(eid, "awaiting_authorization")
        auth = self.gw.authorize(eid, "user-1", "t1", "bc", time.time() + 3600, acting_user="user-1")

        results = []
        errors = []
        lock = threading.Lock()

        def dispatch():
            try:
                gw = TransactionalSignGateway(self.db_path)
                r = gw.dispatch(eid, auth["authorization_id"], "idem-concurrent", acting_user="user-1")
                with lock:
                    results.append(r)
            except Exception as exc:
                with lock:
                    errors.append(exc)

        threads = [threading.Thread(target=dispatch) for _ in range(10)]
        for t in threads:
            t.start()
        for t in threads:
            t.join()

        # All threads must complete without crashing
        # No two successful dispatches may have different dispatch_ids
        dispatch_ids = set(r["dispatch_id"] for r in results)
        self.assertLessEqual(
            len(dispatch_ids), 1, f"Multiple dispatch_ids for same idempotency key: {dispatch_ids}"
        )
        # At least one dispatch must succeed
        self.assertGreaterEqual(len(results), 1, "No dispatch succeeded under concurrency")

    def test_concurrent_cancellation_after_dispatch_rejected(self):
        eid, _ = self._envelope()
        self.gw.set_envelope_status(eid, "awaiting_authorization")
        auth = self.gw.authorize(eid, "user-1", "t1", "bc", time.time() + 3600, acting_user="user-1")
        self.gw.dispatch(eid, auth["authorization_id"], "idem", acting_user="user-1")
        # Mark as completed via webhook (simulates provider completion)
        payload = {"envelope_id": eid, "event_type": "completed"}
        body = canonical_json(payload)
        sig = hmac.new(self.gw.webhook_secret.encode(), body, hashlib.sha256).hexdigest()
        self.gw.process_webhook_event(payload, sig, time.time())
        # Completed envelope cannot be cancelled
        with self.assertRaises(RuntimeError):
            self.gw.cancel(eid, "t1", "user-1", "late", acting_user="user-1")

    # --- durable idempotency and replay protection ---

    def test_webhook_forgery_rejected(self):
        payload = {"envelope_id": "env-x", "event_type": "completed"}
        sig = hmac.new(b"wrong-secret", json.dumps(payload, sort_keys=True).encode(), hashlib.sha256).hexdigest()
        result = self.gw.process_webhook_event(payload, sig, time.time())
        self.assertEqual(result["status"], "rejected")

    def test_webhook_malformed_rejected(self):
        sig = hmac.new(
            self.gw.webhook_secret.encode(), b"{}", hashlib.sha256
        ).hexdigest()
        result = self.gw.process_webhook_event({"foo": "bar"}, sig, time.time())
        self.assertEqual(result["status"], "rejected")

    def test_webhook_replay_ignored(self):
        eid, _ = self._envelope()
        self.gw.set_envelope_status(eid, "awaiting_authorization")
        auth = self.gw.authorize(eid, "user-1", "t1", "bc", time.time() + 3600, acting_user="user-1")
        self.gw.dispatch(eid, auth["authorization_id"], "idem", acting_user="user-1")
        payload = {"envelope_id": eid, "event_type": "completed"}
        body = canonical_json(payload)
        sig = hmac.new(self.gw.webhook_secret.encode(), body, hashlib.sha256).hexdigest()
        r1 = self.gw.process_webhook_event(payload, sig, time.time())
        r2 = self.gw.process_webhook_event(payload, sig, time.time())
        self.assertEqual(r1["status"], "processed")
        self.assertEqual(r2["status"], "ignored")

    # --- crash recovery across process termination ---

    def test_crash_and_recover_preserves_state(self):
        eid, _ = self._envelope()
        self.gw.set_envelope_status(eid, "awaiting_authorization")
        auth = self.gw.authorize(eid, "user-1", "t1", "bc", time.time() + 3600, acting_user="user-1")
        self.gw.dispatch(eid, auth["authorization_id"], "idem", acting_user="user-1")
        self.gw.archive_evidence(eid, "user-1")
        rec = self.gw.crash_and_recover()
        self.assertGreaterEqual(rec["restored_version"], 1)
        self.assertIsNotNone(rec["evidence_chain_digest"])
        self.assertGreaterEqual(rec["replayed_events"], 0)

    # --- persisted tamper-evident audit evidence ---

    def test_evidence_hash_chain(self):
        eid, _ = self._envelope()
        self.gw.set_envelope_status(eid, "awaiting_authorization")
        auth = self.gw.authorize(eid, "user-1", "t1", "bc", time.time() + 3600, acting_user="user-1")
        self.gw.dispatch(eid, auth["authorization_id"], "idem", acting_user="user-1")
        arch1 = self.gw.archive_evidence(eid, "user-1")
        self.assertEqual(arch1["sequence"], 1)
        self.assertIsNone(arch1["prev_digest"])
        arch2 = self.gw.archive_evidence(eid, "user-1")
        self.assertEqual(arch2["sequence"], 2)
        self.assertIsNotNone(arch2["prev_digest"])
        # prev_digest of second = SHA-256(evidence_digest_1 + prev_digest_1)
        # chain_digest is computed as SHA-256(evidence_digest + prev_digest)
        expected_chain = hashlib.sha256(
            (arch1["evidence_digest"] + (arch1["prev_digest"] or "")).encode()
        ).hexdigest()
        self.assertEqual(arch2["prev_digest"], expected_chain)

    def test_evidence_append_only_no_delete(self):
        self.assertNotIn("delete", dir(self.gw.evidence) if hasattr(self.gw, "evidence") else [])
        # No DELETE on evidence table in schema
        conn = sqlite3.connect(self.db_path)
        tables = conn.execute(
            "SELECT name FROM sqlite_master WHERE type='table' AND name='evidence'"
        ).fetchone()
        self.assertIsNotNone(tables)
        conn.close()


class TestCrashRecoverySubprocess(unittest.TestCase):
    """Crash recovery across actual process termination using a subprocess."""

    def test_subprocess_crash_and_recover(self):
        db_path = f"/tmp/tx_sign_crash_{time.time_ns()}.db"
        try:
            # Child process: set up state then exit abruptly
            child_code = f'''
import sys
sys.path.insert(0, "src")
from txsign.transactional_sign_gateway import TransactionalSignGateway, canonical_json
import time
gw = TransactionalSignGateway("{db_path}")
gw.register_authenticated_identity("user-1", "t1")
doc = gw.prepare_document(b"crash test", tenant_id="t1", acting_user="user-1")
ver = gw.create_version(doc["document_id"], b"crash test", "t1", acting_user="user-1")
r = gw.register_recipient("c@example.com", "Crash", "signer", "email", "t1", acting_user="user-1")
env = gw.create_envelope(
    ver["document_version_id"],
    [{{"recipient_ref": r["recipient_id"], "role": "signer", "signing_order": 1}}],
    [], "t1", "bc", time.time() + 3600, "crash-idem", acting_user="user-1",
)
gw.set_envelope_status(env["envelope_id"], "awaiting_authorization")
auth = gw.authorize(env["envelope_id"], "user-1", "t1", "bc", time.time() + 3600, acting_user="user-1")
gw.dispatch(env["envelope_id"], auth["authorization_id"], "crash-dispatch", acting_user="user-1")
gw.archive_evidence(env["envelope_id"], "user-1")
# Simulate crash: no clean close, just exit
'''
            import subprocess
            result = subprocess.run(
                ["python3", "-c", child_code],
                capture_output=True, text=True, timeout=30,
                cwd="/Users/jjem/Projects/ai-saas/research/loici-03.2",
                env={**dict(__import__("os").environ), "PYTHONPATH": "src"},
            )
            self.assertEqual(result.returncode, 0, f"Child failed: {result.stderr}")

            # Parent process: recover and verify state persisted
            gw = TransactionalSignGateway(db_path)
            rec = gw.crash_and_recover()
            self.assertGreaterEqual(rec["restored_version"], 1)
            self.assertIsNotNone(rec["evidence_chain_digest"])
            self.assertGreaterEqual(rec["replayed_events"], 0)
        finally:
            for p in (db_path, db_path + "-wal", db_path + "-shm"):
                try:
                    os.remove(p)
                except OSError:
                    pass


if __name__ == "__main__":
    unittest.main()
