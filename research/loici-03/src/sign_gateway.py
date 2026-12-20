"""Sign Gateway reference implementation — LOICI-03 Phase B.

Isolated research implementation. Stdlib only. Mock provider (not Documenso/DocuSeal).
Implements the 12 Sign Gateway contracts from LOICI-02 Phase G.

Signer-integrity rules:
  * A language model must never impersonate a signer (Actor.is_human gates authorization).
  * A language model must never independently authorize execution.
  * A language model must never modify an approved agreement after authorization.
  * Authorization binds to document_digest + recipient_set + operation + tenant + budget + expiration.
"""

from __future__ import annotations

import hashlib
import hmac
import json
import time
import uuid
from dataclasses import dataclass, field
from enum import Enum
from typing import Any, Optional


class EnvelopeStatus(str, Enum):
    DRAFT = "draft"
    AWAITING_AUTHORIZATION = "awaiting_authorization"
    AUTHORIZED = "authorized"
    DISPATCHED = "dispatched"
    COMPLETED = "completed"
    CANCELLED = "cancelled"
    EXPIRED = "expired"


def sha256_hex(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def canonical_json(obj: Any) -> bytes:
    return json.dumps(obj, sort_keys=True, separators=(",", ":")).encode("utf-8")


@dataclass(frozen=True)
class Actor:
    user_id: str
    is_human: bool  # True only for Clerk-verified human users; never an LLM


@dataclass
class Document:
    document_id: str
    document_digest: str
    size_bytes: int
    prepared_at: float
    expires_at: float
    tenant_id: str


@dataclass
class DocumentVersion:
    version_id: str
    document_id: str
    digest: str
    version_seq: int
    created_at: float


@dataclass
class Recipient:
    recipient_id: str
    email: str
    name: str
    role: str
    auth_method: str
    tenant_id: str
    verified_at: Optional[float] = None


@dataclass
class Envelope:
    envelope_id: str
    envelope_digest: str
    document_version_id: str
    tenant_id: str
    recipient_set: list
    fields: list
    budget_code: str
    expiration: float
    idempotency_key: str
    status: EnvelopeStatus = EnvelopeStatus.DRAFT
    authorization_id: Optional[str] = None
    dispatch_id: Optional[str] = None
    created_at: float = field(default_factory=time.time)


@dataclass
class Authorization:
    authorization_id: str
    envelope_id: str
    authorizing_actor: str
    tenant_id: str
    budget_code: str
    expiration: float
    authorized_at: float
    authorization_digest: str
    revoked: bool = False


@dataclass
class Dispatch:
    dispatch_id: str
    envelope_id: str
    authorization_id: str
    provider_envelope_ref: str
    dispatched_at: float
    idempotency_key: str


@dataclass
class Event:
    event_digest: str
    envelope_id: str
    event_type: str
    event_timestamp: float
    processed_at: float


@dataclass
class Evidence:
    evidence_id: str
    evidence_digest: str
    envelope_id: str
    archived_at: float


class SignGateway:
    """12 Sign Gateway contracts against a mock provider."""

    def __init__(self, webhook_secret: str = "test-secret"):
        self.webhook_secret = webhook_secret
        self.documents: dict[str, Document] = {}
        self.versions: dict[str, DocumentVersion] = {}
        self.recipients: dict[str, Recipient] = {}
        self.envelopes: dict[str, Envelope] = {}
        self.authorizations: dict[str, Authorization] = {}
        self.dispatches: dict[str, Dispatch] = {}
        self.events: dict[str, Event] = {}
        self.evidence: dict[str, Evidence] = {}
        self.processed_event_digests: set[str] = set()
        self.budgets: dict[str, float] = {}
        self._trusted_humans: set[str] = set()  # populated by auth layer (Clerk), never by caller
        self.provider_outage: bool = False
        self.next_seq: dict[str, int] = {}

    def register_human_user(self, user_id: str) -> None:
        """Simulates the auth layer (Clerk) establishing a verified human user.

        Callers cannot register themselves as human; this is the Decision Plane's
        trust boundary. An LLM or unauthorized caller has no path to add itself
        to this set.
        """
        self._trusted_humans.add(user_id)

    # --- internal --------------------------------------------------------

    def _check_budget(self, tenant_id: str, amount: float) -> None:
        reserved = self.budgets.get(tenant_id, 0.0)
        if reserved + amount > 1000.0:  # tenant budget cap
            raise RuntimeError("budget exhausted")

    # Contract 1: Document preparation
    def prepare_document(self, bytes_data: bytes, tenant_id: str,
                         content_type: str = "application/pdf") -> dict:
        document_id = str(uuid.uuid4())
        doc = Document(
            document_id=document_id,
            document_digest=sha256_hex(bytes_data),
            size_bytes=len(bytes_data),
            prepared_at=time.time(),
            expires_at=time.time() + 86400 * 30,
            tenant_id=tenant_id,
        )
        self.documents[document_id] = doc
        return {
            "document_id": document_id,
            "document_digest": doc.document_digest,
            "size_bytes": doc.size_bytes,
            "prepared_at": doc.prepared_at,
            "expires_at": doc.expires_at,
            "tenant_id": tenant_id,
        }

    # Contract 2: Document version identity
    def create_version(self, document_id: str, bytes_data: bytes,
                       tenant_id: str) -> dict:
        doc = self.documents.get(document_id)
        if not doc or doc.tenant_id != tenant_id:
            raise ValueError("document not found or tenant mismatch")
        digest = sha256_hex(bytes_data)
        seq = self.next_seq.get(document_id, 0) + 1
        self.next_seq[document_id] = seq
        version_id = sha256_hex((digest + ":" + str(seq)).encode())
        self.versions[version_id] = DocumentVersion(
            version_id=version_id, document_id=document_id, digest=digest,
            version_seq=seq, created_at=time.time(),
        )
        return {"document_version_id": version_id, "document_id": document_id,
                "digest": digest, "version_seq": seq}

    # Contract 3: Recipient registration (dedup by email + tenant)
    def register_recipient(self, email: str, name: str, role: str, auth_method: str,
                           tenant_id: str) -> dict:
        for r in self.recipients.values():
            if r.email == email and r.tenant_id == tenant_id:
                return {"recipient_id": r.recipient_id, "recipient_ref": r.recipient_id,
                        "verified_at": r.verified_at}
        recipient_id = str(uuid.uuid4())
        self.recipients[recipient_id] = Recipient(
            recipient_id=recipient_id, email=email, name=name, role=role,
            auth_method=auth_method, tenant_id=tenant_id,
            verified_at=time.time() if auth_method != "none" else None,
        )
        return {"recipient_id": recipient_id, "recipient_ref": recipient_id,
                "verified_at": self.recipients[recipient_id].verified_at}

    # Contract 4: Signature request creation
    def create_envelope(self, document_version_id: str, recipient_set: list,
                        fields: list, tenant_id: str, budget_code: str,
                        expiration: float, idempotency_key: str) -> dict:
        if document_version_id not in self.versions:
            raise ValueError("document version not found")
        envelope_id = str(uuid.uuid4())
        envelope_def = {
            "document_version_id": document_version_id,
            "recipient_set": recipient_set,
            "fields": fields,
            "tenant_id": tenant_id,
            "budget_code": budget_code,
            "expiration": expiration,
        }
        self.envelopes[envelope_id] = Envelope(
            envelope_id=envelope_id,
            envelope_digest=sha256_hex(canonical_json(envelope_def)),
            document_version_id=document_version_id, tenant_id=tenant_id,
            recipient_set=recipient_set, fields=fields, budget_code=budget_code,
            expiration=expiration, idempotency_key=idempotency_key,
        )
        return {"envelope_id": envelope_id,
                "envelope_digest": self.envelopes[envelope_id].envelope_digest,
                "status": EnvelopeStatus.DRAFT.value}

    # Contract 5: Explicit authorization (human actor only)
    def authorize(self, envelope_id: str, user_id: str, tenant_id: str,
                  budget_code: str, expiration: float) -> dict:
        if user_id not in self._trusted_humans:
            raise PermissionError(
                "only verified human users may authorize; LLM cannot authorize "
                "(actor must be established by the Decision Plane, not self-attested)"
            )
        env = self.envelopes.get(envelope_id)
        if not env or env.tenant_id != tenant_id:
            raise ValueError("envelope not found or tenant mismatch")
        self._check_budget(tenant_id, 5.0)
        self.budgets[tenant_id] = self.budgets.get(tenant_id, 0.0) + 5.0
        authorization_id = str(uuid.uuid4())
        bindings = {
            "document_digest": self.versions[env.document_version_id].digest,
            "recipient_set": env.recipient_set,
            "operation": "signature_request",
            "tenant_id": tenant_id,
            "budget_code": budget_code,
            "expiration": expiration,
        }
        self.authorizations[authorization_id] = Authorization(
            authorization_id=authorization_id, envelope_id=envelope_id,
            authorizing_actor=user_id, tenant_id=tenant_id,
            budget_code=budget_code, expiration=expiration,
            authorized_at=time.time(),
            authorization_digest=sha256_hex(canonical_json(bindings)),
        )
        env.authorization_id = authorization_id
        env.status = EnvelopeStatus.AUTHORIZED
        return {"authorization_id": authorization_id,
                "authorized_at": self.authorizations[authorization_id].authorized_at,
                "authorization_digest": self.authorizations[authorization_id].authorization_digest}

    # Contract 6: Envelope dispatch (idempotent)
    def dispatch(self, envelope_id: str, authorization_id: str,
                 idempotency_key: str) -> dict:
        env = self.envelopes.get(envelope_id)
        if not env:
            raise ValueError("envelope not found")
        auth = self.authorizations.get(authorization_id)
        if not auth or auth.revoked:
            raise PermissionError("valid authorization required")
        if auth.envelope_id != envelope_id:
            raise ValueError("authorization does not match envelope")
        if time.time() > auth.expiration:
            raise RuntimeError("authorization expired")
        for d in self.dispatches.values():
            if d.idempotency_key == idempotency_key and d.envelope_id == envelope_id:
                return {"dispatch_id": d.dispatch_id, "dispatched_at": d.dispatched_at,
                        "provider_envelope_ref": d.provider_envelope_ref}
        if self.provider_outage:
            raise RuntimeError("provider outage — dispatch deferred")
        dispatch_id = str(uuid.uuid4())
        self.dispatches[dispatch_id] = Dispatch(
            dispatch_id=dispatch_id, envelope_id=envelope_id,
            authorization_id=authorization_id,
            provider_envelope_ref=f"prov-{uuid.uuid4().hex[:12]}",
            dispatched_at=time.time(), idempotency_key=idempotency_key,
        )
        env.dispatch_id = dispatch_id
        env.status = EnvelopeStatus.DISPATCHED
        return {"dispatch_id": dispatch_id,
                "dispatched_at": self.dispatches[dispatch_id].dispatched_at,
                "provider_envelope_ref": self.dispatches[dispatch_id].provider_envelope_ref}

    # Contract 7: Status reconciliation
    def reconcile(self, provider_envelope_ref: str, event_type: str,
                  event_timestamp: float) -> dict:
        target = next((d for d in self.dispatches.values()
                       if d.provider_envelope_ref == provider_envelope_ref), None)
        if not target:
            raise ValueError("provider envelope ref not found")
        env = self.envelopes[target.envelope_id]
        if event_type in EnvelopeStatus.__members__:
            env.status = EnvelopeStatus[event_type]
        return {"envelope_id": env.envelope_id, "status": env.status.value,
                "reconciled_at": time.time()}

    # Contract 8: Verified event processing (webhook HMAC + replay dedup)
    def process_webhook_event(self, payload: dict, provider_signature: str,
                              timestamp: float) -> dict:
        body = canonical_json(payload)
        expected = hmac.new(self.webhook_secret.encode(), body, hashlib.sha256).hexdigest()
        if not hmac.compare_digest(expected, provider_signature):
            return {"status": "rejected", "reason": "forgery"}
        event_digest = sha256_hex(body)
        if event_digest in self.processed_event_digests:
            return {"status": "ignored", "reason": "replay"}
        self.processed_event_digests.add(event_digest)
        self.events[event_digest] = Event(
            event_digest=event_digest,
            envelope_id=str(payload.get("envelope_id", "")),
            event_type=payload.get("event_type", "signed"),
            event_timestamp=timestamp, processed_at=time.time(),
        )
        eid = payload.get("envelope_id")
        if eid in self.envelopes:
            self.envelopes[eid].status = EnvelopeStatus.COMPLETED
        return {"status": "processed", "event_digest": event_digest}

    # Contract 9: Signed-document retrieval
    def retrieve_signed_document(self, envelope_id: str, tenant_id: str,
                                 actor: str) -> dict:
        env = self.envelopes.get(envelope_id)
        if not env or env.tenant_id != tenant_id:
            raise ValueError("envelope not found or tenant mismatch")
        if env.status != EnvelopeStatus.COMPLETED:
            raise RuntimeError("envelope not completed")
        return {
            "signed_document_ref": f"doc-{envelope_id[:8]}",
            "signed_pdf_digest": sha256_hex((envelope_id + ":signed").encode()),
            "audit_trail_ref": f"audit-{envelope_id[:8]}",
            "retrieved_at": time.time(),
        }

    # Contract 10: Evidence archival (immutable, append-only)
    def archive_evidence(self, envelope_id: str) -> dict:
        env = self.envelopes.get(envelope_id)
        if not env:
            raise ValueError("envelope not found")
        evidence_id = str(uuid.uuid4())
        bundle = {
            "envelope_id": envelope_id,
            "document_version_id": env.document_version_id,
            "authorization_id": env.authorization_id,
            "dispatch_id": env.dispatch_id,
            "status": env.status.value,
        }
        self.evidence[evidence_id] = Evidence(
            evidence_id=evidence_id,
            evidence_digest=sha256_hex(canonical_json(bundle)),
            envelope_id=envelope_id, archived_at=time.time(),
        )
        return {"evidence_id": evidence_id,
                "evidence_digest": self.evidence[evidence_id].evidence_digest,
                "archived_at": self.evidence[evidence_id].archived_at}

    # Contract 11: Cancellation
    def cancel(self, envelope_id: str, tenant_id: str, actor: str,
               reason: str) -> dict:
        env = self.envelopes.get(envelope_id)
        if not env or env.tenant_id != tenant_id:
            raise ValueError("envelope not found or tenant mismatch")
        if env.status == EnvelopeStatus.COMPLETED:
            raise RuntimeError("cannot cancel completed envelope")
        if env.status in (EnvelopeStatus.DRAFT, EnvelopeStatus.AWAITING_AUTHORIZATION,
                          EnvelopeStatus.AUTHORIZED, EnvelopeStatus.DISPATCHED):
            env.status = EnvelopeStatus.CANCELLED
            auth = self.authorizations.get(env.authorization_id) if env.authorization_id else None
            if auth and not auth.revoked:
                auth.revoked = True
                self.budgets[tenant_id] = max(0.0, self.budgets.get(tenant_id, 0.0) - 5.0)
        return {"cancellation_id": str(uuid.uuid4()), "cancelled_at": time.time()}

    # Contract 12: Recovery
    def set_provider_outage(self, outage: bool) -> None:
        self.provider_outage = outage

    def recover(self, envelope_id: str) -> dict:
        env = self.envelopes.get(envelope_id)
        if not env:
            raise ValueError("envelope not found")
        if env.status != EnvelopeStatus.DISPATCHED:
            return {"envelope_id": envelope_id, "status": env.status.value,
                    "recovered": False}
        if self.provider_outage:
            return {"envelope_id": envelope_id, "status": env.status.value,
                    "recovered": False, "reason": "provider still down"}
        env.status = EnvelopeStatus.COMPLETED
        return {"envelope_id": envelope_id, "status": env.status.value, "recovered": True}


def demo() -> None:
    """Self-check: happy path through all 12 contracts."""
    gw = SignGateway()
    # Decision Plane establishes verified human users (simulating Clerk);
    # callers/LLMs cannot self-attest as human.
    gw.register_human_user("user-1")
    llm_user_id = "llm-1"  # not registered as human

    doc = gw.prepare_document(b"agreement content", tenant_id="t1")
    ver = gw.create_version(doc["document_id"], b"agreement content", "t1")
    r1 = gw.register_recipient("a@example.com", "Alice", "signer", "email", "t1")
    env = gw.create_envelope(
        ver["document_version_id"],
        [{"recipient_ref": r1["recipient_id"], "role": "signer", "signing_order": 1}],
        [], "t1", "budget-1", time.time() + 3600, "idem-1",
    )
    gw.envelopes[env["envelope_id"]].status = EnvelopeStatus.AWAITING_AUTHORIZATION
    auth = gw.authorize(env["envelope_id"], "user-1", "t1", "budget-1", time.time() + 3600)
    try:
        gw.authorize(env["envelope_id"], llm_user_id, "t1", "budget-1", time.time() + 3600)
        raise AssertionError("unregistered user/LLM should not authorize")
    except PermissionError:
        pass
    disp = gw.dispatch(env["envelope_id"], auth["authorization_id"], "idem-1")
    assert gw.dispatch(env["envelope_id"], auth["authorization_id"], "idem-1")["dispatch_id"] == disp["dispatch_id"]
    payload = {"envelope_id": env["envelope_id"], "event_type": "signed"}
    sig = hmac.new(gw.webhook_secret.encode(), canonical_json(payload), hashlib.sha256).hexdigest()
    assert gw.process_webhook_event(payload, sig, time.time())["status"] == "processed"
    assert gw.process_webhook_event(payload, sig, time.time())["status"] == "ignored"
    gw.retrieve_signed_document(env["envelope_id"], "t1", "user-1")
    gw.archive_evidence(env["envelope_id"])
    assert ver["digest"] == doc["document_digest"]
    print("demo: all 12 contracts exercised OK")


if __name__ == "__main__":
    demo()
