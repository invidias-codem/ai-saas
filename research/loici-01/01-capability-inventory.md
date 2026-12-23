# LOICI-01 Phase A — Current Capability Inventory

**Repository:** Lattice OS (ai-saas monorepo), `main` @ `f40dc5fb` (verified via git).
**Source of truth:** Direct source reads; no runtime, live-provider, or customer tests performed.
**Classification scale:** production-qualified / implemented-but-unqualified / experimental / planned / absent.
**Constraint:** Do not duplicate existing infrastructure; no production changes from this review.

## 1. Document ingestion and parsing — production-qualified

| Item | File / path | Detail |
|------|-------------|--------|
| Document upload | `app/api/documents/upload/route.ts` | Clerk auth + entitlement gate + GCP storage + text extraction |
| Document CRUD | `app/api/documents/[id]/route.ts`, `audit-worker`, `worker` | Read/audit/process document lifecycle |
| Text extraction | `lib/documents/extractText.ts` | Document text extraction |
| Chunking | `lib/documents/chunkDocument.ts`, `compressor.ts`, `delta/` | Text chunking for embedding |
| Indexing | `lib/documents/indexDocument.ts`, `store.ts` | Embedding + vector store persistence |
| Import pipeline | `app/api/import/{insights,process}/route.ts`, `lib/import/{parsers,exporters,insightsGenerator,memoryExtractor,memoryStorage}.ts` | Import → memory extraction + storage |
| File processing | `lib/fileProcessing/{chunkEmbedder,pdfExtractor}.ts` | PDF extraction + chunk embedding |
| Entitlement | `lib/entitlements/documents.ts` | Premium plan or compute credits required; master bypass |
| GCP storage | `lib/gcp/storage.ts` | Storage client + project ID |

**Disposition:** Production-qualified (auth + entitlement + storage + extraction wired end-to-end). No gap for basic ingestion/parsing.

## 2. Electronic signatures — absent

| Item | Status |
|------|--------|
| E-signature provider integration | Absent — no DocuSign/Documenso/DocuSeal/HelloSign integration found |
| Document signing API | Absent |
| Signature capture / audit | Absent |

Only signature-related code present: webhook HMAC verification (GitHub `x-hub-signature-256` in `lib/github-webhook.ts`, Slack in `lib/slack/`) and ed25519 license-signing verification (license activation). Neither is document e-signature.

**Disposition:** Absent — candidate qualification (Phase B) required if e-signatures are needed for the Phase E document lifecycle.

## 3. Document and presentation generation — implemented but unqualified (partial)

| Item | File / path | Detail |
|------|-------------|--------|
| Slide generation (Slack) | `lib/slack/handlers/slideHandler.ts` | Slack-native slide design/render flow |
| Preview generation | `lib/preview-generator.ts` | Preview artifact generation |
| Open Graph images | `app/api/og/` | OG image generation |
| Code/app generation | `lib/code-builder/`, `app/api/code-builder/*` | Generates code apps (not documents) |
| Image/media generation | `lib/media/{image,music,video}`, `lib/imageGeneration.ts` | Media generation, not documents |
| General docx/pdf generation | Absent | No general document generation library found |

**Disposition:** Implemented but unqualified / partial — slide generation exists only within Slack handler; no general document-generation capability (docx/pdf, templates, mail merge).

## 4. Knowledge retrieval and organizational memory — production-qualified

| Item | File / path | Detail |
|------|-------------|--------|
| Vector store | `lib/memory/vectorStore.ts` | pgvector-backed memory storage |
| Graph store | `lib/memory/graphStore.ts` | Knowledge graph |
| Embedding | `lib/memory/embedding.ts` | Embedding generation |
| Confidence scoring | `lib/memory/confidenceScoring.ts` | Memory confidence |
| Memory events | `lib/memory/memoryEventSchema.ts`, `memoryEvents.ts` | Event-sourced memory writes |
| RAG pipeline | `lib/rag/{codebaseIndexer,knowledgeSync,prContextEnricher,verificationLayer,astChunker,rateLimiter}.ts` | Codebase/RAG indexing, sync, verification |
| Intelligent memory | `lib/intelligentMemory.ts`, `lib/knowledgeContext.ts`, `lib/ragMemory.ts` | Memory context assembly |
| Memory promotion | `lib/memoryPromotion.ts` | Post-generation memory promotion |
| DB schema | `supabase/migrations/` (memories, knowledge_graph, conversations) | Memory + knowledge graph tables |

**Disposition:** Production-qualified — core organizational memory + RAG, tested (test suites exist).

## 5. Browser execution — implemented (vendored anycrawl)

| Item | File / path | Detail |
|------|-------------|--------|
| anycrawl | `anycrawl/` | Vendored browser execution/crawling project (Dockerized, full repo) |
| Web scraping provider | `lib/acquisition/providers/apify/` | Apify acquisition provider (web scraping) |
| Durable ingestion | `lib/acquisition/durable/ingestion.ts`, `src/trigger/acquisitionIngestTask.ts` | Acquisition ingestion task |

**Disposition:** Implemented (anycrawl vendored, Apify provider wired). Qualification status of vendored anycrawl not established — treat as implemented-but-unqualified pending license/commercial review.

## 6. Social media connectors — production-qualified

| Item | File / path | Detail |
|------|-------------|--------|
| Slack | `lib/slack/` (handlers: calendar/image/memory/slide), `app/api/slack`, `functions/src/slackIntegration.ts` | Full Slack bridge + handlers |
| GitHub | `lib/github.ts`, `lib/github-webhook.ts`, `app/api/github` | GitHub App + webhooks |
| Bluesky | `lib/bluesky/`, `app/api/bluesky` | Bluesky connector |
| Trello | `lib/trello.ts` | Trello integration |
| Zapier | `functions/src/zapierIntegration.ts` | Zapier webhooks |

**Disposition:** Production-qualified — multiple social/platform connectors in active use.

## 7. Workflow scheduling — production-qualified

| Item | File / path | Detail |
|------|-------------|--------|
| Inngest | `lib/inngest/{client,functions}`, `app/api/inngest` | Background job scheduling |
| Cron | `app/api/cron/*` | Scheduled routes (profile-builder etc.) |
| Trigger.dev tasks | `src/trigger/{agentLoopTask,codeBuilderTask,sandboxTask,videoCompletionTask,acquisitionIngestTask,...}.ts` | Agent loop, code build, sandbox, video, acquisition tasks |
| Queue | `lib/queue/` | Queue abstraction |
| Scheduled summaries | `functions/src/scheduledSummaries.ts`, `scheduleFactCleanup.ts` | Scheduled maintenance |

**Disposition:** Production-qualified — Inngest + cron + Trigger.dev task workers.

## 8. Business analytics — implemented but unqualified (limited)

| Item | File / path | Detail |
|------|-------------|--------|
| Event tracking | `lib/analytics/track.ts` | Vercel Analytics wrapper (ai_generation, credits_deducted, etc.) |
| Dashboards | `dashboards/` | Dashboard surfaces |

No OLAP, reporting, funnel, or customer-facing analytics platform.

**Disposition:** Implemented but unqualified — basic AI-generation event tracking only; no business analytics/BI capability.

## 9. Image, video and audio generation — production-qualified

| Item | File / path | Detail |
|------|-------------|--------|
| Image generation | `lib/imageGeneration.ts` (Replicate: flux-schnell, sdxl, playground-v2.5), `app/api/image` | Multi-provider image gen with fallback |
| Media storage | `lib/media/{image,music,video}`, `videoArtifact/Store/Provider/Dispatch/ReadAuth` | Media artifact lifecycle |
| Music generation | `lib/media/music.ts`, `weaverMusic.ts`, `app/api/music` | Music via Replicate |
| Video generation | `lib/media/video.ts`, `videoProvider.ts`, `app/api/video` | Video via Replicate |
| Billing | `BILLING.md` (image 3 credits, music 10, video 25; atomic pre-charge + refund) | Credit-gated generation |

**Disposition:** Production-qualified — Replicate-backed media generation with credit billing and refund policy.

## 10. Billing and entitlement enforcement — production-qualified

| Item | File / path | Detail |
|------|-------------|--------|
| Credit billing | `BILLING.md`, `lib/budget/redisKillSwitch.ts`, `lib/credits.ts` | Atomic `spend_credits` RPC, idempotency keys, upfront charging, auto-refunds |
| Entitlements | `lib/entitlements/documents.ts`, `lib/subscription/credits` | Plan/credit-based gating, master bypass |
| Payments | `app/api/stripe`, `app/api/checkout`, `app/api/plan` | Stripe checkout, plan management |
| Monetization migration | `migration_monetization.sql` | Monetization schema |

**Disposition:** Production-qualified — credit billing, entitlement gating, Stripe payments, documented pricing.

## Summary — gaps relevant to LOICI-01

| Capability | Classification | Implication for Phase B |
|------------|---------------|-------------------------|
| Document ingestion/parsing | Production-qualified | Covered — no candidate needed |
| Electronic signatures | **Absent** | Candidate needed (Documenso/DocuSeal) |
| Document/presentation generation | Implemented but unqualified (partial) | General doc generation not covered |
| Knowledge retrieval/memory | Production-qualified | Covered |
| Browser execution | Implemented (vendored anycrawl) | Covered but unqualified |
| Social media connectors | Production-qualified | Covered |
| Workflow scheduling | Production-qualified | Covered |
| Business analytics | Implemented but unqualified (limited) | BI/reporting not covered |
| Image/video/audio generation | Production-qualified | Covered |
| Billing/entitlement | Production-qualified | Covered |

**Primary Phase B targets:** electronic signatures (absent) and general document generation (partial). Browser execution and analytics are secondary/tertiary.
