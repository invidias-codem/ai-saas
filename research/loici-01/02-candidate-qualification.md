# LOICI-01 Phase B — Candidate Qualification Matrix

**Method:** Verified repo identity + latest default-branch commit SHA via GitHub API; license from repo README/GitHub license metadata. All other fields assessed from public docs/README; marked "verify" where not directly confirmed. No runtime, live-provider, or paid tests performed. Research only — no dependency adopted into production.

## Qualification matrix

| # | Candidate | Repo | License | Commit SHA (default branch) | Primary use | Multi-tenant | Weaver overlap | Disposition |
|---|-----------|------|---------|-----------------------------|-------------|--------------|----------------|-------------|
| 1 | Docling | docling-project/docling | Apache-2.0 | c56ff39f95bf10d698fb8d134d70cff0542171a7 | PDF/document parsing | Verify | Partial (doc ingestion exists) | Reference only |
| 2 | Documenso | documenso/documenso | AGPL-3.0 | 9ffe6f6dddc080e511b3dfac22e9de7f7d1f28b5 | E-signature | Verify (Saas+self-host) | Absent (e-sign missing) | Isolated service |
| 3 | DocuSeal | docusealco/docuseal | AGPL-3.0 | d1e84d6a2493776a34550b0330c5cfb63ef8db81 | E-signature / PDF forms | Verify (teams/SSO) | Absent (e-sign missing) | Isolated service |
| 4 | Presenton | presenton/presenton | Apache-2.0 | 259ee3ad22195eb51f95b8ccb72d783457c14a4a | AI presentation gen | Verify (multi-user workspaces) | Partial (Slack slides only) | Isolated service |
| 5 | Metabase | metabase/metabase | AGPL-3.0 | fa84d5d1dbfb26e260b00eca62521dbc211301f2 | BI / embedded analytics | Yes (enterprise) | Limited (event tracking only) | External provider |
| 6 | changedetection.io | dgtlmoon/changedetection.io | Verify | 2c15b77c977d2a5ea82737c719aea99d5a8ee4a4 | Web change monitoring | Verify | Partial (anycrawl/Apify) | Reference only |
| 7 | WhisperX | m-bain/whisperX | BSD-2-Clause | 8d8e43bf3698dd1df4b011c0f1a8dd1d468ae365 | ASR / forced alignment | Verify | Partial (media exists, no ASR) | Reference only |
| 8 | Postiz | gitroomhq/postiz-app | AGPL-3.0 | ed3eeb6df2054dbc9697b2a525967553b471f31b | Social media scheduling | Verify (teams) | Partial (connectors, no scheduling) | Isolated service |
| 9 | Browser Use | browser-use/browser-use | MIT | 68dd14f0b5203a086dac0f50acee6b3322e4bd7f | Browser automation for AI agents | Verify | Partial (vendored anycrawl) | Isolated service |
| 10 | Pipecat | pipecat-ai/pipecat | BSD-2-Clause | a5dc0dd4782b5df7a6750de03d47fa6d44b2a832 | Real-time voice/multimodal agents | Verify | Partial (media exists, no voice) | Reference only |
| 11 | Formbricks | formbricks/formbricks | AGPLv3 | 3006cd00f21606cdd2585bb57c6036fe46e2dd5f | Surveys / experience management | Verify | Absent | Reference only |
| 12 | ComfyUI | Comfy-Org/ComfyUI | GPLv3 | 3345662d7ab15b79fad722a618152b8d3d4dc7a7 | Node-based media generation | Verify | Partial (media gen via Replicate) | Reference only |

**Disposition key:** native implementation = build into Weaver core; external provider = use managed SaaS; isolated service = self-host in separate service boundary (copyleft containment); reference only = document, do not integrate; deferred = revisit later; rejected = do not pursue.

## Per-candidate detail

### 1. Docling — document/PDF parsing
- **Repo:** https://github.com/docling-project/docling @ `c56ff39f…` (default branch)
- **License:** Apache-2.0 (permissive) — compatible with commercial embedding.
- **API/embedding:** Python library + `docling-serve` HTTP server (`POST /v1/convert/file`). Batch processor available.
- **Multi-tenant:** Not native; tenant isolation must be added at the integration boundary.
- **Deployment deps:** Python, PyTorch, GPU optional (CPU works), Docker available via docling-serve.
- **Security/maintenance:** Active IBM project; frequent releases; OCR regression issues tracked publicly.
- **Resource requirements:** Moderate; GPU recommended for throughput, CPU viable for low volume.
- **Estimated operating cost:** Low–moderate (self-hosted; GPU instance if high throughput).
- **Data portability:** High (outputs Markdown/JSON/HTML; local processing keeps data in boundary).
- **Weaver overlap:** Partial — Weaver has production document ingestion/parsing (`lib/documents`, `app/api/documents`). Docling offers stronger PDF understanding.
- **Integration complexity:** Moderate (new Python service alongside TypeScript Weaver).
- **Commercial use cases:** Customer document ingestion improvement, PDF parsing for proposals/contracts.
- **Recommended disposition:** Reference only. Weaver already meets the ingestion requirement; adopt Docling only if PDF parsing quality becomes a measurable blocker.

### 2. Documenso — electronic signatures
- **Repo:** https://github.com/documenso/documenso @ `9ffe6f66…`
- **License:** AGPL-3.0 (strong copyleft; requires network-source disclosure if combined/distributed).
- **API/embedding:** REST API, embedded signing (React/Vue/Angular/JS), webhooks, signing workflow (prepare→send→sign→complete/seal).
- **Multi-tenant:** Yes (self-hosted SaaS model + managed cloud).
- **Deployment deps:** Next.js, TypeScript, Postgres, Prisma, Tailwind; Docker. Signing needs .p12 certificate or opensignpdf (Java).
- **Security/maintenance:** Active (16k stars, 63 releases); SECURITY.md present; public vulnerability disclosure.
- **Resource requirements:** Moderate (Node + Postgres).
- **Estimated operating cost:** Low–moderate (self-hosted); certificate costs minor.
- **Data portability:** High (self-hosted; PDFs + audit trail owned).
- **Weaver overlap:** Absent — Weaver has no e-signature capability (only webhook/license signing).
- **Integration complexity:** High (new service + AGPL copyleft boundary management).
- **Commercial use cases:** Proposal/contract signing in Phase E document lifecycle; legally binding signatures (ESIGN/UETA/eIDAS claimed).
- **Recommended disposition:** Isolated service — self-hosted behind a strict API boundary so AGPL does not infect Weaver core. Verify AGPL compliance posture with legal before adoption.

### 3. DocuSeal — electronic signatures / PDF forms
- **Repo:** https://github.com/docusealco/docuseal @ `d1e84d6a…`
- **License:** AGPLv3 + Section 7(b) Additional Terms.
- **API/embedding:** REST API + webhooks + SDKs (JS/TS, Python, Ruby, PHP, Java, C#, Go, CLI); embedded form/signing components (React/Vue/Angular).
- **Multi-tenant:** Yes (user management, roles, teams, SAML SSO in Pro).
- **Deployment deps:** Ruby/TypeScript, Docker (`docuseal/docuseal`), file/S3/Azure/GCS storage.
- **Security/maintenance:** Active (3.3k commits); SECURITY.md; compliance claims (ESIGN/UETA/eIDAS, GDPR).
- **Resource requirements:** Moderate (Ruby app + Postgres + storage).
- **Estimated operating cost:** Low–moderate (self-hosted; storage costs scale with document volume).
- **Data portability:** High (self-hosted; documents owned).
- **Weaver overlap:** Absent — e-signature missing.
- **Integration complexity:** High (new service + AGPL boundary).
- **Commercial use cases:** Same as Documenso (Phase E signing step); PDF form filling + signatures.
- **Recommended disposition:** Isolated service. DocuSeal has broader embedding SDKs than Documenso; compare both at integration time. AGPL boundary + legal review required.

### 4. Presenton — AI presentation generation
- **Repo:** https://github.com/presenton/presenton @ `259ee3ad…`
- **License:** Apache-2.0 (permissive).
- **API/embedding:** REST API (`/api/v1/ppt/presentation/generate`), JS/TS SDK, webhooks, iframe embed tokens, BYOK model providers.
- **Multi-tenant:** Yes (multi-user workspaces, admin panel).
- **Deployment deps:** Python (FastAPI backend), TypeScript frontend, Node.js, Python 3.11+, uv, Docker (`ghcr.io/presenton/presenton`), optional GPU.
- **Security/maintenance:** Active (12k stars, 2025–); public API keys per user; no claimed training on user data.
- **Resource requirements:** Moderate–high (LLM/image provider costs dominate; GPU optional for local models).
- **Estimated operating cost:** Variable (provider API credits; one credit/slide claimed).
- **Data portability:** High (editable PPTX/PDF export).
- **Weaver overlap:** Partial — Weaver has slide generation only inside Slack (`slideHandler.ts`); no general presentation generation.
- **Integration complexity:** Moderate (Python service; permissive license eases embedding).
- **Commercial use cases:** Proposal deck generation in Phase E; automated reporting/presentations.
- **Recommended disposition:** Isolated service. Permissive license makes it the cleanest presentation-generation candidate if deck generation is prioritized.

### 5. Metabase — business intelligence / embedded analytics
- **Repo:** https://github.com/metabase/metabase @ `fa84d5d1…`
- **License:** AGPL-3.0 (open-source edition); commercial editions under Metabase Commercial Software License.
- **API/embedding:** Embedding SDKs (JS/React, Next.js, Angular, Node), REST API, native SQL editor, dashboards, AI agent (Metabot).
- **Multi-tenant:** Yes (enterprise workspaces, SAML, SoC2 Type 2 on cloud).
- **Deployment deps:** Java/Clojure backend, TypeScript frontend, Docker, app DB.
- **Security/maintenance:** Mature (2015–, 51k stars); SoC2 Type 2 on cloud; public SECURITY.md; bug bounty.
- **Resource requirements:** Moderate–high (JVM; scales with query volume).
- **Estimated operating cost:** Moderate (self-hosted infra) or subscription (Metabase Cloud).
- **Data portability:** High (SQL-based; user content exportable via Representations format).
- **Weaver overlap:** Limited — Weaver analytics is event tracking only (`lib/analytics/track.ts`); no BI/dashboards/reporting.
- **Integration complexity:** High (separate JVM service; AGPL boundary; embedding requires care).
- **Commercial use cases:** Customer-facing analytics dashboards, usage reporting, internal BI.
- **Recommended disposition:** External provider (Metabase Cloud) or isolated service. Do not embed AGPL code directly into Weaver. Given existing Inngest/cron infrastructure, an external BI provider is lower complexity.

### 6. changedetection.io — web change monitoring
- **Repo:** https://github.com/dgtlmoon/changedetection.io @ `2c15b77c…`
- **License:** Verify on integration (not confirmed from public read).
- **API/embedding:** Web UI + API; monitoring/notifications.
- **Multi-tenant:** Limited (single-instance self-hosted model).
- **Deployment deps:** Python, Docker.
- **Security/maintenance:** Active; public change log.
- **Resource requirements:** Low–moderate.
- **Estimated operating cost:** Low.
- **Data portability:** High.
- **Weaver overlap:** Partial — Weaver has browser/crawl capability via vendored anycrawl + Apify provider.
- **Integration complexity:** Low–moderate but narrow scope.
- **Commercial use cases:** Competitor/price-change monitoring, regulatory page monitoring.
- **Recommended disposition:** Reference only. Narrow scope and Weaver already has crawling; not a priority integration.

### 7. WhisperX — automatic speech recognition / forced alignment
- **Repo:** https://github.com/m-bain/whisperX @ `8d8e43bf…`
- **License:** BSD-2-Clause (permissive).
- **API/embedding:** Python library; batched inference, word-level timestamps, speaker diarization, VAD; faster-whisper backend.
- **Multi-tenant:** Not native; isolation at integration boundary.
- **Deployment deps:** Python, PyTorch, faster-whisper, GPU (<8GB for large-v2), optional numba.
- **Security/maintenance:** Active (26k stars, 44 releases); academic origin (Oxford).
- **Resource requirements:** Moderate–high (GPU recommended; CPU slow).
- **Estimated operating cost:** Moderate (GPU instance if real-time/batch at scale).
- **Data portability:** High (local processing; transcript output).
- **Weaver overlap:** Partial — Weaver has media generation but no ASR/transcription.
- **Integration complexity:** Moderate (Python service; permissive license).
- **Commercial use cases:** Meeting/call transcription, audio-to-text for proposal intake, voice agent support.
- **Recommended disposition:** Reference only. Permissive and capable, but ASR is not in the Phase E document lifecycle; defer unless voice intake is required.

### 8. Postiz — social media scheduling
- **Repo:** https://github.com/gitroomhq/postiz-app @ `ed3eeb6d…`
- **License:** AGPL-3.0 (strong copyleft).
- **API/embedding:** Public API, webhooks, NodeJS SDK, n8n/Make.com integrations, MCP + CLI agents.
- **Multi-tenant:** Yes (team members, workspaces).
- **Deployment deps:** Next.js, NestJS, Prisma/Postgres, Redis, Temporal, Resend; Docker; pnpm monorepo.
- **Security/maintenance:** Active (44k stars); no scraping of social platforms; official OAuth flows.
- **Resource requirements:** Moderate (Node + Postgres + Redis + Temporal).
- **Estimated operating cost:** Low–moderate (self-hosted; you pay provider API costs and social app approvals).
- **Data portability:** High (self-hosted; own developer apps per platform).
- **Weaver overlap:** Partial — Weaver has social connectors (Slack/GitHub/Bluesky/Trello) but no scheduling/publishing.
- **Integration complexity:** High (new stack: NestJS/Temporal/Redis; AGPL boundary).
- **Commercial use cases:** Social campaign scheduling, cross-posting, AI-assisted content planning.
- **Recommended disposition:** Isolated service. AGPL containment required; Weaver's existing connectors cover inbound social, Postiz covers outbound scheduling — different layers, keep separate.

### 9. Browser Use — browser automation for AI agents
- **Repo:** https://github.com/browser-use/browser-use @ `68dd14f0…`
- **License:** MIT (permissive).
- **API/embedding:** Python library, CLI, MCP server, raw CDP + persistent REPL agent; hosted cloud API available.
- **Multi-tenant:** Not native (library model); isolation at integration boundary.
- **Deployment deps:** Python (uv), Chromium, Docker available; cloud option.
- **Security/maintenance:** Active (84k stars); stealth/CAPTCHA handling; public benchmarks.
- **Resource requirements:** Moderate (browser per agent; memory scales with concurrent agents).
- **Estimated operating cost:** Low (self-hosted) or $0.02/browser-hour (cloud).
- **Data portability:** High (local execution).
- **Weaver overlap:** Partial — Weaver vendored anycrawl + Apify provider for browser/crawl; Browser Use is more modern/agent-focused.
- **Integration complexity:** Moderate (MIT license eases embedding; Python service).
- **Commercial use cases:** Web research automation, form filling, competitor monitoring, agentic web tasks.
- **Recommended disposition:** Isolated service. Strong candidate to upgrade/replace vendored anycrawl if browser execution becomes a priority; MIT license is embedding-friendly.

### 10. Pipecat — real-time voice/multimodal agents
- **Repo:** https://github.com/pipecat-ai/pipecat @ `a5dc0dd4…`
- **License:** BSD-2-Clause (permissive).
- **API/embedding:** Python framework, pipeline processors, transports (WebSocket/WebRTC/SIP/PSTN), client SDKs (JS/React/Swift/Kotlin/C++), Pipecat Cloud option.
- **Multi-tenant:** Not native; isolation at integration boundary.
- **Deployment deps:** Python, uv; any STT/LLM/TTS providers; Docker optional.
- **Security/maintenance:** Maintained by Daily; active (16k stars); enterprise tier available.
- **Resource requirements:** Moderate (provider costs dominate; real-time audio).
- **Estimated operating cost:** Variable (STT/LLM/TTS per-minute provider costs).
- **Data portability:** High.
- **Weaver overlap:** Partial — Weaver has media/audio generation but no real-time voice agent framework.
- **Integration complexity:** Moderate (permissive license; new real-time audio stack).
- **Commercial use cases:** Voice intake, phone support agents, conversational interfaces.
- **Recommended disposition:** Reference only. Voice is outside the Phase E document lifecycle; defer.

### 11. Formbricks — surveys / experience management
- **Repo:** https://github.com/formbricks/formbricks @ `3006cd00…`
- **License:** AGPLv3 (strong copyleft).
- **API/embedding:** In-app/website/link/email surveys, integrations (Slack/Notion/Zapier/n8n), no-code editor.
- **Multi-tenant:** Yes (organizations, members).
- **Deployment deps:** TypeScript, Next.js, React, Prisma/Postgres, Auth.js, Docker.
- **Security/maintenance:** Active (13k stars); privacy-first positioning.
- **Resource requirements:** Moderate.
- **Estimated operating cost:** Low–moderate (self-hosted).
- **Data portability:** High (self-hosted).
- **Weaver overlap:** Absent — no survey/experience-management capability.
- **Integration complexity:** Moderate–high (AGPL boundary; new domain).
- **Commercial use cases:** Customer feedback, product experience measurement.
- **Recommended disposition:** Reference only. Not in the Phase E scope; AGPL containment adds cost for limited near-term value.

### 12. ComfyUI — node-based media generation
- **Repo:** https://github.com/Comfy-Org/ComfyUI @ `3345662d…`
- **License:** GPLv3 (strong copyleft).
- **API/embedding:** API endpoints, App Mode, custom nodes, MCP/CLI; image/video/audio/3D generation.
- **Multi-tenant:** Not native; isolation at boundary.
- **Deployment deps:** Python, PyTorch, GPU (4GB+ VRAM), Windows/Linux/macOS, Docker optional.
- **Security/maintenance:** Very active (152k stars); large custom-node ecosystem.
- **Resource requirements:** High (GPU required for practical use).
- **Estimated operating cost:** High (GPU instances).
- **Data portability:** High (workflows as JSON; models portable).
- **Weaver overlap:** Partial — Weaver already has production media generation via Replicate (image/music/video).
- **Integration complexity:** High (GPLv3 + GPU infra; duplicates existing media capability).
- **Commercial use cases:** Custom media workflows, local AI generation.
- **Recommended disposition:** Reference only. GPLv3 is the most restrictive license in the set, and Weaver already covers media generation via external provider (Replicate). Lowest priority.

## Cross-cutting findings

**License risk (critical):** Documenso, DocuSeal, Metabase, Postiz, Formbricks are AGPL-3.0/v3; ComfyUI is GPLv3. Integrating AGPL/GPL code directly into a commercial product risks copyleft obligation (network-source disclosure). Mitigation: run these as isolated services accessed via API, never link/vendor into Weaver core. Legal review required before any adoption.

**Copyleft-free candidates:** Docling (Apache-2.0), Presenton (Apache-2.0), WhisperX (BSD-2-Clause), Browser Use (MIT), Pipecat (BSD-2-Clause). These are the only ones safe to consider for closer Weaver integration, and only Browser Use overlaps an existing Weaver capability (browser execution).

**Duplication check:** Weaver already covers document ingestion (production-qualified), knowledge retrieval/memory (production-qualified), social connectors (production-qualified), workflow scheduling (production-qualified), media generation (production-qualified via Replicate), and billing/entitlement (production-qualified). No candidate duplicates an existing production capability except Docling/Presenton (overlap partial) and Browser Use (overlap partial with vendored anycrawl).

**Gaps confirmed:** Electronic signatures (absent) and general document generation (partial) are the two genuine gaps. Of the 12 candidates, only Documenso/DocuSeal (e-signature) and Presenton (presentations) address them. Presenton (Apache-2.0) is the cleanest integration; Documenso/DocuSeal (AGPL) require isolated service + legal review.

**Recommended Phase B outcome:** Pursue Documenso or DocuSeal as isolated services for e-signature (the Phase E signing step), and Presenton as an isolated service for presentation generation. All other candidates: reference only or deferred. Do not adopt any dependency into production without separate authorization.
