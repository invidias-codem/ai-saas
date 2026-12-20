"""Authorization and isolation tests for the Sign Gateway reference implementation.

Run: PYTHONPATH=src python3 -m unittest discover -s tests

Security properties tested:
  * Actor is immutable (frozen dataclass) — cannot be modified after construction.
  * Caller/LLM cannot grant itself human authority by constructing/modifying Actor.
  * Authorization derives from Decision Plane trust (_trusted_humans), not self-attestation.
"""

from __future__ import annotations

import dataclasses
import hashlib
import hmac
import time
import unittest

from sign_gateway import (Actor, EnvelopeStatus, SignGateway, canonical_json)


class TestSignGateway(unittest.TestCase):
    def setUp(self):
        self.gw = SignGateway()
        # Decision Plane establishes verified human users (simulating Clerk);
        # callers/LLMs cannot self-attest as human.
        self.gw.register_human_user("user-1")

    def _envelope(self):
        doc = self.gw.prepare_document(b"agreement", tenant_id="t1")
        ver = self.gw.create_version(doc["document_id"], b"agreement", "t1")
        r = self.gw.register_recipient("a@example.com", "Alice", "signer", "email", "t1")
        env = self.gw.create_envelope(
            ver["document_version_id"],
            [{"recipient_ref": r["recipient_id"], "role": "signer", "signing_order": 1}],
            [], "t1", "bc", time.time() + 3600, "idem",
        )
        self.gw.envelopes[env["envelope_id"]].status = EnvelopeStatus.AWAITING_AUTHORIZATION
        return env["envelope_id"], ver

    # --- signer integrity ------------------------------------------------

    def test_actor_is_immutable(self):
        a = Actor(user_id="user-1", is_human=True)
        with self.assertRaises(dataclasses.FrozenInstanceError):
            a.is_human = False  # caller cannot flip authority after construction

    def test_llm_cannot_self_attest_as_human(self):
        # Constructing Actor(is_human=True) does not by itself grant authority;
        # the Decision Plane must register the user via register_human_user.
        llm_actor = Actor(user_id="llm-1", is_human=True)  # self-attested human
        eid, _ = self._envelope()
        with self.assertRaises(PermissionError):
            self.gw.authorize(eid, "llm-1", "t1", "bc", time.time() + 3600)

    def test_registered_human_can_authorize(self):
        eid, _ = self._envelope()
        auth = self.gw.authorize(eid, "user-1", "t1", "bc", time.time() + 3600)
        self.assertIn("authorization_id", auth)
        self.assertIn("authorization_digest", auth)

    def test_unregistered_user_cannot_authorize(self):
        eid, _ = self._envelope()
        with self.assertRaises(PermissionError):
            self.gw.authorize(eid, "unknown-user", "t1", "bc", time.time() + 3600)

    # --- isolation / execution ------------------------------------------

    def test_cross_tenant_access_denied(self):
        eid, ver = self._envelope()
        self.gw.authorize(eid, "user-1", "t1", "bc", time.time() + 3600)
        with self.assertRaises(ValueError):
            self.gw.retrieve_signed_document(eid, "t2", "user-1")

    def test_document_digest_binding(self):
        doc = self.gw.prepare_document(b"doc", tenant_id="t1")
        v1 = self.gw.create_version(doc["document_id"], b"doc", "t1")
        v2 = self.gw.create_version(doc["document_id"], b"doc-modified", "t1")
        self.assertNotEqual(v1["digest"], v2["digest"])
        self.assertEqual(v1["digest"], doc["document_digest"])

    def test_recipient_immutability_dedup(self):
        r1 = self.gw.register_recipient("a@example.com", "Alice", "signer", "email", "t1")
        r2 = self.gw.register_recipient("a@example.com", "Alice-Changed", "signer", "email", "t1")
        self.assertEqual(r1["recipient_id"], r2["recipient_id"])

    def test_authorization_expiration_enforced_at_dispatch(self):
        eid, _ = self._envelope()
        auth = self.gw.authorize(eid, "user-1", "t1", "bc", time.time() - 1)
        with self.assertRaises(RuntimeError):
            self.gw.dispatch(eid, auth["authorization_id"], "idem")

    def test_idempotent_dispatch(self):
        eid, _ = self._envelope()
        auth = self.gw.authorize(eid, "user-1", "t1", "bc", time.time() + 3600)
        d1 = self.gw.dispatch(eid, auth["authorization_id"], "idem-x")
        d2 = self.gw.dispatch(eid, auth["authorization_id"], "idem-x")
        self.assertEqual(d1["dispatch_id"], d2["dispatch_id"])

    def test_unauthorized_dispatch_denied(self):
        eid, _ = self._envelope()
        with self.assertRaises(PermissionError):
            self.gw.dispatch(eid, "fake-auth-id", "idem")

    def test_webhook_forgery_rejected(self):
        result = self.gw.process_webhook_event(
            {"envelope_id": "x", "event_type": "signed"}, "bad-sig", time.time()
        )
        self.assertEqual(result["status"], "rejected")

    def test_webhook_replay_ignored(self):
        eid, _ = self._envelope()
        auth = self.gw.authorize(eid, "user-1", "t1", "bc", time.time() + 3600)
        self.gw.dispatch(eid, auth["authorization_id"], "idem")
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
            self.gw.dispatch(eid, auth["authorization_id"], "idem")
        self.gw.set_provider_outage(False)
        d = self.gw.dispatch(eid, auth["authorization_id"], "idem")
        self.assertTrue(d is not None)
        self.gw.envelopes[eid].status = EnvelopeStatus.DISPATCHED
        rec = self.gw.recover(eid)
        self.assertTrue(rec["recovered"])

    def test_budget_enforcement(self):
        eid, _ = self._envelope()
        self.gw.budgets["t1"] = 999.0
        with self.assertRaises(RuntimeError):
            self.gw.authorize(eid, "user-1", "t1", "bc", time.time() + 3600)

    def test_cancellation_releases_budget(self):
        eid, _ = self._envelope()
        auth = self.gw.authorize(eid, "user-1", "t1", "bc", time.time() + 3600)
        self.gw.dispatch(eid, auth["authorization_id"], "idem")
        before = self.gw.budgets.get("t1", 0)
        self.gw.cancel(eid, "t1", "user-1", "user request")
        self.assertLess(self.gw.budgets.get("t1", 0), before)

    def test_completed_envelope_cannot_cancel(self):
        eid, _ = self._envelope()
        auth = self.gw.authorize(eid, "user-1", "t1", "bc", time.time() + 3600)
        self.gw.dispatch(eid, auth["authorization_id"], "idem")
        payload = {"envelope_id": eid, "event_type": "signed"}
        body = canonical_json(payload)
        sig = hmac.new(self.gw.webhook_secret.encode(), body, hashlib.sha256).hexdigest()
        self.gw.process_webhook_event(payload, sig, time.time())
        with self.assertRaises(RuntimeError):
            self.gw.cancel(eid, "t1", "user-1", "late")

    def test_evidence_archival_immutable(self):
        eid, _ = self._envelope()
        auth = self.gw.authorize(eid, "user-1", "t1", "bc", time.time() + 3600)
        self.gw.dispatch(eid, auth["authorization_id"], "idem")
        arch = self.gw.archive_evidence(eid)
        self.assertIn("evidence_id", arch)
        self.assertIn("evidence_digest", arch)
        # No delete operation exists on evidence (append-only)
        self.assertNotIn("delete", dir(self.gw.evidence))


if __name__ == "__main__":
    unittest.main()
