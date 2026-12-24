"""LOICI-03 Phase F — Synthetic end-to-end demonstration (non-binding prototype).

Flow:
  1. User requests an agreement through Weaver (simulated)
  2. Weaver generates a document (stdlib DOCX via docgen_feasibility)
  3. User reviews and approves contents (simulated human decision)
  4. Decision Plane evaluates the proposed signature operation (budget/entitlement/authz)
  5. Sign Gateway submits the operation to the mock provider (12 contracts)
  6. Simulated signature events update agreement state (webhook)
  7. Completed evidence package available for inspection

NON-BINDING ENGINEERING PROTOTYPE. No real agreements, recipients, or legally
binding signatures. Synthetic documents and mock identities only.
"""

from __future__ import annotations

import hashlib
import hmac
import json
import time

from docgen_feasibility import build_docx, document_digest
from sign_gateway import EnvelopeStatus, SignGateway, canonical_json


class WeaverFrontend:
    """Simulated Weaver UI layer (research stub)."""

    def request_agreement(self, content: str) -> dict:
        print("[Weaver] User requests agreement:")
        print(f"  content: {content!r}")
        return {"content": content, "requested_at": time.time()}

    def present_for_review(self, docx_bytes: bytes, digest: str) -> bool:
        print("[Weaver] Presenting generated document for user review:")
        print(f"  size: {len(docx_bytes)} bytes, SHA-256: {digest}")
        # Simulated user approval (human action)
        print("[User] Reviewed and APPROVED document contents.")
        return True


class DecisionPlane:
    """Independent authorization authority (research stub)."""

    def __init__(self, sign_gateway: SignGateway):
        self.sg = sign_gateway
        self.decisions: list[dict] = []

    def evaluate(self, envelope_id: str, user_id: str, tenant_id: str,
                 budget_code: str, expiration: float,
                 document_digest: str, recipient_set: list) -> dict:
        print("[Decision Plane] Evaluating signature operation:")
        print(f"  envelope: {envelope_id[:8]}... user: {user_id} tenant: {tenant_id}")
        print(f"  document_digest: {document_digest[:12]}... budget: {budget_code}")
        # Authorization binds to exact digest + recipient set + operation + tenant + budget + expiration
        bindings = {
            "document_digest": document_digest,
            "recipient_set": recipient_set,
            "operation": "signature_request",
            "tenant_id": tenant_id,
            "budget_code": budget_code,
            "expiration": expiration,
        }
        authorization_digest = hashlib.sha256(
            json.dumps(bindings, sort_keys=True).encode()
        ).hexdigest()
        decision = {
            "envelope_id": envelope_id,
            "authorizing_actor": user_id,
            "decision": "ALLOW",
            "authorization_digest": authorization_digest,
            "bindings": bindings,
            "decided_at": time.time(),
        }
        self.decisions.append(decision)
        print(f"[Decision Plane] ALLOW (authorization_digest: {authorization_digest[:12]}...)")
        return decision


def run_demo() -> dict:
    sg = SignGateway()
    sg.register_authenticated_identity("user-1", "t1")  # Decision Plane establishes verified human

    weaver = WeaverFrontend()
    dp = DecisionPlane(sg)

    # 1. User requests an agreement through Weaver
    request = weaver.request_agreement(
        "Services Agreement between Acme Corp (Licensee) and Supplier LLC (Licensor), "
        "twelve-month term, effective on signature."
    )

    # 2. Weaver generates a document (stdlib DOCX)
    paragraphs = [
        "SERVICES AGREEMENT",
        "This Agreement is made between Acme Corp (\"Licensee\") and Supplier LLC (\"Licensor\").",
        "Term: twelve (12) months from the Effective Date.",
        "Licensee shall pay Licensor the fees set out in Schedule A.",
        "Either party may terminate upon thirty (30) days' written notice.",
    ]
    tables = [[["Party", "Role", "Signature"], ["Acme Corp", "Licensee", ""],
               ["Supplier LLC", "Licensor", ""]]]
    docx_bytes = build_docx(paragraphs, tables, "Services Agreement")
    digest = document_digest(docx_bytes)

    # 3. User reviews and approves contents
    approved = weaver.present_for_review(docx_bytes, digest)
    assert approved, "document not approved"

    # 4. Decision Plane evaluates the proposed signature operation
    recipient_set = [
        {"recipient_ref": "alice", "role": "signer", "signing_order": 1, "tenant": "t1"},
        {"recipient_ref": "bob", "role": "signer", "signing_order": 2, "tenant": "t1"},
    ]
    decision = dp.evaluate(
        envelope_id="env-demo-001",
        user_id="user-1",
        tenant_id="t1",
        budget_code="budget-legal",
        expiration=time.time() + 3600,
        document_digest=digest,
        recipient_set=recipient_set,
    )
    assert decision["decision"] == "ALLOW"

    # 5. Sign Gateway submits operation to mock provider (12 contracts)
    doc = sg.prepare_document(docx_bytes, tenant_id="t1",
                              content_type="application/vnd.openxmlformats-officedocument.wordprocessingml.document",
                              acting_user="user-1")
    assert doc["document_digest"] == digest, "digest mismatch at Sign Gateway"

    ver = sg.create_version(doc["document_id"], docx_bytes, "t1", acting_user="user-1")
    assert ver["digest"] == digest, "version digest must match document digest"

    r1 = sg.register_recipient("alice@acme.example", "Alice", "signer", "email", "t1", acting_user="user-1")
    r2 = sg.register_recipient("bob@supplier.example", "Bob", "signer", "email", "t1", acting_user="user-1")

    env = sg.create_envelope(
        ver["document_version_id"],
        [{"recipient_ref": r1["recipient_id"], "role": "signer", "signing_order": 1},
         {"recipient_ref": r2["recipient_id"], "role": "signer", "signing_order": 2}],
        [], "t1", "budget-legal", time.time() + 3600, "idem-demo", acting_user="user-1",
    )
    sg.envelopes[env["envelope_id"]].transition_to(EnvelopeStatus.AWAITING_AUTHORIZATION)

    # Explicit authorization (human only — Decision Plane, not LLM)
    auth = sg.authorize(env["envelope_id"], "user-1", "t1", "budget-legal",
                        time.time() + 3600, acting_user="user-1")

    dispatch = sg.dispatch(env["envelope_id"], auth["authorization_id"], "idem-demo", acting_user="user-1")

    # 6. Simulated signature events update agreement state (webhook)
    payload = {"envelope_id": env["envelope_id"], "event_type": "signed"}
    body = canonical_json(payload)
    sig = hmac.new(sg.webhook_secret.encode(), body, hashlib.sha256).hexdigest()
    event = sg.process_webhook_event(payload, sig, time.time())
    assert event["status"] == "processed"
    assert sg.envelopes[env["envelope_id"]].status == EnvelopeStatus.COMPLETED

    # 7. Completed evidence package available for inspection
    signed = sg.retrieve_signed_document(env["envelope_id"], "t1", "user-1")
    evidence = sg.archive_evidence(env["envelope_id"], "user-1")

    evidence_package = {
        "envelope_id": env["envelope_id"],
        "envelope_digest": env["envelope_digest"],
        "document_digest": digest,
        "version_id": ver["document_version_id"],
        "authorization_id": auth["authorization_id"],
        "authorization_digest": auth["authorization_digest"],
        "dispatch_id": dispatch["dispatch_id"],
        "provider_envelope_ref": dispatch["provider_envelope_ref"],
        "signed_document_ref": signed["signed_document_ref"],
        "signed_pdf_digest": signed["signed_pdf_digest"],
        "audit_trail_ref": signed["audit_trail_ref"],
        "evidence_id": evidence["evidence_id"],
        "evidence_digest": evidence["evidence_digest"],
        "decision": decision,
        "status": sg.envelopes[env["envelope_id"]].status.value,
    }

    print("\n=== EVIDENCE PACKAGE ===")
    print(json.dumps(evidence_package, indent=2))
    print("\n[NON-BINDING PROTOTYPE — no real agreement or legally binding signature]")
    return evidence_package


if __name__ == "__main__":
    pkg = run_demo()
    assert pkg["status"] == "completed"
    assert pkg["evidence_id"] and pkg["evidence_digest"]
    print("\ndemo: synthetic end-to-end flow complete")
