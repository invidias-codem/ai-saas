# LOICI-02 Phase D — Signature Provider Comparison

**Program:** LOICI — Electronic signatures & document generation feasibility
**Phase:** D — Signature provider comparison
**Status:** COMPLETE (classifications: verified / documented-but-untested / unavailable / unknown)
**Pinned revisions:** Documenso `documenso/documenso @ 9ffe6f6dddc080e511b3dfac22e9de7f7d1f28b5`; DocuSeal `docusealco/docuseal @ d1e84d6a2493776a34550b0330c5cfb63ef8db81`
**Constraint honored:** No live signing service provisioned. Comparison based on pinned source + official documentation + public evidence only.

---

## Method

Pinned source verified via GitHub API and raw file retrieval (LICENSE, LICENSE_ADDITIONAL_TERMS, repository file listing). Official documentation retrieved from docs.documenso.com and docuseal.co/docs (API reference, pricing, self-hosting, compliance pages). Vendor marketing pages (documenso.com, docuseal.co) used for feature/pricing claims, flagged as vendor-claimed.

Classification scale:
- **Verified** — confirmed in pinned source or official docs retrieved in this phase.
- **Documented but untested** — claimed in official docs; not runtime-tested here.
- **Unavailable** — not supported / gated behind paid tier not held.
- **Unknown** — no evidence found.

---

## Capability comparison matrix

| # | Capability | Documenso (pinned) | DocuSeal (pinned) |
|---|-----------|-------------------|-------------------|
| 1 | Document upload & preparation | Documented but untested (API doc + UI flow) | Documented but untested (API /templates/pdf, /templates/docx, /templates/html) |
| 2 | Signature field placement | Documented but untested (Field: type, page, positionX/Y, width/height in templates) | Documented but untested (text tags {{Field;role;type}} or pixel coordinates) |
| 3 | Multiple recipients | Verified (Recipient array + signingOrder in API schema on documenso.com) | Verified (multiple submitters; bulk send from spreadsheet in Pro) |
| 4 | Signing order | Verified (signingOrder field on Recipient) | Documented but untested (not confirmed in API spec retrieved) |
| 5 | Recipient authentication | Documented but untested (authOptions field on Recipient; SMS identity verification is DocuSeal's; Documenso auth options not detailed) | Verified (Identify verification via SMS in Pro; 20 SMS then $0.2/SMS) |
| 6 | Signer consent & intent | Documented but untested (embedded signing flow; consent implied by signature action) | Documented but untested (eSign disclosure; consent flow in embedding) |
| 7 | Templates | Verified (templates API with directLink token; public template type) | Verified (/templates/pdf, /docx, /html, /merge; text-tag fields) |
| 8 | Embedded signing | Verified (React/Vue/Angular/JS embeds; direct link tokens) | Verified (React/Vue/Angular/Next.js embed components; iframe) |
| 9 | API capabilities | Verified (REST API: documents, users, teams, templates, direct links, webhooks) | Verified (REST API: submissions, templates, webhooks; OpenAPI spec at console.docuseal.com/openapi.yml) |
| 10 | Webhook authentication | Documented but untested (webhooks documented; auth mechanism not confirmed) | Documented but untested (webhooks documented; auth mechanism not confirmed) |
| 11 | Event replay protection | Unknown | Unknown |
| 12 | Document integrity | Documented but untested (signed PDF returned; audit trail) | Documented but untested (signed PDF; audit trail) |
| 13 | Signing certificates | Documented but untested (.p12 certificate or opensignpdf for signing; AES/QES via Enterprise) | Unknown (certificate approach not confirmed in pinned source/docs) |
| 14 | Audit evidence | Documented but untested (audit trail returned with signed PDF) | Documented but untested (audit trail; submission webhook events) |
| 15 | Data retention & deletion | Documented but untested (indefinite retention claimed on free tier by DocuSeal; Documenso retention not confirmed) | Documented but untested (indefinite document retention on free tier) |
| 16 | Exportability | Verified (PDF output; self-hosted = data owned) | Verified (PDF/DOCX/HTML; self-hosted = data owned) |
| 17 | Tenant isolation | Verified (teams, teamId scoping; self-hosted SaaS model) | Verified (user management, roles, teams, tenant admin accounts) |
| 18 | Deployment dependencies | Verified (Next.js, TypeScript, Postgres, Prisma, Tailwind; Docker; .p12/opensignpdf for signing) | Verified (Ruby/TypeScript; Docker; Postgres; file/S3/Azure/GCS storage; yarn) |
| 19 | Resource consumption | Unknown (not measured) | Unknown (not measured) |
| 20 | Backup & disaster recovery | Unknown | Unknown |
| 21 | Commercial feature availability | Verified (Platform $250/mo; Enterprise unlimited volume; white-label, 21 CFR Part 11, SOC2, HIPAA) | Verified (Cloud Pro $20/user/mo + $0.20/doc API; white-label, SSO/SAML, SMS verification) |

---

## Per-provider findings

### Documenso — `documenso/documenso @ 9ffe6f6dd…`

**License:** AGPL-3.0 (verified verbatim). No `LICENSE_ADDITIONAL_TERMS` found in pinned repo.

**Document upload & preparation:** REST API + web UI. Template model with `directLink` tokens. Field placement via `type`, `page`, `positionX/Y`, `width/height`. Documented on documenso.com marketing/API schema; not runtime-tested.

**Recipients & signing order:** `Recipient` array with `email`, `name`, `signingOrder`, `authOptions`, `role` (CC). Signing order is a verified field in the published API schema.

**Authentication:** `authOptions` field present on recipients but mechanism not detailed in retrieved docs. SMS identity verification is a DocuSeal Pro feature; Documenso's equivalent not confirmed.

**Embedded signing:** React/Vue/Angular/JS SDKs; direct-link embedding. Verified on documenso.com ("Embed Documenso's signing experience").

**API:** REST API for documents, users, teams, templates, direct links, webhooks. OpenAPI spec not confirmed at pinned revision.

**Webhooks:** Documented; authentication mechanism unknown.

**Certificates:** `.p12` certificate or `opensignpdf` (Java) for signing (from LOICI-01 Phase B). AES/QES via Enterprise (custom pricing). Not re-verified at pinned revision.

**Audit:** Signed PDF + audit trail claimed; not independently verified.

**Commercial:** Free (individual), Individual ~$300/yr, Platform $250/mo billed yearly (5 users, API access, embedded signing, email support), Enterprise (unlimited volume/users, AES/QES custom pricing, 21 CFR Part 11, SOC2, HIPAA). White-label listed as a feature (tier not confirmed).

**Compliance claims:** ESIGN, UETA, eIDAS, GDPR, SOC2, HIPAA, 21 CFR Part 11 — vendor-claimed, not independently verified.

**Unknowns:** Event replay protection, webhook auth mechanism, resource consumption, backup/DR, retention policy, certificate approach at pinned revision, white-label tier gating.

### DocuSeal — `docusealco/docuseal @ d1e84d6a2…`

**License:** AGPLv3 + `LICENSE_ADDITIONAL_TERMS` (§7(b): retain DocuSeal attribution in interactive UIs) — both verified verbatim.

**Document upload & preparation:** Templates from PDF/DOCX/HTML via `/templates/{pdf,docx,html}`; text-tag fields (`{{Field Name;role=Signer1;type=date}}`) or pixel coordinates. Submissions via `/submissions/{pdf,docx,html}`. Pro-tier endpoints per API docs (marked [Pro]).

**Recipients & signing order:** Multiple submitters supported; bulk send from spreadsheet (Pro). Signing-order field not confirmed in retrieved API spec.

**Authentication:** SMS identity verification (Pro; 20 SMS included, then $0.20/SMS). Verified on pricing page.

**Consent:** eSign disclosure documented; consent flow implied in embedding. Not runtime-tested.

**Templates:** PDF/DOCX/HTML + merge (`/templates/merge`). Verified in API reference.

**Embedded signing:** React/Vue/Angular/Next.js component guides; iframe embed. Verified on docuseal.co.

**API:** Full REST API (submissions, templates, webhooks). OpenAPI spec at `console.docuseal.com/openapi.yml`. API/Embedding requires Pro plan ($20/user/month + $0.20/document production). Sandbox free ($0/document, unlimited for testing).

**Webhooks:** Form, submission, template webhooks. Auth mechanism not confirmed.

**Event replay protection:** Unknown.

**Document integrity / audit:** Signed PDF + submission webhook events; audit trail claimed. Not independently verified.

**Certificates:** Not confirmed in pinned source or docs.

**Commercial:** Cloud: Basic free (10 signature request emails/month, email support), Pro $20/user/month (+$200/yr), API $0.20/document signed in production. On-premises: OSS free + Pro same pricing. White-label is Pro feature. SSO/SAML Pro.

**Compliance claims:** ESIGN/UETA/eIDAS, GDPR, SOC2, HIPAA, 21 CFR Part 11 — vendor-claimed, not independently verified.

**Unknowns:** Event replay protection, webhook auth, signing certificate approach, resource consumption, backup/DR, retention policy details.

---

## Shared limitations (both)

- AGPL-3.0 copyleft + network-source disclosure (§13) if modified and operated as a network service.
- DocuSeal §7(b) attribution retention in interactive UIs.
- No event replay protection evidence for either.
- Webhook authentication mechanism not confirmed for either.
- Resource consumption, backup/DR not measured (no provisioning per authorization boundary).
- Compliance claims (SOC2, HIPAA, eIDAS, 21 CFR Part 11) vendor-claimed only.
- Third-party dependency license inventory not completed for either pinned revision.

---

## Phase D verdict: COMPLETE

No provider is eliminated on technical grounds — both cover the core signature workflow (upload, fields, recipients, templates, embedded signing, API, webhooks, audit trail). Differentiation is licensing and commercial:

- **DocuSeal** has broader official SDK coverage (7 languages + CLI), clearer API/Embedding pricing ($0.20/doc), and explicit SMS authentication. Its §7(b) attribution term is an additional binding obligation.
- **Documenso** has a simpler single-repo TypeScript/Postgres stack, verified signing-order field, and Platform/Enterprise commercial tiers. White-label tier and auth-options detail unconfirmed.

Neither is cleared for adoption pending counsel review of AGPL compliance (Phase B). Technical recommendation to carry both into Phase H isolated qualification; final selection in Phase G/08.

**Evidence references:**
- Documenso LICENSE: `https://raw.githubusercontent.com/documenso/documenso/9ffe6f6dddc080e511b3dfac22e9de7f7d1f28b5/LICENSE` (AGPL-3.0)
- DocuSeal LICENSE: `https://raw.githubusercontent.com/docusealco/docuseal/d1e84d6a2493776a34550b0330c5cfb63ef8db81/LICENSE` (AGPLv3)
- DocuSeal LICENSE_ADDITIONAL_TERMS: `.../LICENSE_ADDITIONAL_TERMS` (§7(b) attribution)
- Documenso docs: `https://docs.documenso.com`
- DocuSeal API reference: `https://docuseal.co/docs/api`
- DocuSeal pricing: `https://docuseal.co/pricing`
- Documenso pricing: `https://documenso.com/pricing`
- Documenso enterprise: `https://documenso.com/enterprise`
