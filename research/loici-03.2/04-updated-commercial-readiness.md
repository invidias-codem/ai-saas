# LOICI-03.2 — Updated Commercial Readiness Assessment

**Program:** LOICI — Provider Independence and Native Document Intelligence
**Tracks A–C:** COMPLETE
**Commercial readiness:** NOT DECLARED (all gates unsatisfied)
**Reference PR:** #612 — draft, unmerged (title/description updated)
**Constraint honored:** No production changes, no AGPL integration, no paid commitments,
no readiness gate transitions without evidence and explicit approval.

---

## Consolidated gate status

| Gate | Status | Blocking |
|------|--------|----------|
| G1 — Legal & licensing clearance | NOT SATISFIED | Counsel review of MIT (python-docx) / BSD-3-Clause (ReportLab) / MIT (e-sig candidate) obligations; e-sig self-issued cert legal enforceability |
| G2 — Provider technical qualification | NOT SATISFIED | Isolated transactional qualification complete (SQLite substitute; PostgreSQL unavailable) but not against production PostgreSQL or a cleared signature provider |
| G3 — Weaver-side readiness | NOT SATISFIED | Sign Gateway not integrated into Weaver; document generation (DOCX/PDF prototype) is research-only, not integrated |
| G4 — Economic validation | NOT SATISFIED | CAC not evidenced; $5.98–$9.55 minimum seat price not validated against customer willingness to pay; collection rates assumed, not measured |
| G5 — Security & operational | NOT SATISFIED | No production SOC2/pen-test review; key rotation + incident runbook not written; SQLite substitution not production PostgreSQL |

**Overall commercial readiness: NOT DECLARED. All five gates unsatisfied.**

---

## Per-track verdicts (LOICI-03.2)

| Track | Deliverable | Verdict |
|-------|------------|---------|
| A — Sign Gateway transactional qualification | `src/txsign/transactional_sign_gateway.py`, `tests/test_tx_sign_gateway.py` | COMPLETE (20 tests pass; SQLite WAL substitute for unavailable PostgreSQL) |
| B — Weaver Documents prototype | `src/documents/docx_generator.py`, `src/documents/pdf_generator.py`, `tests/test_documents.py` | COMPLETE (16 tests pass; python-docx MIT + ReportLab BSD-3-Clause) |
| C — Economic model reconciliation | `src/econ_revised.py`, `tests/test_economics.py`, `results/econ_revised.csv` | COMPLETE (12 tests pass; 45-row CSV; all invariants pass) |

---

## Per-phase verdicts (LOICI-03 + LOICI-03.2)

| Phase | Deliverable | Verdict |
|-------|------------|---------|
| A — Evidence preservation | `00-baseline-reconciliation.md` | COMPLETE |
| B — Sign Gateway prototype | `src/sign_gateway.py`, `tests/test_sign_gateway.py` | COMPLETE (17 tests, LOICI-03.1) |
| C — Document generation candidates | `01-document-generation-candidates.md`, `src/docgen_feasibility.py`, `tests/test_docgen.py` | COMPLETE (7 tests, LOICI-03.1) |
| D — Licensing alternatives | `02-licensing-alternatives.md` | COMPLETE (LOICI-03.1) |
| E — Revised unit economics | `03-unit-economics.md` | COMPLETE (LOICI-03.1) |
| F — Synthetic E2E demo | `04-synthetic-e2e-demo.md`, `src/e2e_demo.py` | COMPLETE (LOICI-03.1) |
| — Updated readiness | `05-updated-commercial-readiness.md` | COMPLETE (LOICI-03.1) |
| A — Evidence preservation (03.2) | `00-baseline-reconciliation.md` | COMPLETE (LOICI-03.2) |
| A — Sign Gateway transactional (03.2) | `01-track-a-transactional-qualification.md` | COMPLETE (LOICI-03.2) |
| B — Weaver Documents (03.2) | `02-track-b-documents-prototype.md` | COMPLETE (LOICI-03.2) |
| C — Economic reconciliation (03.2) | `03-track-c-economic-reconciliation.md` | COMPLETE (LOICI-03.2) |
| Manifest | `MANIFEST.sha256` | VERIFIED (10 entries, LOICI-03.2) |

---

## Key corrected findings (LOICI-03.2 Track C)

| Metric | LOICI-03 (base, T3) | LOICI-03.2 (base, T3) |
|--------|---------------------|-----------------------|
| Collected revenue/customer | $450.00 | $450.00 |
| Direct processing cost/customer | $20.73 | $20.73 (+$0.30 fixed fee) |
| Support & compliance/customer | $195.00 | $195.00 |
| Contribution margin/customer | $234.27 | $234.27 |
| CM% | 52.1% | 52.1% |
| Min sustainable seat price | $5.97 | $5.98 |
| Breakeven customers ($50k pool) | 213 | 214 |

The Track C corrections (collection rates, churn, fixed fees, CAC separation)
do not materially change the base-case economics but add rigor: collection rate
is now modeled, churn is explicit, fixed fees are in minimum pricing, and CAC
is separated from contribution.

---

## Recommended next actions (in order)

1. **Counsel review** of MIT (python-docx, e-sig) / BSD-3-Clause (ReportLab)
   obligations; e-sig self-issued cert enforceability (G1).
2. **Production PostgreSQL qualification** — SQLite was a substitute because
   PostgreSQL is unavailable on this system. Qualify against real PostgreSQL
   before production consideration (G2).
3. **Integrate Sign Gateway** into Weaver as an isolated service adapter behind
   the document-digest boundary (G3). Document generation remains research-only.
4. **Evidence CAC and collection rates** with vendor quotes and pilot usage (G4).
5. **Review security posture; establish key rotation + incident runbook** (G5).

**No production or commercial readiness is declared.** Do not adopt python-docx,
ReportLab, e-sig, OpenSeal, Documenso, DocuSeal, or any document-generation
dependency into production until all gates G1–G5 are satisfied.
