"""Authorization and isolation tests for the hardened Sign Gateway.

Run: PYTHONPATH=src python3 -m unittest discover -s tests

Security properties tested:
  * Identity is established by Decision Plane (register_authenticated_identity);
    callers/LLMs cannot self-attest.
  * Identity is bound to tenant membership; cross-tenant access is rejected.
  * Authorizations are single-consumption; dispatch consumes them.
  * Envelope state transitions are validated.
  * Webhook events require valid HMAC, correct typing, and replay dedup.
  * Evidence is append-only with tamper-evident hash chain.
"""

from __future__ import annotations

import dataclasses
import hashlib
import hmac
import time
import unittest

from sign_gateway import (
    EnvelopeStatus,
    Identity,
    SignGateway,
    canonical_json,
)


class TestSignGateway(unittest.TestCase):
    def setUp(self):
        self.gw = SignGateway()
        # Decision Plane establishes authenticated principals (simulating Clerk);
        # callers/LLMs cannot register themselves.
        self.gw.register_authenticated_identity("user-1", "t1")
        self.gw.register_authenticated_identity("user-2", "t2")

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
        self.gw.envelopes[env["envelope_id"]].transition_to(EnvelopeStatus.AWAITING_AUTHORIZATION)
        return env["envelope_id"], ver

    # --- signer integrity ------------------------------------------------

    def test_identity_is_immutable(self):
        a = Identity(user_id="user-1", tenant_id="t1")
        with self.assertRaises(dataclasses.FrozenInstanceError):
            a.user_id = "someone-else"

    def test_unauthenticated_user_cannot_authorize(self):
        eid, _ = self._envelope()
        with self.assertRaises(PermissionError):
            self.gw.authorize(eid, "llm-1", "t1", "bc", time.time() + 3600)

    def test_cross_tenant_authorization_denied(self):
        eid, _ = self._envelope(tenant_id="t1", acting_user="user-1")
        with self.assertRaises(PermissionError):
            self.gw.authorize(eid, "user-2", "t2", "bc", time.time() + 3600, acting_user="user-2")

    def test_registered_human_can_authorize(self):
        eid, _ = self._envelope()
        auth = self.gw.authorize(eid, "user-1", "t1", "bc", time.time() + 3600)
        self.assertIn("authorization_id", auth)
        self.assertIn("authorization_digest", auth)

    def test_acting_user_mismatch_rejected(self):
        eid, _ = self._envelope()
        with self.assertRaises(PermissionError):
            self.gw.authorize(eid, "user-1", "t1", "bc", time.time() + 3600, acting_user="user-2")

    # --- isolation / execution ------------------------------------------

    def test_cross_tenant_retrieval_denied(self):
        eid, _ = self._envelope()
        self.gw.authorize(eid, "user-1", "t1", "bc", time.time() + 3600)
        with self.assertRaises(PermissionError):
            self.gw.retrieve_signed_document(eid, "t2", "user-2")

    def test_document_digest_binding(self):
        doc = self.gw.prepare_document(b"doc", tenant_id="t1", acting_user="user-1")
        v1 = self.gw.create_version(doc["document_id"], b"doc", "t1", acting_user="user-1")
        v2 = self.gw.create_version(doc["document_id"], b"doc-modified", "t1", acting_user="user-1")
        self.assertNotEqual(v1["digest"], v2["digest"])
        self.assertEqual(v1["digest"], doc["document_digest"])

    def test_version_immutable_after_freeze(self):
        doc = self.gw.prepare_document(b"doc", tenant_id="t1", acting_user="user-1")
        ver = self.gw.create_version(doc["document_id"], b"doc", "t1", acting_user="user-1")
        vobj = self.gw.versions[ver["document_version_id"]]
        with self.assertRaises(AttributeError):
            vobj.digest = "tampered"

    def test_recipient_dedup_by_email_and_tenant(self):
        r1 = self.gw.register_recipient(
            "a@example.com", "Alice", "signer", "email", "t1", acting_user="user-1",
        )
        r2 = self.gw.register_recipient(
            "a@example.com", "Alice-Changed", "signer", "email", "t1", acting_user="user-1",
        )
        self.assertEqual(r1["recipient_id"], r2["recipient_id"])

    def test_authorization_expiration_enforced_at_dispatch(self):
        eid, _ = self._envelope()
        auth = self.gw.authorize(eid, "user-1", "t1", "bc", time.time() - 1)
        with self.assertRaises(RuntimeError):
            self.gw.dispatch(eid, auth["authorization_id"], "idem", acting_user="user-1")

    def test_idempotent_dispatch(self):
        eid, _ = self._envelope()
        auth = self.gw.authorize(eid, "user-1", "t1", "bc", time.time() + 3600)
        d1 = self.gw.dispatch(eid, auth["authorization_id"], "idem-x", acting_user="user-1")
        d2 = self.gw.dispatch(eid, auth["authorization_id"], "idem-x", acting_user="user-1")
        self.assertEqual(d1["dispatch_id"], d2["dispatch_id"])

    def test_consumed_authorization_cannot_be_reused(self):
        eid, _ = self._envelope()
        auth = self.gw.authorize(eid, "user-1", "t1", "bc", time.time() + 3600)
        self.gw.dispatch(eid, auth["authorization_id"], "idem-x", acting_user="user-1")
        with self.assertRaises(PermissionError):
            self.gw.dispatch(eid, auth["authorization_id"], "idem-y", acting_user="user-1")

    def test_authorization_envelope_mismatch_rejected(self):
        eid1, _ = self._envelope()
        eid2, _ = self._envelope(doc_content=b"different agreement")
        auth1 = self.gw.authorize(eid1, "user-1", "t1", "bc", time.time() + 3600)
        auth2 = self.gw.authorize(eid2, "user-1", "t1", "bc", time.time() + 3600)
        with self.assertRaises(ValueError):
            self.gw.dispatch(eid2, auth1["authorization_id"], "idem", acting_user="user-1")

    def test_unauthenticated_dispatch_denied(self):
        eid, _ = self._envelope()
        auth = self.gw.authorize(eid, "user-1", "t1", "bc", time.time() + 3600)
        with self.assertRaises(PermissionError):
            self.gw.dispatch(eid, auth["authorization_id"], "idem", acting_user="llm-1")

    def test_webhook_forgery_rejected(self):
        result = self.gw.process_webhook_event(
            {"envelope_id": "x", "event_type": "signed"}, "bad-sig", time.time()
        )
        self.assertEqual(result["status"], "rejected")

    def test_webhook_malformed_rejected(self):
        result = self.gw.process_webhook_event({"foo": "bar"}, "sig", time.time())
        self.assertEqual(result["status"], "rejected")

    def test_webhook_invalid_event_type_rejected(self):
        sig = hmac.new(
            self.gw.webhook_secret.encode(),
            canonical_json({"envelope_id": "x", "event_type": "bogus"}),
            hashlib.sha256,
        ).hexdigest()
        result = self.gw.process_webhook_event(
            {"envelope_id": "x", "event_type": "bogus"}, sig, time.time()
        )
        self.assertEqual(result["status"], "rejected")

    def test_webhook_replay_ignored(self):
        eid, _ = self._envelope()
        auth = self.gw.authorize(eid, "user-1", "t1", "bc", time.time() + 3600)
        self.gw.dispatch(eid, auth["authorization_id"], "idem", acting_user="user-1")
        payload = {"envelope_id": eid, "event_type": "signed"}
        body = canonical_json(payload)
        sig = hmac.new(self.gw.webhook_secret.encode(), body, hashlib.sha256).hexdigest()
        r1 = self.gw.process_webhook_event(payload, sig, time.time())
        r2 = self.gw.process_webhook_event(payload, sig, time.time())
        self.assertEqual(r1["status"], "processed")
        self.assertEqual(r2["status"], "ignored")

    def test_provider_outage_deferred_then_recovered(self):
        eid, _ = self._envelope()
        auth = self.gw.authorize(eid, "user-1", "t1", "bc", time.time() + 3600)
        self.gw.set_provider_outage(True)
        with self.assertRaises(RuntimeError):
            self.gw.dispatch(eid, auth["authorization_id"], "idem", acting_user="user-1")
        self.gw.set_provider_outage(False)
        d = self.gw.dispatch(eid, auth["authorization_id"], "idem", acting_user="user-1")
        self.assertTrue(d is not None)
        rec = self.gw.recover(eid)
        self.assertTrue(rec["recovered"])

    def test_budget_enforcement(self):
        eid, _ = self._envelope()
        self.gw.budget_reservations["t1"] = 999.0
        with self.assertRaises(RuntimeError):
            self.gw.authorize(eid, "user-1", "t1", "bc", time.time() + 3600)

    def test_cancellation_releases_budget(self):
        eid, _ = self._envelope()
        auth = self.gw.authorize(eid, "user-1", "t1", "bc", time.time() + 3600)
        self.gw.dispatch(eid, auth["authorization_id"], "idem", acting_user="user-1")
        before = self.gw.budget_reservations.get("t1", 0)
        self.gw.cancel(eid, "t1", "user-1", "user request", acting_user="user-1")
        self.assertLess(self.gw.budget_reservations.get("t1", 0), before)

    def test_completed_envelope_cannot_cancel(self):
        eid, _ = self._envelope()
        auth = self.gw.authorize(eid, "user-1", "t1", "bc", time.time() + 3600)
        self.gw.dispatch(eid, auth["authorization_id"], "idem", acting_user="user-1")
        payload = {"envelope_id": eid, "event_type": "signed"}
        body = canonical_json(payload)
        sig = hmac.new(self.gw.webhook_secret.encode(), body, hashlib.sha256).hexdigest()
        self.gw.process_webhook_event(payload, sig, time.time())
        with self.assertRaises(RuntimeError):
            self.gw.cancel(eid, "t1", "user-1", "late", acting_user="user-1")

    def test_invalid_envelope_transition_rejected(self):
        eid, _ = self._envelope()
        env = self.gw.envelopes[eid]
        # already at AWAITING_AUTHORIZATION; cannot go back to DRAFT
        with self.assertRaises(ValueError):
            env.transition_to(EnvelopeStatus.DRAFT)

    def test_evidence_archival_hash_chain(self):
        eid, _ = self._envelope()
        auth = self.gw.authorize(eid, "user-1", "t1", "bc", time.time() + 3600)
        self.gw.dispatch(eid, auth["authorization_id"], "idem", acting_user="user-1")
        arch1 = self.gw.archive_evidence(eid, "user-1")
        self.assertIn("evidence_id", arch1)
        self.assertIn("evidence_digest", arch1)
        self.assertIn("sequence", arch1)
        self.assertEqual(arch1["sequence"], 1)
        self.assertIsNone(arch1["prev_digest"])
        # second evidence entry chains to first
        arch2 = self.gw.archive_evidence(eid, "user-1")
        self.assertEqual(arch2["sequence"], 2)
        self.assertIsNotNone(arch2["prev_digest"])
        # append-only: no delete
        self.assertNotIn("delete", dir(self.gw.evidence))

    def test_crash_and_recover_preserves_state(self):
        eid, _ = self._envelope()
        auth = self.gw.authorize(eid, "user-1", "t1", "bc", time.time() + 3600)
        self.gw.dispatch(eid, auth["authorization_id"], "idem", acting_user="user-1")
        self.gw.archive_evidence(eid, "user-1")
        rec = self.gw.crash_and_recover()
        self.assertGreaterEqual(rec["restored_version"], 1)
        self.assertIsNotNone(rec["evidence_chain_digest"])


if __name__ == "__main__":
    unittest.main()
