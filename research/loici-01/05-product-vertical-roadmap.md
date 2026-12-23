# LOICI-01 Phase E — Weaver Document Lifecycle + Roadmap

## Phase E — Initial product vertical: Weaver document lifecycle

**Authorized scope:** Synthetic documents and isolated infrastructure for qualification only. No production migrations, no customer outreach, no merges.

### Lifecycle flow

1. **Document ingestion** — customer uploads proposal/RFP/source document. Reuses existing production document ingestion (`lib/documents`, `app/api/documents/upload`, entitlement-gated via `lib/entitlements/documents.ts`), GCP storage, text extraction + chunking + vector indexing.
2. **Contextual interpretation** — RAG over the ingested document + organizational memory (`lib/rag`, `lib/memory`, vectorStore/graphStore) to extract requirements, parties, dates, pricing, and risk clauses. Synthetic documents only; no customer data.
3. **Proposal generation** — LLM generates proposal from interpretation + templates. Existing code-generation path (`lib/code-builder`) is the closest analog; general document generation is a Phase B gap (Presenton candidate for decks, Docling for PDF understanding).
4. **Human approval** — generated proposal is **proposed, not auto-merged** (existing human-gate invariant: generated PRs/code artifacts are proposed). Reviewer approves/rejects with an audit record.
5. **Electronic signature** — approved document sent to isolated e-signature service (Documenso or DocuSeal, Phase B isolated-service disposition). AGPL boundary contained; credential broker for provider keys; signed PDF + audit trail returned.
6. **Evidence archival** — signed document + approval record + authorization decision archived to organizational memory (`lib/memory`, Supabase `memories`/`knowledge_graph`) with tamper-evident metadata.
7. **Authorized follow-up** — post-signature tasks (renewal reminders, amendment routing) via existing scheduling (`lib/inngest`, `app/api/cron`), gated by entitlement and budget.

### Data boundary
- Synthetic documents only during qualification.
- No customer data, no production credential changes, no paid provider commitments.
- E-signature provider credentials via opaque refs (credential broker), never raw keys to clients.

---

## Dependency and security assessment

### Dependencies (external candidates, research only)

| Candidate | License | Ops dependency | Integration risk |
|-----------|---------|----------------|------------------|
| Documenso | AGPL-3.0 | Node/Postgres/Docker; .p12 signing cert | High (copyleft boundary + cert ops) |
| DocuSeal | AGPLv3 + §7(b) | Ruby/TS/Docker + storage | High (copyleft + storage choice) |
| Presenton | Apache-2.0 | Python/FastAPI/TS/Docker; LLM provider | Moderate (provider cost, permissive OK) |
| Browser Use | MIT | Python/Chromium/Docker | Low–moderate (MIT, overlaps anycrawl) |
| Metabase | AGPL-3.0 | JVM/Clojure/Docker | High (copyleft; prefer external provider) |
| Others | various | various | Deferred/reference only |

### Security assessment (research-level, not live-tested)

- **Copyleft containment:** AGPL/GPL candidates must run as isolated services behind API boundaries; never linked/vendored into Weaver core. Legal review required before adoption.
- **Credential handling:** provider credentials via credential broker (opaque refs, no raw-key readback) — consistent with existing `lib/credentials/credential-broker-client.ts`.
- **Signature verification:** e-signature provider must return verifiable signed PDF + audit trail; Weaver stores the audit record but does not re-sign.
- **Tenant isolation:** per-tenant scoping at registry + Decision Plane (ADR C-3/C-4); no cross-tenant data leakage.
- **Idempotency:** state-changing calls (signature requests, archive writes) idempotency-keyed (BILLING.md pattern).
- **Authentication:** Clerk identity + workspace-scoped authorization; Decision Plane is the authority (no bypass).
- **Not assessed live:** provider SOC2, vulnerability history, pen-test results, key rotation — all "verify before adoption."

---

## Phased implementation roadmap

| Phase | Scope | Gate | Authorization required |
|-------|-------|------|------------------------|
| E.1 | Document ingestion + contextual interpretation on synthetic docs (reuse existing) | Synthetic docs ingest + interpreted correctly | Research only |
| E.2 | Proposal generation (template-based) + human approval gate | Proposal generated; approval recorded | Research only |
| E.3 | Isolated e-signature service (Documenso or DocuSeal) + signed PDF return | Signature obtained; audit trail archived | Research + legal (AGPL review) |
| E.4 | Evidence archival + authorized follow-up (scheduling) | Archive + follow-up task created | Research only |
| E.5 | Pilot on isolated infra with synthetic customers | Pilot success criteria met | Separate production authorization |

No phase proceeds to production without a separate authorization. Merge of PR #610 (WVR-SET-01, unrelated) remains in draft and is not part of LOICI-01 production.

---

## Initial document workflow demonstration plan

**Environment:** Isolated, synthetic-only infrastructure (no production, no customer data).

**Demo scenario:** A synthetic customer uploads a synthetic RFP; Weaver ingests it, interprets requirements, generates a proposal, a human reviewer approves, the approved doc is sent to the isolated e-signature service, the signed PDF is archived, and a follow-up task is scheduled.

**Steps:**
1. Provision isolated infra (self-hosted e-signature service + Weaver instance on disposable env).
2. Upload synthetic RFP → verify ingestion + extraction (`lib/documents`).
3. Run contextual interpretation → verify requirement extraction (RAG over synthetic doc + memory).
4. Generate proposal → verify output + human approval UI (propose, not auto-merge).
5. Send to e-signature service → verify signed PDF returned + audit record.
6. Archive signed doc + approval → verify in memory store.
7. Schedule follow-up → verify task created via Inngest/cron.

**Success criteria:** All 7 steps complete end-to-end on synthetic data; no production systems touched; no customer data used; authorization decision recorded for each step.

**Deliverable:** Demo runbook + results (pass/fail per step), not production code.

---

## Explicit blockers and evidence gaps

### Blockers
- E-signature capability is absent in Weaver; must integrate an AGPL/GPL service — legal copyleft review is a hard gate before any code adoption.
- General document generation is only partial (Slack slides); no production docx/pdf generation path exists.
- No live qualification of any Phase B candidate (no runtime tests, no provider SOC2, no paid commitment).
- Support cost model dominates at T4/T5 (Phase D) — pricing/staffing must be validated before commercial claims.

### Evidence gaps (must be closed before production consideration)
- Live runtime qualification of registry + provider adapters (none performed).
- Provider security histories, pen-test reports, SOC2, key rotation (none reviewed).
- Commit-pinned dependency hashes verified against actual build (SHAs collected in Phase B but not built/tested).
- AGPL/GPL compliance posture and legal sign-off (not obtained).
- Cost model validated against vendor quotes and real usage (Phase D figures are estimates).
- Pilot success criteria defined and measured (not yet run).

### Authorization boundary (reiterated)
Research, architecture, and isolated feasibility testing only. No production migrations, production credential changes, paid provider commitments, dependency adoption into production, customer outreach, or merges without separate authorization. Do not claim commercial or production readiness without supporting evidence.
