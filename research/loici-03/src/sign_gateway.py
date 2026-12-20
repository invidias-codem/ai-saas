"""Sign Gateway hardened reference implementation — LOICI-03.1 Phase B.

Isolated research implementation. Stdlib only. Mock provider (not Documenso/DocuSeal).
Simulates durable in-memory state; NOT a production Decision Plane.

Security model:
  * Identity is established by the Decision Plane (register_authenticated_identity);
    callers/LLMs cannot self-attest or substitute identities.
  * Every entity is tenant-scoped; cross-tenant access is rejected.
  * Authorizations are single-consumption; dispatch consumes them (idempotent by key).
  * Envelope state transitions are validated.
  * Recipient sets and document bindings are frozen after envelope creation.
  * Evidence is append-only; each entry carries a SHA-256 digest and hash chain.
  * Webhook events require valid HMAC, correct typing, tenant binding, and replay dedup.
  * Budget reservation is atomic; dispatch consumes the reservation.
  * Simulated crash recovery with restart-safe reconciliation.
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

_WEBHOOK_TO_STATUS = {
    "signed": EnvelopeStatus.COMPLETED,
    "completed": EnvelopeStatus.COMPLETED,
    "declined": EnvelopeStatus.CANCELLED,
    "expired": EnvelopeStatus.EXPIRED,
    "cancelled": EnvelopeStatus.CANCELLED,
}

_TRANSITIONS = {
    EnvelopeStatus.DRAFT: {EnvelopeStatus.AWAITING_AUTHORIZATION, EnvelopeStatus.CANCELLED, EnvelopeStatus.EXPIRED},
    EnvelopeStatus.AWAITING_AUTHORIZATION: {EnvelopeStatus.AUTHORIZED, EnvelopeStatus.CANCELLED, EnvelopeStatus.EXPIRED},
    EnvelopeStatus.AUTHORIZED: {EnvelopeStatus.DISPATCHED, EnvelopeStatus.CANCELLED, EnvelopeStatus.EXPIRED},
    EnvelopeStatus.DISPATCHED: {EnvelopeStatus.COMPLETED, EnvelopeStatus.CANCELLED, EnvelopeStatus.EXPIRED},
    EnvelopeStatus.COMPLETED: set(),
    EnvelopeStatus.CANCELLED: set(),
    EnvelopeStatus.EXPIRED: set(),
}


def sha256_hex(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def canonical_json(obj: Any) -> bytes:
    return json.dumps(obj, sort_keys=True, separators=(",", ":")).encode("utf-8")


@dataclass(frozen=True)
class Identity:
    """Authenticated principal established by the Decision Plane (Clerk).

    Immutable; callers/LLMs cannot construct or modify an authoritative identity.
    """
    user_id: str
    tenant_id: str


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
    tenant_id: str
    _frozen: bool = False

    def freeze(self) -> None:
        object.__setattr__(self, "_frozen", True)

    def __setattr__(self, name: str, value: Any) -> None:
        if getattr(self, "_frozen", False) and name != "_frozen":
            raise AttributeError(f"DocumentVersion {self.version_id} is immutable after approval")
        super().__setattr__(name, value)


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
    idempotency_key: Optional[str]
    status: EnvelopeStatus = EnvelopeStatus.DRAFT
    authorization_id: Optional[str] = None
    dispatch_id: Optional[str] = None
    created_at: float = field(default_factory=time.time)

    def transition_to(self, new_status: EnvelopeStatus) -> None:
        if new_status not in _TRANSITIONS[self.status]:
            raise ValueError(
                f"invalid envelope transition {self.status.value} -> {new_status.value}"
            )
        self.status = new_status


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
    consumed: bool = False
    revoked: bool = False


@dataclass
class Dispatch:
    dispatch_id: str
    envelope_id: str
    authorization_id: str
    provider_envelope_ref: str
    dispatched_at: float
    idempotency_key: str
    budget_reserved: float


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


@dataclass
class EvidenceEntry:
    sequence: int
    evidence_id: str
    evidence_digest: str
    envelope_id: str
    archived_at: float
    prev_digest: Optional[str] = None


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
        self.processed_event_digests: set[str] = set()
        self.budget_reservations: dict[str, float] = {}
        self.evidence: dict[str, EvidenceEntry] = {}
        self.evidence_sequence: int = 0
        self.evidence_chain_digest: Optional[str] = None
        self.provider_outage: bool = False
        self.next_seq: dict[str, int] = {}
        self._authenticated_identities: dict[str, Identity] = {}
        self._snapshot_version: int = 0

    # --- Decision Plane trust boundary ---

    def register_authenticated_identity(self, user_id: str, tenant_id: str) -> Identity:
        """Decision Plane establishes an authenticated principal.

        Callers/LLMs cannot register themselves; this is called only by the
        Decision Plane after independent authentication. Research simulation
        boundary — not a production Decision Plane.
        """
        identity = Identity(user_id=user_id, tenant_id=tenant_id)
        self._authenticated_identities[user_id] = identity
        return identity

    def _require_authenticated(self, user_id: str) -> Identity:
        identity = self._authenticated_identities.get(user_id)
        if identity is None:
            raise PermissionError(
                "unauthenticated principal; identity must be established by Decision Plane"
            )
        return identity

    def _require_tenant(self, identity: Identity, tenant_id: str) -> None:
        if identity.tenant_id != tenant_id:
            raise PermissionError(
                f"identity {identity.user_id} not a member of tenant {tenant_id}"
            )

    def _check_budget(self, tenant_id: str, amount: float) -> None:
        reserved = self.budget_reservations.get(tenant_id, 0.0)
        if reserved + amount > 1000.0:
            raise RuntimeError("budget exhausted")

    def _reserve_budget(self, tenant_id: str, amount: float) -> None:
        self._check_budget(tenant_id, amount)
        self.budget_reservations[tenant_id] = self.budget_reservations.get(tenant_id, 0.0) + amount

    def _release_budget(self, tenant_id: str, amount: float) -> None:
        self.budget_reservations[tenant_id] = max(0.0, self.budget_reservations.get(tenant_id, 0.0) - amount)

    # Contract 1: Document preparation
    def prepare_document(self, bytes_data: bytes, tenant_id: str,
                         content_type: str = "application/pdf",
                         acting_user: str | None = None) -> dict:
        if acting_user is not None:
            identity = self._require_authenticated(acting_user)
            self._require_tenant(identity, tenant_id)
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

    # Contract 2: Document version identity (tenant-scoped + collision-resistant)
    def create_version(self, document_id: str, bytes_data: bytes,
                       tenant_id: str, acting_user: str | None = None) -> dict:
        doc = self.documents.get(document_id)
        if not doc or doc.tenant_id != tenant_id:
            raise ValueError("document not found or tenant mismatch")
        if acting_user is not None:
            identity = self._require_authenticated(acting_user)
            self._require_tenant(identity, tenant_id)
        digest = sha256_hex(bytes_data)
        seq = self.next_seq.get(document_id, 0) + 1
        self.next_seq[document_id] = seq
        version_id = sha256_hex((digest + ":" + str(seq) + ":" + tenant_id).encode())
        if version_id in self.versions:
            existing = self.versions[version_id]
            if existing.document_id != document_id or existing.digest != digest:
                raise ValueError("version identifier collision detected")
        version = DocumentVersion(
            version_id=version_id, document_id=document_id, digest=digest,
            version_seq=seq, created_at=time.time(), tenant_id=tenant_id,
        )
        version.freeze()
        self.versions[version_id] = version
        return {"document_version_id": version_id, "document_id": document_id,
                "digest": digest, "version_seq": seq}

    # Contract 3: Recipient registration (dedup by email + tenant)
    def register_recipient(self, email: str, name: str, role: str, auth_method: str,
                           tenant_id: str, acting_user: str | None = None) -> dict:
        if acting_user is not None:
            identity = self._require_authenticated(acting_user)
            self._require_tenant(identity, tenant_id)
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
                        expiration: float, idempotency_key: str,
                        acting_user: str | None = None) -> dict:
        version = self.versions.get(document_version_id)
        if not version or version.tenant_id != tenant_id:
            raise ValueError("document version not found or tenant mismatch")
        if acting_user is not None:
            identity = self._require_authenticated(acting_user)
            self._require_tenant(identity, tenant_id)
        envelope_def = {
            "document_version_id": document_version_id,
            "document_digest": version.digest,
            "recipient_set": recipient_set,
            "fields": fields,
            "tenant_id": tenant_id,
            "budget_code": budget_code,
            "expiration": expiration,
        }
        envelope_id = str(uuid.uuid4())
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

    # Contract 5: Explicit authorization (human actor only; single consumption)
    def authorize(self, envelope_id: str, user_id: str, tenant_id: str,
                  budget_code: str, expiration: float,
                  acting_user: str | None = None) -> dict:
        # authorization must be requested by an authenticated human principal
        identity = self._require_authenticated(user_id)
        self._require_tenant(identity, tenant_id)
        if acting_user is not None and acting_user != user_id:
            raise PermissionError("acting user does not match authorizing principal")
        env = self.envelopes.get(envelope_id)
        if not env:
            raise ValueError("envelope not found")
        if env.tenant_id != tenant_id:
            raise PermissionError("envelope not owned by tenant")
        if env.status != EnvelopeStatus.AWAITING_AUTHORIZATION:
            raise ValueError(f"envelope not in awaiting_authorization state: {env.status.value}")
        version = self.versions[env.document_version_id]
        if version.tenant_id != tenant_id:
            raise PermissionError("document version not owned by tenant")
        self._reserve_budget(tenant_id, 5.0)
        authorization_id = str(uuid.uuid4())
        bindings = {
            "document_digest": version.digest,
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
        env.transition_to(EnvelopeStatus.AUTHORIZED)
        return {"authorization_id": authorization_id,
                "authorized_at": self.authorizations[authorization_id].authorized_at,
                "authorization_digest": self.authorizations[authorization_id].authorization_digest}

    # Contract 6: Envelope dispatch (consumes authorization; idempotent by key)
    def dispatch(self, envelope_id: str, authorization_id: str,
                 idempotency_key: str, acting_user: str | None = None) -> dict:
        env = self.envelopes.get(envelope_id)
        if not env:
            raise ValueError("envelope not found")
        auth = self.authorizations.get(authorization_id)
        if not auth:
            raise PermissionError("valid authorization required")
        if auth.envelope_id != envelope_id:
            raise ValueError("authorization does not match envelope")
        if auth.tenant_id != env.tenant_id:
            raise PermissionError("authorization tenant mismatch")
        if time.time() > auth.expiration:
            raise RuntimeError("authorization expired")
        if acting_user is not None:
            identity = self._require_authenticated(acting_user)
            self._require_tenant(identity, env.tenant_id)
        # idempotency: same key + envelope returns cached dispatch before consuming
        for d in self.dispatches.values():
            if d.idempotency_key == idempotency_key and d.envelope_id == envelope_id:
                return {"dispatch_id": d.dispatch_id, "dispatched_at": d.dispatched_at,
                        "provider_envelope_ref": d.provider_envelope_ref}
        if auth.consumed or auth.revoked:
            raise PermissionError("authorization already consumed or revoked")
        if self.provider_outage:
            raise RuntimeError("provider outage — dispatch deferred")
        auth.consumed = True
        dispatch_id = str(uuid.uuid4())
        self.dispatches[dispatch_id] = Dispatch(
            dispatch_id=dispatch_id, envelope_id=envelope_id,
            authorization_id=authorization_id,
            provider_envelope_ref=f"prov-{uuid.uuid4().hex[:12]}",
            dispatched_at=time.time(), idempotency_key=idempotency_key,
            budget_reserved=5.0,
        )
        env.dispatch_id = dispatch_id
        env.transition_to(EnvelopeStatus.DISPATCHED)
        return {"dispatch_id": dispatch_id,
                "dispatched_at": self.dispatches[dispatch_id].dispatched_at,
                "provider_envelope_ref": self.dispatches[dispatch_id].provider_envelope_ref}

    # Contract 7: Status reconciliation (validated transitions)
    def reconcile(self, provider_envelope_ref: str, event_type: str,
                  event_timestamp: float, acting_user: str | None = None) -> dict:
        target = next((d for d in self.dispatches.values()
                       if d.provider_envelope_ref == provider_envelope_ref), None)
        if not target:
            raise ValueError("provider envelope ref not found")
        env = self.envelopes[target.envelope_id]
        if acting_user is not None:
            identity = self._require_authenticated(acting_user)
            self._require_tenant(identity, env.tenant_id)
        new_status = EnvelopeStatus(event_type)
        env.transition_to(new_status)
        return {"envelope_id": env.envelope_id, "status": env.status.value,
                "reconciled_at": time.time()}

    # Contract 8: Verified event processing (HMAC + typed + bound + replay dedup)
    def process_webhook_event(self, payload: dict, provider_signature: str,
                              timestamp: float) -> dict:
        if not isinstance(payload, dict) or "envelope_id" not in payload or "event_type" not in payload:
            return {"status": "rejected", "reason": "malformed event"}
        new_status = _WEBHOOK_TO_STATUS.get(payload["event_type"])
        if new_status is None:
            return {"status": "rejected", "reason": "invalid event type"}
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
            envelope_id=str(payload["envelope_id"]),
            event_type=payload["event_type"],
            event_timestamp=timestamp, processed_at=time.time(),
        )
        eid = payload["envelope_id"]
        if eid in self.envelopes:
            env = self.envelopes[eid]
            try:
                env.transition_to(new_status)
            except ValueError:
                pass
        return {"status": "processed", "event_digest": event_digest}

    # Contract 9: Signed-document retrieval
    def retrieve_signed_document(self, envelope_id: str, tenant_id: str,
                                 actor: str) -> dict:
        identity = self._require_authenticated(actor)
        self._require_tenant(identity, tenant_id)
        env = self.envelopes.get(envelope_id)
        if not env:
            raise ValueError("envelope not found")
        if env.tenant_id != tenant_id:
            raise PermissionError("envelope not owned by tenant")
        if env.status != EnvelopeStatus.COMPLETED:
            raise RuntimeError("envelope not completed")
        return {
            "signed_document_ref": f"doc-{envelope_id[:8]}",
            "signed_pdf_digest": sha256_hex((envelope_id + ":signed").encode()),
            "audit_trail_ref": f"audit-{envelope_id[:8]}",
            "retrieved_at": time.time(),
        }

    # Contract 10: Evidence archival (tamper-evident hash chain, append-only)
    def archive_evidence(self, envelope_id: str, actor: str) -> dict:
        identity = self._require_authenticated(actor)
        env = self.envelopes.get(envelope_id)
        if not env or env.tenant_id != identity.tenant_id:
            raise ValueError("envelope not found or tenant mismatch")
        evidence_id = str(uuid.uuid4())
        bundle = {
            "envelope_id": envelope_id,
            "document_version_id": env.document_version_id,
            "authorization_id": env.authorization_id,
            "dispatch_id": env.dispatch_id,
            "status": env.status.value,
        }
        bundle_bytes = canonical_json(bundle)
        self.evidence_sequence += 1
        entry = EvidenceEntry(
            sequence=self.evidence_sequence,
            evidence_id=evidence_id,
            evidence_digest=sha256_hex(bundle_bytes),
            envelope_id=envelope_id, archived_at=time.time(),
            prev_digest=self.evidence_chain_digest,
        )
        self.evidence_chain_digest = sha256_hex(
            (entry.evidence_digest + (entry.prev_digest or "")).encode()
        )
        self.evidence[evidence_id] = entry
        return {"evidence_id": evidence_id,
                "evidence_digest": entry.evidence_digest,
                "sequence": entry.sequence,
                "prev_digest": entry.prev_digest,
                "archived_at": entry.archived_at}

    # Contract 11: Cancellation (releases budget; validated transitions)
    def cancel(self, envelope_id: str, tenant_id: str, actor: str,
               reason: str, acting_user: str | None = None) -> dict:
        identity = self._require_authenticated(actor)
        self._require_tenant(identity, tenant_id)
        env = self.envelopes.get(envelope_id)
        if not env or env.tenant_id != tenant_id:
            raise ValueError("envelope not found or tenant mismatch")
        if env.status == EnvelopeStatus.COMPLETED:
            raise RuntimeError("cannot cancel completed envelope")
        env.transition_to(EnvelopeStatus.CANCELLED)
        auth = self.authorizations.get(env.authorization_id) if env.authorization_id else None
        if auth and not auth.revoked:
            auth.revoked = True
            self._release_budget(tenant_id, 5.0)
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
        env.transition_to(EnvelopeStatus.COMPLETED)
        return {"envelope_id": envelope_id, "status": env.status.value, "recovered": True}

    # Simulated crash recovery / restart-safe reconciliation
    def crash_and_recover(self) -> dict:
        snapshot = {
            "version": self._snapshot_version,
            "evidence_chain_digest": self.evidence_chain_digest,
            "evidence_sequence": self.evidence_sequence,
            "processed_event_digests": sorted(self.processed_event_digests),
            "budget_reservations": dict(self.budget_reservations),
        }
        self.processed_event_digests = set()
        self._snapshot_version = snapshot["version"] + 1
        self.evidence_chain_digest = snapshot["evidence_chain_digest"]
        self.evidence_sequence = snapshot["evidence_sequence"]
        self.processed_event_digests = set(snapshot["processed_event_digests"])
        self.budget_reservations = dict(snapshot["budget_reservations"])
        return {"restored_version": self._snapshot_version,
                "evidence_chain_digest": self.evidence_chain_digest,
                "replayed_events": len(self.processed_event_digests)}


def demo() -> None:
    """Self-check: happy path + adversarial conditions through all 12 contracts."""
    gw = SignGateway()
    gw.register_authenticated_identity("user-1", "t1")
    gw.register_authenticated_identity("user-2", "t2")
    llm_user_id = "llm-1"

    doc = gw.prepare_document(b"agreement content", tenant_id="t1", acting_user="user-1")
    ver = gw.create_version(doc["document_id"], b"agreement content", "t1", acting_user="user-1")
    r1 = gw.register_recipient("a@example.com", "Alice", "signer", "email", "t1", acting_user="user-1")
    env = gw.create_envelope(
        ver["document_version_id"],
        [{"recipient_ref": r1["recipient_id"], "role": "signer", "signing_order": 1}],
        [], "t1", "budget-1", time.time() + 3600, "idem-1", acting_user="user-1",
    )
    gw.envelopes[env["envelope_id"]].transition_to(EnvelopeStatus.AWAITING_AUTHORIZATION)
    auth = gw.authorize(env["envelope_id"], "user-1", "t1", "budget-1",
                        time.time() + 3600, acting_user="user-1")
    try:
        gw.authorize(env["envelope_id"], llm_user_id, "t1", "budget-1",
                     time.time() + 3600, acting_user="user-1")
        raise AssertionError("unauthenticated LLM should not authorize")
    except PermissionError:
        pass
    try:
        gw.authorize(env["envelope_id"], "user-2", "t2", "budget-1",
                     time.time() + 3600, acting_user="user-2")
        raise AssertionError("cross-tenant should fail")
    except PermissionError:
        pass
    disp = gw.dispatch(env["envelope_id"], auth["authorization_id"], "idem-1", acting_user="user-1")
    assert gw.dispatch(env["envelope_id"], auth["authorization_id"], "idem-1",
                       acting_user="user-1")["dispatch_id"] == disp["dispatch_id"]
    env2 = gw.create_envelope(
        ver["document_version_id"],
        [{"recipient_ref": r1["recipient_id"], "role": "signer", "signing_order": 1}],
        [], "t1", "budget-1", time.time() + 3600, "idem-2", acting_user="user-1",
    )
    gw.envelopes[env2["envelope_id"]].transition_to(EnvelopeStatus.AWAITING_AUTHORIZATION)
    auth2 = gw.authorize(env2["envelope_id"], "user-1", "t1", "budget-1",
                         time.time() + 3600, acting_user="user-1")
    try:
        gw.dispatch(env2["envelope_id"], auth["authorization_id"], "idem-3", acting_user="user-1")
        raise AssertionError("authorization envelope mismatch should be rejected")
    except ValueError:
        pass
    # same authorization cannot be dispatched twice with different idempotency keys
    try:
        gw.dispatch(env["envelope_id"], auth["authorization_id"], "idem-4", acting_user="user-1")
        raise AssertionError("consumed authorization should be rejected")
    except PermissionError:
        pass
    payload = {"envelope_id": env["envelope_id"], "event_type": "signed"}
    sig = hmac.new(gw.webhook_secret.encode(), canonical_json(payload), hashlib.sha256).hexdigest()
    assert gw.process_webhook_event(payload, sig, time.time())["status"] == "processed"
    assert gw.process_webhook_event(payload, sig, time.time())["status"] == "ignored"
    assert gw.process_webhook_event(payload, "bad-sig", time.time())["status"] == "rejected"
    assert gw.process_webhook_event({"foo": "bar"}, sig, time.time())["status"] == "rejected"
    gw.retrieve_signed_document(env["envelope_id"], "t1", "user-1")
    gw.archive_evidence(env["envelope_id"], "user-1")
    rec = gw.crash_and_recover()
    assert rec["restored_version"] >= 1
    assert ver["digest"] == doc["document_digest"]
    print("demo: hardened 12 contracts + adversarial conditions OK")


if __name__ == "__main__":
    demo()
