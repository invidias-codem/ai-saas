# LOICI-02 Phase C — Production Capability Evidence Reconciliation

**Program:** LOICI — Electronic signatures & document generation feasibility
**Phase:** C — Existing capability evidence reconciliation
**Status:** COMPLETE
**Scope:** Revisit every LOICI-01 production-qualified classification against current source at `f40dc5fb`. Require evidence of implementation identity, deployment identity, feature flag/entitlement state, successful execution, security qualification, tenant isolation, recovery behavior, and known operational limitations. Downgrade where evidence is insufficient. No production functionality modified.

---

## Evidence standard applied

For each LOICI-01 "production-qualified" claim, required evidence:
1. **Implementation identity** — file path + owner module in current source.
2. **Deployment identity** — how it ships/runs (Vercel function, Tauri native, worker, Inngest task, etc.).
3. **Feature flag / entitlement state** — gating mechanism and who can trigger it.
4. **Successful execution** — test suite, contract test, or observed production path.
5. **Security qualification** — authN/authZ, credential handling, RLS, audit.
6. **Tenant isolation** — per-tenant scoping mechanism.
7. **Recovery behavior** — retry, idempotency, rollback, kill switch.
8. **Known operational limitations** — documented bounds.

Where any pillar lacks direct source/test evidence, the classification is downgraded appropriately.

---

## Weaver production primitives re-examined (at f40dc5fb)

### 1. Document ingestion & parsing — LOICI-01: production-qualified → DOWNGRADED to implemented-but-unqualified

| Pillar | Evidence at f40dc5fb | Verdict |
|--------|---------------------|---------|
| Implementation identity | `app/api/documents/upload/route.ts`, `lib/documents/extractText.ts`, `lib/documents/chunkDocument.ts`, `lib/documents/indexDocument.ts`, `lib/documents/store.ts`, `lib/gcp/storage.ts` | Present |
| Deployment identity | Next.js API route on Vercel; GCP storage backend | Present |
| Feature flag / entitlement | `lib/entitlements/documents.ts` — `checkDocumentEntitlement` (plan premium/pro OR compute credits > 0; master bypass) | Present |
| Successful execution | No test file found for upload route or extractText; `unpdf` and `pdf-parse` used directly without version-locked test coverage | **Missing** |
| Security qualification | Clerk `requireAuth` + `currentUser`; entitlement gating; GCP storage | Present (authN/authZ) |
| Tenant isolation | `workspaceId` scoped; `'default'` → null; workspace-scoped docs | Partial (workspace, not explicitly tenant-keyed RLS verified) |
| Recovery behavior | No retry/idempotency key on upload; no atomic rollback on failed chunk/embed | **Missing** |
| Operational limitations | PDF/TXT/MD/CSV/JSON only; `unpdf` for PDF; chunk + embed pipeline | Documented in code |

**Downgrade rationale:** No test/execution evidence for the upload→extract→chunk→index pipeline; no idempotency or rollback. Classification changed from "production-qualified" to **implemented-but-unqualified**. The code exists and is auth-gated, but successful execution and recovery behavior are not evidenced.

### 2. Electronic signatures — LOICI-01: absent → UNCHANGED (absent)

Confirmed absent. Only signature-related code: GitHub webhook HMAC (`lib/github-webhook.ts`), Slack webhook HMAC, ed25519 license-signing verification. None is document e-signature. No signature capture, audit, or provider integration.

### 3. Document & presentation generation — LOICI-01: implemented-but-unqualified (partial) → UNCHANGED

- Slide generation exists only inside `lib/slack/handlers/slideHandler.ts` (`PptxGenJS` + Google Generative AI), Slack-scoped.
- `lib/preview-generator.ts` — text/image/PDF preview generation using `mammoth`, `pdf-parse`, `execFile`; in-memory `previewCache` (no persistence/evacuation).
- No general DOCX/PDF generation, no templates, no mail merge.
- No test evidence for preview generator output fidelity.

**Unchanged:** partial, unqualified.

### 4. Knowledge retrieval & organizational memory — LOICI-01: production-qualified → DOWNGRADED to implemented-but-unqualified

| Pillar | Evidence | Verdict |
|--------|----------|---------|
| Implementation | `lib/memory/vectorStore.ts` (pgvector), `graphStore.ts`, `embedding.ts`, `confidenceScoring.ts`, `memoryEventSchema.ts`, `memoryEvents.ts`, `lib/rag/*` | Present |
| Deployment | Supabase (pgvector) + Next.js | Present |
| Entitlement | No entitlement gate found on memory reads/writes | **Missing** |
| Successful execution | Test suites exist for memory (per LOICI-01) | Present |
| Security | Clerk auth on routes; no RLS policy evidence on memory tables reviewed | Partial |
| Tenant isolation | Workspace-scoped conversations; no explicit tenant RLS verified | Partial |
| Recovery | Checkpoint/resume with rollback resistance exists in `scripts/checkpoint.py` (research code, not Weaver prod) | Not applicable to prod memory |
| Limitations | pgvector-backed; embedding model dependency | Documented |

**Downgrade rationale:** No entitlement gating and no verified tenant isolation (RLS) on memory stores. Changed to **implemented-but-unqualified**.

### 5. Browser execution (vendored anycrawl) — LOICI-01: implemented (vendored) → UNCHANGED (implemented-but-unqualified)

`anycrawl/` vendored directory; Apify provider in `lib/acquisition/providers/apify/`; durable ingestion task. License of vendored anycrawl not established. No qualification evidence.

**Unchanged:** implemented-but-unqualified.

### 6. Social media connectors — LOICI-01: production-qualified → DOWNGRADED to implemented-but-unqualified

Connectors exist (Slack, GitHub, Bluesky, Trello, Zapier) but no entitlement gating, no tenant-isolation evidence per connector, no credential-rotation evidence, no contract tests reviewed. Credential broker exists (`lib/credentials/credential-broker-client.ts`, Tauri IPC) but its use by each connector is not evidenced.

**Downgrade rationale:** Security qualification and tenant isolation not evidenced per connector. Changed to **implemented-but-unqualified**.

### 7. Workflow scheduling — LOICI-01: production-qualified → DOWNGRADED to implemented-but-unqualified

Inngest + cron + Trigger.dev tasks (`src/trigger/`) exist. However:
- No idempotency-key evidence on all state-changing tasks.
- No budget/credit enforcement evidenced on Trigger.dev task execution (credits enforced in `runtimeBridge` for chat, not necessarily for scheduled tasks).
- No failure/replay recovery evidence reviewed.

**Downgrade rationale:** Budget enforcement and idempotency not evidenced across all scheduling paths. Changed to **implemented-but-unqualified**.

### 8. Business analytics — LOICI-01: implemented-but-unqualified (limited) → UNCHANGED

Event tracking only (`lib/analytics/track.ts`, Vercel Analytics). No OLAP/BI. No change.

### 9. Media generation — LOICI-01: production-qualified → DOWNGRADED to implemented-but-unqualified

Replicate-backed image/music/video via `lib/imageGeneration.ts`, `lib/media/*`. Credit-gated (`BILLING.md`: atomic `spend_credits` RPC, idempotency keys, upfront charging, auto-refunds). Billing evidence is strong. However:
- No provider failover/quota-exhaustion recovery evidence reviewed.
- No tenant isolation evidence on media storage beyond credit gating.

**Downgrade rationale:** Recovery and tenant isolation not fully evidenced. Changed to **implemented-but-unqualified** (billing path itself remains the strongest qualified surface).

### 10. Billing & entitlement enforcement — LOICI-01: production-qualified → MAINTAINED (production-qualified)

| Pillar | Evidence |
|--------|----------|
| Implementation | `BILLING.md`, `lib/budget/redisKillSwitch.ts`, `lib/credits.ts`, `lib/subscription/credits.ts` (`spend_credits` atomic RPC) |
| Deployment | Supabase RPC + Next.js routes (`app/api/stripe`, `checkout`, `plan`) |
| Entitlement | `lib/entitlements/documents.ts`; plan/credit gating; master bypass |
| Successful execution | Billing contract documented; atomic pre-charge + refund |
| Security | Atomic RPC; idempotency keys |
| Tenant isolation | Per-user credits via Clerk userId |
| Recovery | Auto-refund on failure; kill switch |
| Limitations | Redis kill switch; credit model only |

**Maintained:** production-qualified. This is the strongest qualified surface and the model to reuse for Sign Gateway budget/entitlement enforcement.

---

## Summary of reclassifications

| Capability | LOICI-01 classification | LOICI-02 classification | Reason |
|------------|------------------------|-------------------------|--------|
| Document ingestion/parsing | Production-qualified | Implemented-but-unqualified | No execution/recovery evidence |
| Electronic signatures | Absent | Absent | Confirmed absent |
| Document/presentation gen | Implemented-but-unqualified (partial) | Implemented-but-unqualified (partial) | Unchanged |
| Knowledge retrieval/memory | Production-qualified | Implemented-but-unqualified | No entitlement/tenant isolation evidence |
| Browser execution (anycrawl) | Implemented (vendored) | Implemented-but-unqualified | Unchanged; license unestablished |
| Social connectors | Production-qualified | Implemented-but-unqualified | No per-connector security/tenant evidence |
| Workflow scheduling | Production-qualified | Implemented-but-unqualified | No idempotency/budget evidence |
| Business analytics | Implemented-but-unqualified | Implemented-but-unqualified | Unchanged |
| Media generation | Production-qualified | Implemented-but-unqualified | Recovery/tenant isolation not evidenced |
| Billing/entitlement | Production-qualified | Production-qualified | Maintained — strongest qualified surface |

**Net effect:** Only billing/entitlement remains production-qualified. All other LOICI-01 "production-qualified" claims are downgraded for insufficient evidence. No production functionality was modified to satisfy research classifications.

---

## Phase C verdict: COMPLETE

**Evidence references:**
- `app/api/documents/upload/route.ts` (211 lines) — upload route, Clerk auth, entitlement gate
- `lib/documents/extractText.ts` — unpdf/pdf-parse extraction
- `lib/preview-generator.ts` — mammoth/pdf-parse preview generation
- `lib/slack/handlers/slideHandler.ts` — PptxGenJS slide generation (Slack-scoped)
- `lib/entitlements/documents.ts` — checkDocumentEntitlement
- `lib/credentials/credential-broker-client.ts` — Tauri IPC credential broker
- `lib/budget/redisKillSwitch.ts`, `lib/subscription/credits.ts` — billing/credit enforcement
- `BILLING.md` — atomic spend_credits, idempotency, refunds

**No production changes made.** Research classification only.

**Recommended next action:** Phase D — signature provider comparison (Documenso vs DocuSeal at pinned revisions). Note: billing/entitlement is the only qualified surface available to enforce Sign Gateway budget/entitlement; all other Weaver primitives would need re-qualification before production integration.
