# LOICI-02 Phase 08 — Commercial Readiness Gates

**Program:** LOICI — Electronic signatures & document generation feasibility
**Phase:** 08 — Commercial readiness gates
**Status:** COMPLETE (gates defined; readiness NOT declared)
**Constraint honored:** No production or commercial readiness declared. All gates are preconditions, not assertions of current state.

---

## Purpose

Define the gates that must be satisfied before Weaver can introduce electronic signatures (and document generation) into commercial use. Each gate is binary: satisfied / not satisfied / blocked. All must be satisfied before any production integration or commercial claim.

---

## Gate G1 — Legal & licensing clearance

**Precondition:** Counsel-approved licensing assessment for the chosen provider (Documenso or DocuSeal), at a pinned revision.

| Sub-condition | Required evidence | Status |
|---------------|-------------------|--------|
| AGPL §13 network-source disclosure analysis | Counsel opinion on isolated-service aggregation boundary | Not satisfied |
| §7(b) attribution (DocuSeal) or equivalent (Documenso) | Counsel opinion on placement/scope of attribution in Weaver UI | Not satisfied |
| Trademark usage limits | Counsel review of vendor trademark terms | Not satisfied |
| Third-party dependency license inventory | Completed dependency audit for pinned revision | Not satisfied |
| Commercial feature license (if SaaS tier used) | Executed contract or documented $0 self-hosted election | Not satisfied |

**Gate G1: NOT SATISFIED — awaits counsel.**

---

## Gate G2 — Provider technical qualification

**Precondition:** Phase H isolated qualification executed against disposable provider instance(s) with all acceptance thresholds met.

| Sub-condition | Required threshold | Status |
|---------------|-------------------|--------|
| Happy-path signing | ≥ 99% success (100 envelopes) | Not executed |
| Cross-tenant denial | 100% denied | Not executed |
| Unauthorized dispatch denial | 100% denied | Not executed |
| Post-approval mutation detection | 100% detected | Not executed |
| Duplicate dispatch prevention | 0 duplicates | Not executed |
| Webhook forgery/replay denial | 100% rejected/ignored | Not executed |
| Provider outage recovery | Recovery ≤ 15 min, no duplicate | Not executed |
| Concurrent execution | ≥ 95% success, 50 concurrent | Not executed |
| Budget exhaustion | 100% denied | Not executed |
| Evidence integrity | 100% verifiable SHA-256 | Not executed |
| Data export | 100% retrievable | Not executed |
| Document deletion | Copies removed; evidence retained | Not executed |
| Provider migration feasibility | Comparable output on both providers | Not executed |

**Gate G2: NOT SATISFIED — Phase H not yet executed.**

---

## Gate G3 — Weaver-side readiness

**Precondition:** Weaver surfaces needed for signing are qualified (per Phase C reclassification, only billing/entitlement is production-qualified).

| Sub-condition | Required evidence | Status |
|---------------|-------------------|--------|
| Sign Gateway contract implementation | Contracts from Phase G implemented as provider adapter(s) | Not implemented |
| Budget/credit enforcement | `spend_credits` atomic RPC integrated into envelope flow | Not implemented |
| Entitlement gating | `checkDocumentEntitlement` extended to signing | Not implemented |
| Credential brokering | Provider API keys via opaque refs (credential broker) | Not implemented |
| Audit event emission | Authenticated events for every allow/deny | Not implemented |
| Idempotency | Idempotency keys on all state-changing calls | Not implemented |
| Document generation (DOCX/PDF) | Required for signature-ready PDF; currently a full gap | Not implemented |

**Gate G3: NOT SATISFIED — document generation is a full gap; Sign Gateway not implemented.**

---

## Gate G4 — Economic validation

**Precondition:** Commercial model validated against vendor quotes and real usage, not assumptions.

| Sub-condition | Required evidence | Status |
|---------------|-------------------|--------|
| CAC evidenced | Real customer acquisition cost data | Not evidenced (LOICI-01 modeled none) |
| Unit costs validated | Vendor quotes for infra, certs, email, storage | Not validated (LOICI-02 used public list prices only) |
| Support cost model | Sub-linear support scaling at T4/T5 | Not validated |
| Pricing confirmed | Seat price vs DocuSign displacement confirmed with customers | Not confirmed |
| Conservative scenario viability | Contribution positive at conservative pricing | Not confirmed at production scale |

**Gate G4: NOT SATISFIED — CAC and unit costs not evidenced; $1,620 T3 figure is an assumption, not a verified result.**

---

## Gate G5 — Security & operational

**Precondition:** Provider security posture and operational runbook reviewed.

| Sub-condition | Required evidence | Status |
|---------------|-------------------|--------|
| Provider SOC2 / pen-test | Vendor reports reviewed | Not reviewed (vendor-claimed only) |
| Key rotation | Signing certificate rotation procedure | Not established |
| Backup & DR | Provider backup/restore tested | Not tested |
| Webhook auth | Provider webhook secret management | Not implemented |
| Incident response | On-call runbook for signing outages | Not written |

**Gate G5: NOT SATISFIED.**

---

## Consolidated gate status

| Gate | Status | Blocking |
|------|--------|----------|
| G1 Legal & licensing | NOT SATISFIED | Counsel review |
| G2 Provider technical | NOT SATISFIED | Phase H execution |
| G3 Weaver-side readiness | NOT SATISFIED | Implementation + doc-gen gap |
| G4 Economic validation | NOT SATISFIED | CAC + unit-cost evidence |
| G5 Security & operational | NOT SATISFIED | Vendor review + runbook |

**Overall commercial readiness: NOT DECLARED. All five gates unsatisfied.**

---

## Recommended next actions (in order)

1. **Counsel review** of AGPL compliance posture, §7(b) attribution, trademark terms (Gate G1). Select Documenso, DocuSeal, or neither based on legal clearance + technical/commercial comparison.
2. **Execute Phase H** against disposable provider instance(s) for the cleared provider(s) (Gate G2).
3. **Implement Sign Gateway** provider adapter(s) + budget/entitlement integration in Weaver (Gate G3). Document generation (DOCX/PDF) remains a full gap requiring separate authorization.
4. **Evidence CAC and unit costs** with vendor quotes and pilot usage (Gate G4).
5. **Review provider SOC2/pen-test reports; establish key rotation and incident runbook** (Gate G5).

---

## Final provider recommendation (LOICI-02 completion criterion)

**Advance to isolated execution qualification: neither provider is cleared yet.**

Both Documenso and DocuSeal are technically capable of the core signature workflow (document upload, fields, recipients, templates, embedded signing, API, webhooks, audit trail) at their pinned revisions. Both are AGPL-3.0 with significant copyleft and network-source-disclosure obligations, and neither has commercial/legal clearance.

**If counsel clears the isolated-service AGPL pattern**, carry **both** into Phase H isolated qualification. Technical differentiators at execution time:
- **DocuSeal:** broader SDK coverage (7 languages + CLI), explicit SMS authentication, clearer API/Embedding pricing ($0.20/document), but §7(b) attribution obligation.
- **Documenso:** simpler TypeScript/Postgres stack, verified signing-order field, Platform/Enterprise commercial tiers, but white-label tier and auth-options unconfirmed.

**Final selection between Documenso and DocuSeal** must wait for: (1) counsel clearance, (2) Phase H test results, (3) commercial terms. No production or commercial readiness is declared for either provider.

**Do not adopt Documenso, DocuSeal, or any document-generation dependency into production until all gates G1–G5 are satisfied.**
