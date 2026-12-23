# LOICI-02 Phase B — Licensing and Commercial Rights Assessment

**Program:** LOICI — Electronic signatures & document generation feasibility
**Phase:** B — Licensing and commercial rights
**Status:** COMPLETE (with unresolved legal questions flagged for counsel)
**Pinned revisions:** Documenso `documenso/documenso @ 9ffe6f6dddc080e511b3dfac22e9de7f7d1f28b5`; DocuSeal `docusealco/docuseal @ d1e84d6a2493776a34550b0330c5cfb63ef8db81`
**Disclaimer:** Engineering assessment only. Not legal advice. No claim of legal approval. Counsel review required before any adoption.

---

## Method

License texts retrieved verbatim from the pinned GitHub commits (raw.githubusercontent.com). Feature boundaries, pricing, and integration capabilities assessed from official documentation (docs.documenso.com, docuseal.co/docs, pricing pages) and public vendor sites. All interpretations marked "engineering interpretation" or "unresolved — counsel."

No service provisioning, no paid commitments, no dependency adoption.

---

## Verified license text

### Documenso — `LICENSE` at `9ffe6f6dd…`

- **License:** GNU Affero General Public License v3 (AGPL-3.0), verbatim text confirmed from pinned commit.
- **Key provision (Section 13):** Network interaction — modified versions run on a public server must offer source code to users. This is the distinguishing AGPL clause versus GPL.
- **Permission to run unmodified:** Section 0 affirmatively grants unlimited permission to run the unmodified program; output covered only if it constitutes a covered work.
- **Patent grant:** Section 11 — contributor essential patent claims licensed royalty-free.
- **No warranty:** Standard disclaimer.

### DocuSeal — `LICENSE` + `LICENSE_ADDITIONAL_TERMS` at `d1e84d6a2…`

- **License:** GNU Affero General Public License v3 (AGPLv3), verbatim text confirmed from pinned commit.
- **Section 7(b) Additional Terms** (`LICENSE_ADDITIONAL_TERMS`, verified verbatim): "In accordance with Section 7(b) of the GNU Affero General Public License, a covered work must retain the original DocuSeal attribution in interactive user interfaces."
- **Trademark note (additional terms):** Original DocuSeal attribution must be retained in interactive UIs. This is a branding/trademark-adjacent obligation on top of AGPL.

**Both are AGPL-3.0.** Strong copyleft with network-source disclosure. No permissive license option found in the pinned OSS repositories.

---

## Evaluation matrix

| # | Question | Documenso (pinned `9ffe6f6d…`) | DocuSeal (pinned `d1e84d6a…`) |
|---|----------|-------------------------------|-------------------------------|
| 1 | Complete license text obtained | ✅ AGPL-3.0 verbatim | ✅ AGPLv3 verbatim + `LICENSE_ADDITIONAL_TERMS` |
| 2 | Additional terms | None found in repo | ✅ §7(b): retain DocuSeal attribution in interactive UIs |
| 3 | Community vs commercial feature boundary | Engineering interpretation: self-hosted OSS = community; hosted Platform/Enterprise = commercial (per pricing page) | Engineering interpretation: OSS self-hosted = community; Cloud Pro ($20/user/mo + $0.20/doc API) = commercial |
| 4 | Unmodified self-hosting rights | ✅ AGPL §0 permits unlimited running of unmodified program | ✅ AGPL §0 permits; OSS "Free Forever" tier documented |
| 5 | Modified-service obligations | AGPL §13: modified version on public server → offer source to users | AGPL §13: same; plus §7(b) attribution retention |
| 6 | AGPL network interaction | ✅ AGPL §13 applies (network server software) | ✅ AGPL §13 applies |
| 7 | API integration & embedded signing rights | ✅ REST API + embedded signing (React/Vue/Angular/JS) documented; webhooks | ✅ REST API + webhooks + SDKs (JS/TS, Python, Ruby, PHP, Java, C#, Go, CLI); embedded components |
| 8 | White-labeling & branding restrictions | Engineering interpretation: White-label is a paid Platform/Enterprise feature per pricing page; OSS self-host retains Documenso branding (verify) | ✅ §7(b) requires DocuSeal attribution in interactive UIs; Pro plan adds "your company logo" (implying OSS lacks white-label) |
| 9 | Multi-tenant SaaS operation | Documented (teams, self-hosted SaaS model + managed cloud) | Documented (user management, roles, teams, SSO in Pro) |
| 10 | Redistribution obligations | AGPL §4–5: verbatim/modified conveyance with source + license notice | AGPL §4–5: same |
| 11 | Commercial feature licensing | Platform ($250/mo billed yearly) + Enterprise (unlimited volume, custom pricing for AES/QES) | Cloud Pro ($20/user/month + $0.20/document API production); on-premises Pro same pricing |
| 12 | Third-party dependency licenses | Not inventory-complete at pinned revision (not enumerated) | Not inventory-complete at pinned revision (yarn.lock 359KB, dependency tree not reviewed) |
| 13 | Trademark restrictions | "Documenso" trademark per Terms page (not retrieved) | §7(b) attribution = de facto trademark-in-interactive-UI requirement; wordmark terms not retrieved |

---

## Detailed findings

### Documenso

**License:** AGPL-3.0, no additional terms file found in the pinned repository root listing.

**Self-hosting:** Docker/Kubernetes/Railway self-hosting guide published. Unmodified self-hosting permitted under AGPL §0. Signing requires a `.p12` certificate or `opensignpdf` (Java) — certificate operations are an operational consideration, not a license term.

**Commercial features:** Pricing page shows Free (individual), Individual ($300/yr, ~$25/mo), Platform ($250/mo billed yearly, includes 5 users, API access, embedded signing, email support), Enterprise (unlimited volume/users, custom pricing for AES/QES, 21 CFR Part 11, SOC2, HIPAA compliance). White-label listed as a feature on the marketing site; engineering interpretation: gated to paid tiers, not available in OSS self-host.

**Multi-tenant:** Teams with owner/member/compliance roles documented. Self-hosted SaaS model supported.

**API/embedding:** REST API for document creation, user management, templates, direct links. Embedded signing via React/Vue/Angular/JS SDKs. Webhooks documented. Templates with direct linking. Compliance claims: ESIGN, UETA, eIDAS, GDPR, SOC2, HIPAA, 21 CFR Part 11 (claims not independently verified).

**Unresolved legal questions (counsel):**
- Whether white-label/embedding in OSS self-host is permitted or reserved to paid tiers (marketing vs license text conflict).
- Trademark usage limits for "Documenso" branding in customer-facing embeds (Terms not retrieved at pinned revision).
- Whether running Documenso unmodified as a backend signing service for Weaver (users sign within Weaver's UI, not Documenso's) constitutes "network interaction" triggering §13 source disclosure if Weaver is modified to integrate it.

### DocuSeal

**License:** AGPLv3 + Section 7(b) Additional Terms requiring DocuSeal attribution retention in interactive user interfaces.

**Self-hosting:** "Open source / Free" tier documented: indefinite document retention, users management, 10 field types, multiple signers, own SMTP, GitHub Discussions support. On-premises deployment documented. Unmodified self-hosting permitted under AGPL §0.

**Commercial features:** Cloud Pro $20/user/month (+$200/year option). API and Embedding: $0.20/document signed in production (sandbox free). Pro plan required for API/Embedding license keys. White-label (your logo), own email, personalized email, SSO/SAML, user roles/teams, SMS identity verification, bulk send, payments — Pro features.

**Multi-tenant:** User management, roles, teams, SAML SSO in Pro. Tenant-admin accounts documented in pricing examples.

**API/embedding:** REST API + webhooks (form, submission, template). SDKs for JS/TS, Python, Ruby, PHP, Java, C#, Go, CLI. Embedded signing for React/Vue/Angular/Next.js. Templates from PDF/DOCX/HTML with text-tag fields. Compliance claims: ESIGN/UETA/eIDAS, GDPR, SOC2, HIPAA, 21 CFR Part 11 (claims not independently verified).

**Unresolved legal questions (counsel):**
- Whether §7(b) attribution obligation extends to Weaver's UI when DocuSeal is embedded via iframe/component (interactive UI attribution placement).
- Whether AGPL §13 is triggered when Weaver (modified) calls DocuSeal's API as a separate service — engineering interpretation: separate service boundary avoids derivative-work combination, but counsel must confirm the aggregation/mere-aggregation analysis.
- Third-party dependency license inventory not completed (yarn.lock not audited); potential incompatible dependencies within the AGPL bundle.

---

## Service isolation is NOT automatic legal clearance

Running Documenso/DocuSeal as an isolated service behind an API boundary reduces (but does not eliminate) copyleft risk. AGPL §13 source-disclosure applies to modifications of the covered program itself made available over the network. Weaver calling an unmodified Documenso/DocuSeal instance over HTTP is arguably mere aggregation, but:
- Any Weaver-side adaptation, fork, or modification of the provider code creates derivative-work obligations.
- AGPL compliance (source offer, license notices, attribution retention) still applies to the provider deployment.
- Counsel must confirm the aggregation boundary and §7(b) attribution mechanics before any deployment.

**Position:** Do not treat isolation as clearance. Treat it as risk reduction pending counsel sign-off.

---

## Counsel-ready summary

**Verified (license text):**
- Both providers are AGPL-3.0 at the pinned revisions. DocuSeal additionally binds §7(b) attribution retention in interactive UIs.
- Both permit unlimited running of unmodified software (AGPL §0).
- Both trigger AGPL §13 network-source disclosure if modified and operated as a network service.

**Engineering interpretation (not legal):**
- Self-hosted OSS use carries $0 license fee but full AGPL compliance burden (source offer, notices, attribution).
- Commercial/white-label/embedded-signature-for-SaaS features appear gated to paid tiers on both vendors' pricing pages — using them without a commercial license risks contract/copyright exposure.
- API integration into Weaver via isolated service is the least-risky architectural pattern, but not automatically clear.

**Unresolved legal questions (require counsel):**
1. Does Weaver's integration pattern (calling provider API from Weaver UI) keep the works separate, or does it create an aggregate/derivative work under AGPL?
2. Is white-label removal of vendor branding permitted in OSS self-host, or reserved to paid tiers?
3. What exactly must the §7(b) DocuSeal attribution look like, and where, in a Weaver-embedded signing flow?
4. Trademark usage limits for both marks in customer-facing documents/emails.
5. Third-party dependency license inventory within both pinned repos (not completed).

**Recommendation:** Neither provider is cleared for adoption. Present both to counsel with the pinned revisions, license texts, and integration pattern before any isolated qualification proceeds.

**Next action:** Counsel review of AGPL compliance posture + §7(b) attribution + trademark terms. If cleared, Documenso vs DocuSeal selection proceeds on technical/commercial grounds (Phase D).
