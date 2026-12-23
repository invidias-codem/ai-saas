# LOICI-02 Phase E — Document Generation Gap Analysis

**Program:** LOICI — Electronic signatures & document generation feasibility
**Phase:** E — Document generation gap analysis
**Status:** COMPLETE
**Constraint honored:** No new production dependencies adopted. Existing qualified Weaver capabilities preferred.

---

## Distinction: general document generation vs presentation generation

**General document generation** = DOCX/PDF output from structured data + templates (contracts, proposals, invoices, reports). Requires deterministic layout, tables, versioning, branding, preview, accessibility.

**Presentation generation** = slide-deck output (PPTX) from prompts/templates (decks, pitches). Weaver already has a partial implementation: `lib/slack/handlers/slideHandler.ts` (`PptxGenJS` + Google Generative AI), Slack-scoped only.

These are distinct capabilities with different rendering providers, template models, and output formats. Conflating them is the primary gap in LOICI-01's treatment.

---

## Existing Weaver primitives (evidence at f40dc5fb)

| Primitive | File | Capability | Gap |
|-----------|------|-----------|-----|
| Slide generation | `lib/slack/handlers/slideHandler.ts` | PPTX via PptxGenJS; LLM content via Google GenAI | Slack-scoped only; not reusable for general documents; no templates/branding/versioning |
| Preview generation | `lib/preview-generator.ts` | Text/PDF/image preview via mammoth + pdf-parse; in-memory cache | Preview (read), not generation (write); no DOCX/PPTX output |
| Text extraction | `lib/documents/extractText.ts` | PDF/TXT/MD/CSV/JSON extraction (unpdf + pdf-parse) | Input-side only |
| Code/app generation | `lib/code-builder/` | Generates code apps, not documents | Wrong domain |
| Billing/entitlement | `lib/budget/`, `lib/entitlements/documents.ts`, `BILLING.md` | Atomic credit spend, idempotency, refunds | Reusable for gating doc generation |
| Credential broker | `lib/credentials/credential-broker-client.ts` | Tauri IPC opaque credential refs | Reusable for provider API keys |

**Qualified surface available:** billing/entitlement (production-qualified per Phase C) + preview generation (implemented-but-unqualified). Nothing production-qualified for general document output.

---

## Potential rendering providers evaluated (research only, not adopted)

| Provider | License | Output | Fit | Disposition |
|----------|---------|--------|-----|-------------|
| Presenton | Apache-2.0 | PPTX (AI presentations) | Presentation generation only, not DOCX/PDF | Candidate for presentations (permissive) |
| Gotenberg | Docker (various; LibreOffice-based) | PDF/DOCX conversion | General document conversion; Docker dependency | Candidate for general docs (not evaluated live) |
| Native libraries | — | DOCX/PDF/PPTX | No production doc library currently in Weaver | Would be new dependency — not adopted |

**Presenton:** Apache-2.0 (permissive, low copyleft risk), REST API (`/api/v1/ppt/presentation/generate`), JS/TS SDK, webhooks, iframe embed tokens, multi-tenant workspaces. Addresses presentation generation, not general document generation. Docker + Python/FastAPI + Node deployment; LLM provider costs dominate.

**Gotenberg:** Docker-based document conversion API (LibreOffice), converts DOCX→PDF etc. Not evaluated at a pinned revision; not in LOICI-01 candidate matrix. Would be a new production dependency.

**Native libraries:** No DOCX/PDF/PPTX generation library currently in Weaver package.json (not confirmed at lockfile level). Introducing one = new production dependency, prohibited by authorization boundary without separate authorization.

---

## Requirements definition

| Requirement | Status in Weaver | Gap |
|-------------|-----------------|-----|
| DOCX generation | Absent | Full gap |
| PDF generation | Absent (preview only, read-side) | Full gap |
| PPTX generation | Partial (Slack-only, PptxGenJS) | Not reusable outside Slack |
| Reusable business templates | Absent | Full gap |
| Branding | Absent | Full gap |
| Tables & structured data | Absent | Full gap |
| Document previews | Partial (preview-generator, read-side) | Read-side exists; tied to generated output absent |
| Versioning | Absent | Full gap |
| Deterministic rendering | Absent | Full gap |
| Signature-ready PDF output | Absent (no signing integration yet) | Full gap; depends on Phase D provider |
| Accessibility & i18n | Absent | Full gap |

---

## Recommendation (research only)

**Do not adopt new production dependencies.** Per the authorization boundary, no DOCX/PDF/PPTX generation library, Presenton, or Gotenberg is adopted into Weaver production.

**Preferred path:** Reuse existing qualified capabilities where available:
- Billing/entitlement (`lib/budget`, `BILLING.md` pattern) for gating document generation by credits.
- Credential broker for provider API keys (opaque refs).
- Preview generation (`lib/preview-generator`) as the read-side model to mirror for write-side generation.

**If document generation is pursued in a later slice:** Presenton (Apache-2.0) is the cleanest presentation-generation candidate; Gotenberg or a native library would need license + dependency review. Both would run as isolated services behind the Sign Gateway contract boundary (Phase G), not linked into Weaver core.

**Signature-ready PDF output** is a cross-phase dependency: requires a general PDF generation path plus the e-signature provider (Phase D) to produce a signable PDF and return a signed PDF + audit trail.

---

## Phase E verdict: COMPLETE

General document generation (DOCX/PDF) is a full gap in Weaver; presentation generation is partial (Slack-only). No production-qualified document-generation surface exists. No new dependencies adopted. Billing/entitlement + preview generation are the only reusable qualified primitives.

**Recommended next action:** Phase F (commercial economics validation) and Phase G (Sign Gateway contracts). Document generation remains a gap pending separate authorization.
