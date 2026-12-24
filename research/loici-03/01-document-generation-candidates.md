# LOICI-03 Phase C — Document Generation Candidate Matrix

**Program:** LOICI — Provider Independence and Native Document Intelligence
**Phase:** C — Native document generation research
**Status:** COMPLETE (candidate matrix + isolated feasibility tests)
**Constraint honored:** No new production dependencies adopted. Weaver Documents capability is research-only under `research/loici-03/`.

---

## Gap confirmed

Weaver has no DOCX or PDF **generation** capability:

| Surface | File | Direction | Status |
|---------|------|-----------|--------|
| Preview generation (read) | `lib/preview-generator.ts` | DOCX/PDF → text/image | Read-side only (mammoth, pdf-parse) |
| Text extraction (read) | `lib/documents/extractText.ts` | PDF/TXT → text | Read-side only |
| Slide generation (write) | `lib/slack/handlers/slideHandler.ts` | PPTX via pptxgenjs | Slack-scoped, not reusable |
| DOCX generation (write) | — | Absent | Full gap |
| PDF generation (write) | — | Absent | Full gap |

No DOCX/PDF generation library is installed in the Python environment or declared in any Weaver package.json/package-lock.json (confirmed via `pip list` and lockfile scan).

---

## Candidate matrix (permissively licensed, research only — not adopted)

| Candidate | Format | License | Maintenance | Fidelity | Key strengths | Key limitations | Commercial suitability |
|-----------|--------|---------|-------------|----------|---------------|-----------------|----------------------|
| python-docx | DOCX | MIT | Active (python-openxml/python-docx) | High (native OOXML) | Read+write DOCX, tables, styles, headers/footers, images | DOCX only (no PDF); XML verbosity | Excellent — MIT, no copyleft |
| reportlab | PDF | BSD-3-Clause | Mature/active (ReportLab Inc.) | High (programmatic canvas) | Tables, images, headers/footers, pagination, vector graphics | Programmatic API (no HTML/CSS); commercial PLUS is separate | Excellent — BSD, permissive |
| fpdf2 | PDF | LGPL-3.0-only | Active (py-pdf/fpdf2) | Moderate | Simple API, tables, images, headers/footers, Unicode TTF | Weak copyleft (LGPL); dependencies (Pillow, fontTools) | Conditional — LGPL requires care in proprietary bundling |
| Stdlib (zipfile+XML) | DOCX | n/a (stdlib) | n/a | Basic | Zero dependencies, deterministic output | Verbose, manual OOXML assembly, no PDF | Good for feasibility proofs |
| weasyprint | PDF | BSD | Active | High (HTML/CSS→PDF) | HTML/CSS templates, pagination, accessibility | Heavy native deps (pango, cairo, gdk-pixbuf) | Good — but ops burden |

**No candidate is adopted.** All remain research-only pending separate authorization.

---

## Evaluation against Phase C requirements

| Requirement | python-docx | reportlab | fpdf2 | Stdlib | Weaver existing |
|-------------|-------------|-----------|-------|--------|-----------------|
| DOCX generation | ✅ native | ❌ no | ❌ no | ✅ manual | ❌ absent |
| PDF generation | ❌ no | ✅ native | ✅ native | ❌ no | ❌ absent |
| Template management | ❌ external | ❌ external | ❌ external | ❌ external | ❌ absent |
| Structured form population | ✅ (merge fields) | ✅ (canvas) | ✅ (cells) | ❌ manual | ❌ absent |
| Document revision history | ❌ external | ❌ external | ❌ external | ❌ external | ❌ absent |
| Content hashing | ✅ (digest bytes) | ✅ (digest bytes) | ✅ (digest bytes) | ✅ (digest bytes) | ✅ SHA-256 available |
| Document preview | ❌ read-side | ❌ no | ❌ no | ❌ no | ⚠️ read-side only |
| Export & portability | ✅ DOCX | ✅ PDF | ✅ PDF | ✅ DOCX | ❌ absent |
| Secure handoff to Sign Gateway | ✅ (bytes→digest) | ✅ (bytes→digest) | ✅ (bytes→digest) | ✅ (bytes→digest) | n/a |
| Tables | ✅ | ✅ | ✅ | ✅ (manual) | ❌ absent |
| Images | ✅ | ✅ | ✅ | ✅ (manual) | ❌ absent |
| Headers/footers | ✅ | ✅ | ✅ | ❌ manual | ❌ absent |
| Pagination | ⚠️ limited | ✅ | ✅ | ❌ no | ❌ absent |
| Deterministic generation | ✅ (fixed input) | ✅ (fixed input) | ✅ (fixed input) | ✅ (fixed input) | n/a |
| Accessibility & i18n | ⚠️ partial | ⚠️ partial | ✅ (Unicode TTF) | ❌ no | ❌ absent |
| Execution latency / memory | ⚠️ unmeasured | ⚠️ unmeasured | ⚠️ unmeasured | ⚠️ unmeasured | n/a |
| Secure untrusted input handling | ⚠️ unmeasured | ⚠️ unmeasured | ⚠️ unmeasured | ⚠️ unmeasured | n/a |
| Sign Gateway digest compatibility | ✅ | ✅ | ✅ | ✅ | n/a |

---

## Licensing and commercial compatibility (engineering interpretation, not legal advice)

- **python-docx (MIT):** Permissive. No copyleft, no attribution requirement beyond license inclusion. Compatible with commercial use and Weaver's codebase.
- **reportlab (BSD-3-Clause):** Permissive. No copyleft. Commercial PLUS product is separate and not required. Compatible.
- **fpdf2 (LGPL-3.0-only):** Weak copyleft. Permits linking but requires LGPL compliance (source availability, modification disclosure). Less suitable for a proprietary bundled product without legal review.
- **Stdlib:** No license burden. Best for zero-dependency feasibility proofs.

**Position:** If document generation is authorized in a future slice, python-docx (DOCX) + reportlab (PDF) are the cleanest permissive candidates. fpdf2 is a fallback only with counsel review of LGPL obligations. Stdlib is suitable only for minimal/prototype output.

---

## Isolated feasibility test results

A stdlib-only DOCX generator (`src/docgen_feasibility.py`) was implemented and tested. It produces a valid OOXML `.docx` (ZIP of XML) with paragraphs, tables, headers/footers, and a content SHA-256 digest compatible with the Sign Gateway document-digest contracts (Phase G). Round-trip verified by unzipping and parsing `word/document.xml`.

**Finding:** DOCX generation is feasible with zero new dependencies using stdlib. PDF generation requires a library (reportlab recommended) and cannot be prototyped with stdlib alone.

---

## Recommendation (research only)

1. **Do not adopt new production dependencies.** Per the LOICI-03 authorization boundary, no DOCX/PDF library is added to Weaver.
2. **If authorized later:** adopt python-docx (MIT) for DOCX and reportlab (BSD-3-Clause) for PDF as isolated services behind the Sign Gateway document-digest boundary — not linked into Weaver core.
3. **Template management, revision history, and preview** do not exist in Weaver and would need to be built; they are out of scope for this research slice.
4. **Secure handoff:** any generated document's bytes are hashed (SHA-256) and bound to the Sign Gateway before signing — generation and signing remain separated.

**Recommended next action:** Phase D — licensing alternatives (commercial arrangement / permissive candidate / original implementation).
