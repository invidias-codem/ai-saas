# LOICI-03 Phase D — Licensing Alternatives

**Program:** LOICI — Provider Independence and Native Document Intelligence
**Phase:** D — Licensing alternatives
**Status:** COMPLETE (comparison + counsel question register)
**Constraint honored:** No production changes, no AGPL integration pending clearance, no paid commitments.

---

## Three commercialization paths evaluated

### Path 1 — Explicitly licensed commercial arrangement with an existing signature provider

Contract directly with a provider (DocuSeal Cloud Pro, Documenso Platform/Enterprise, DocuSign, PandaDoc) under a commercial license/agreement rather than relying on AGPL self-hosting.

| Factor | Assessment |
|--------|-----------|
| Development effort | Low — provider API/SDK; Weaver builds a thin adapter |
| Operating costs | Per-seat or per-document fees (DocuSeal Cloud Pro ~$20/user/mo + $0.20/doc API; Documenso Platform $250/mo billed yearly) |
| Maintenance obligations | Low — provider operates the service; Weaver maintains adapter + webhook handling |
| Legal uncertainty | Moderate — commercial contract terms govern; counsel reviews MSA, data processing, liability |
| Vendor dependency | High — locked to provider pricing, availability, roadmap |

**Evidence:** DocuSeal Cloud Pro ($20/user/month + $0.20/document API production) and Documenso Platform ($250/mo, 5 users) pricing from public pricing pages (LOICI-02 Phase B/D). At T3 (100 customers, 30 seats, 500 docs), DocuSeal Cloud Pro = $700/customer/month, destroying the $279 contribution margin (LOICI-02 Phase F).

**Verdict:** Economically unviable at self-hosted OSS pricing unless customer pricing rises significantly. Commercial contract still requires counsel review.

---

### Path 2 — Permissively licensed signature infrastructure candidate

Self-host a permissively-licensed (MIT/Apache-2.0) e-signature engine inside Weaver's infrastructure boundary.

| Candidate | License | Status | Key characteristics |
|-----------|---------|--------|---------------------|
| e-sig / esig-suite (vmvtech/esig-suite) | MIT | Active (93 commits; extracted from Opendelphi production pipeline since 2026-05) | Node ≥ 20, PKCS#7/PAdES signing, RFC-3161 TSA, multi-signer envelopes, Supabase adapters, draw-to-sign UI, MIT — no copyleft, no per-document fees |
| OpenSeal (CasualOffice/openseal) | Apache-2.0 | Pre-release v0.1.0 (created 2026-11-09, 1,177 commits) | Rust engine + WASM verifier, PAdES seals B-B to B-LTA, hash-chained audit trail, HSM/PKCS#11 keys, API/webhooks shaped like DocuSign/SignNow; pre-release |

| Factor | Assessment (permissive candidate) |
|--------|-----------------------------------|
| Development effort | Moderate — embed engine, build Weaver adapter, signing UI, webhook handling |
| Operating costs | Infrastructure only (compute, storage, email, certs); no per-seat/per-doc fees |
| Maintenance obligations | Moderate — Weaver operates the service, patches, key rotation, backups |
| Legal uncertainty | Low — MIT/Apache-2.0 are permissive; counsel confirms attribution/notice obligations only |
| Vendor dependency | Low — self-hosted, forkable, no lock-in |

**Caveat:** e-sig default signing cert is self-issued ("validity unknown" in Adobe until trusted via AATL/CA or org trust store); cryptographic validity ≠ legal enforceability. OpenSeal is pre-release. Both require counsel review of compliance posture (ESIGN/UETA/eIDAS/21 CFR Part 11 depends on process + trust config, not just the library).

**Verdict:** Most promising path legally and economically, but requires Weaver to operate signing infrastructure and obtain trusted certificates for legal enforceability.

---

### Path 3 — Original implementation built around independently defined signature workflow requirements

Weaver builds its own signing workflow: document preparation, recipient registration, envelope creation, explicit authorization, dispatch (email/embedded), signature capture, audit trail, evidence archival. Uses the Sign Gateway contracts (LOICI-02 Phase G / LOICI-03 Phase B) as the boundary.

| Factor | Assessment |
|--------|-----------|
| Development effort | High — full signing pipeline, UI, crypto (hashing, optional PKCS#7/PAdES), audit trail, key management |
| Operating costs | Infrastructure + certificate authority/trust costs; lowest recurring fees |
| Maintenance obligations | High — Weaver owns security, compliance, key rotation, bug fixes |
| Legal uncertainty | High — novel implementation; counsel must confirm ESIGN/UETA/eIDAS compliance of process + tech |
| Vendor dependency | None — fully sovereign |

**Cryptographic baseline available:** Weaver already has ed25519 license-signing verification and webhook HMAC infrastructure. SHA-256 document-digest binding is specified in the Sign Gateway contracts.

**Verdict:** Highest effort and legal uncertainty; vendor-independent but requires building trust infrastructure (certificates, timestamps) from scratch. Fallback if Path 2 is not authorized.

---

## Comparative summary

| Criterion | Path 1: Commercial license | Path 2: Permissive candidate | Path 3: Original implementation |
|-----------|---------------------------|------------------------------|---------------------------------|
| Development effort | Low | Moderate | High |
| Operating costs | High (per-seat/per-doc) | Low (infra only) | Lowest (infra + trust costs) |
| Maintenance obligations | Low | Moderate | High |
| Legal uncertainty | Moderate (contract) | Low (license) + compliance review | High (novel) |
| Vendor dependency | High | Low | None |
| AGPL risk | None (commercial contract) | None (MIT/Apache-2.0) | None |
| Recommended if | Speed to market, low dev capacity | Balance of cost + sovereignty + legal clarity | Maximum sovereignty, high dev capacity |

---

## Recommendation (research only)

**Path 2 (permissive candidate) is the preferred direction** if document signing is authorized: e-sig (MIT) offers the most mature permissive option with production extraction evidence; OpenSeal (Apache-2.0) is a strong alternative but pre-release. Both avoid AGPL copyleft and vendor lock-in while keeping signing infrastructure sovereign.

**Path 1** is economically unviable at current provider pricing vs. the LOICI-02 contribution model (DocuSeal Cloud Pro = −$420.73/customer contribution at T3).

**Path 3** is the fallback if neither permissive candidate clears counsel + technical review.

**No path is adopted.** All require: (1) counsel review, (2) isolated qualification (Phase H equivalent), (3) commercial readiness gate (G1–G5) satisfaction.

---

## Question register for qualified legal counsel

**License & IP**
1. Does incorporating an MIT (e-sig) or Apache-2.0 (OpenSeal) library into Weaver, operated as an isolated service, create any obligation to disclose Weaver's source code?
2. What attribution/notice requirements apply when redistributing or embedding MIT/Apache-2.0 code in a commercial SaaS product?
3. Is modifying a permissive-licensed signing engine and operating it as a network service (unlike AGPL) free of §13-style source-disclosure obligations?

**Compliance & legal enforceability**
4. Does a self-issued certificate (e-sig default) produce a signature enforceable under ESIGN/UETA/eIDAS, or is a trusted CA/AATL certificate required?
5. What process elements (consent, intent, attribution, audit trail) must Weaver demonstrate for an e-signature to be legally valid?
6. Does PAdES/RFC-3161 timestamping materially improve legal defensibility, and is it necessary?

**Data & residency**
7. Are there restrictions on where signing certificates, audit logs, and signed documents may be stored (data residency, industry regulations)?
8. Does retaining signed PDFs + audit trails indefinitely create any compliance risk (retention limits, right to be forgotten)?

**Operations**
9. What key management obligations arise from holding tenant signing keys (HSM, PKCS#11, rotation, compromise response)?
10. If Weaver acts as a certification authority for self-issued certs, what liability or audit obligations follow?

**No legal approval is claimed or implied by this register.** Counsel review is required before adopting any path.

**Recommended next action:** Path 2 candidate (e-sig / OpenSeal) isolated technical review; then Phase E — revised unit economics.
