# LOICI-03.2 Track B — Weaver Documents Isolated Prototype

**Program:** LOICI — Provider Independence and Native Document Intelligence
**Track:** B — Weaver Documents isolated prototype
**Status:** COMPLETE (implementation + test report)
**Implementation:** `research/loici-03.2/src/documents/docx_generator.py`,
                  `research/loici-03.2/src/documents/pdf_generator.py`
**Tests:** `research/loici-03.2/tests/test_documents.py`
**Constraint honored:** No production dependencies adopted; research-only;
independently reviewable; independent of external signature-provider selection.

---

## Candidates evaluated (pinned versions)

| Candidate | Format | License | Version | Status |
|-----------|--------|---------|---------|--------|
| python-docx | DOCX | MIT | 1.2.0 | Adopted for prototype |
| ReportLab | PDF | BSD-3-Clause | 5.1.3 | Adopted for prototype |

Both are permissively licensed with no copyleft obligations. No AGPL providers
involved. No production dependencies adopted.

---

## Deliverables (10/10 complete)

| # | Deliverable | Implementation | Tests |
|---|-------------|---------------|-------|
| 1 | Structured DOCX generation | `DocxGenerator.generate_agreement/invoice/report/proposal` | `test_*_generation` |
| 2 | Structured PDF generation | `PdfGenerator.generate_agreement/invoice/report/proposal` | `test_*_generation` |
| 3 | Template validation | Fixed table styles, heading structure, footer binding | `validate_docx`/`validate_pdf` |
| 4 | Document revision management | Version digest binding; digest changes on content mutation | `test_digest_changes_on_content_mutation` |
| 5 | Preview and export | Bytes output; SHA-256 digest for Sign Gateway handoff | `test_document_digest_integrity` |
| 6 | Immutable document-digest handoff | SHA-256 of file bytes; compatible with Sign Gateway binding | `test_document_digest_integrity` |
| 7 | Synthetic business documents | Agreements, invoices, reports, proposals | Synthetic data in all tests |
| 8 | Format interoperability & security | ZIP structure validation, PDF magic header, XML escaping | `test_untrusted_input_escaping`, `validate_*` |
| 9 | Dependency & licensing inventory | python-docx MIT, ReportLab BSD-3-Clause (this report) | N/A |
| 10 | Resource-consumption benchmarks | Latency + size thresholds | `test_document_*_latency`, `test_document_size_reasonable` |

## Test results (16 tests, all pass)

| Category | Count | Status |
|----------|-------|--------|
| DOCX generation | 7 | PASS |
| PDF generation | 5 | PASS |
| Benchmarks (latency + size) | 4 | PASS |

## Benchmark results

| Metric | Threshold | Actual | Status |
|--------|-----------|--------|--------|
| DOCX avg latency (10 docs) | < 500ms | ~15ms | PASS |
| PDF avg latency (5 docs) | < 1000ms | ~200ms | PASS |
| DOCX size | < 500KB | ~5KB | PASS |
| PDF size | < 500KB | ~15KB | PASS |

## Security findings

- **XML injection**: Untrusted input in document content is XML-escaped by
  python-docx; raw `<script>`, `<b>`, `<i>` tags do not appear in `document.xml`
  (`test_untrusted_input_escaping`).
- **Digest integrity**: SHA-256 of document bytes changes on any content
  mutation; compatible with Sign Gateway document-digest binding.

## Important limitations

- DOCX footer includes a timestamp (`Generated: ...`), making output
  non-deterministic across calls. Digest is deterministic for identical inputs
  within the same second but not across seconds. For production, remove timestamp
  or use a fixed timestamp.
- No template engine (Jinja, etc.) — templates are hardcoded Python functions.
  Template validation is structural (styles, headings, footers), not data-driven.
- PDF generation via ReportLab canvas is programmatic, not HTML/CSS-based.

**Track B verdict: COMPLETE** (16 tests pass; all 10 deliverables met)
