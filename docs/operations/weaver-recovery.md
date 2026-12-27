# Weaver conversation recovery

This change requires both a web release and a matching Trigger.dev worker release. Keep the production media flag unchanged until staging passes. A working catalog lookup does not prove that an account can generate.

## Automatic model selection

Weaver makes a local UCOL decision before calculating the cost of a chat turn. Everyday text uses Lightning with internal reasoning disabled. The same standard text tariff applies when complexity calls for Ultra. The user does not choose a GPU or reprice a retry. The existing plan, tool authorization and confirmed media quote still apply.

The first release uses the existing World Model complexity score together with signals such as multi-step analysis, comparison constraints, debugging, large inputs and multiple images. Explicit full research reports and longer multi-step text jobs use the tool-free `weaver-analysis` task. Only a matching tool request in a permitted profile can start an agent loop. The worker rechecks owner, access, profile and memory scope. Attachments stay on the authorized analysis path. Persona minimums and visual input requirements can override the ordinary text model.

The client estimates complexity for an immediate progress notice. It displays a delay notice after seven seconds on other slow turns. A queue acknowledgment switches to background status. Progress text stays out of the transcript. A 429 on a conversation model sets a cooldown for that model using Retry-After, bounded at five minutes with a ten-second default. Provider-wide quotas still apply.

For staging, compare time to first visible text and total duration for greetings, constraint-heavy comparisons, research reports and visual questions. Track p50 and p95 separately by actual provider, plus 429s, fallbacks, incomplete streams and credit receipts. Do not collect the prompts for this measurement.

## Request paths

| User action | Execution | What counts as success |
| --- | --- | --- |
| Fast conversation | Nemotron 3.5 Lightning, then 3 Ultra | Visible content and a terminal stream marker without a truncation or error |
| Quality and reasoning | Nemotron 3 Ultra, then 3.5 Lightning | Same stream check |
| JPEG, PNG or WebP | Nemotron 3.5 Super VL, then 3 Nano Omni | Same ordered images delivered to a visual model |
| Gemini fallback | Gemini 3.8 Flash after a metadata access check with the selected key | Nonempty visible text with STOP. No failover after visible output |
| Text documents, Office, text PDFs | Extract bounded text before ordinary inference | Reject empty, oversized or unreadable files |
| Scanned PDF, native HEIC/HEIF and supported audio or video | Checked Gemini path | No silent conversion to a text-only request |
| Extended analysis | Trigger task `weaver-analysis` with Ultra and ordinary conversation fallback | Verified text persisted once, without agent tools |
| Agent work | Trigger task `agent-loop` with the authorized tool registry and Ultra | Persisted final answer. A proposal awaiting approval is not a completion |
| Code | Fast stays interactive. Full uses `code-builder-orchestrator` | Owned build, terminal success and valid archive files |
| Adaptive images | Trigger task `weaver-image` using FLUX Schnell or Ideogram v3 Turbo | Reviewed price rechecked on the worker and valid delivery URLs |
| Adaptive GIFs, memes and video | Wan 2.2 5B Fast or Veo 3.1 Fast with `video-completion` and `video-completion-recovery` | Private MP4 artifact. Use the existing GIF export for a GIF |
| Adaptive music | Lyria 2 via an asynchronous Replicate prediction and owner-scoped polling | Playable result before the temporary link expires |

See [adaptive media routing](weaver-adaptive-generation.md) for the agreed model IDs, estimates and refund reconciliation. Media requests wait for confirmation. Never silently switch a paid model. Gemini is a conversation fallback, with no automatic replay of external actions or tool execution.

## Configuration checklist

Use the provider dashboards for secrets. Keep environments separate. Match Vercel preview with a test worker and staging data. Keep production credentials out of preview.

| Setting | Vercel | Trigger.dev |
| --- | --- | --- |
| `NVIDIA_API_KEY` | Chat and vision | Agents and full builds |
| `GOOGLE_API_KEY` | Gemini fallback. Also required by the existing Mode A bootstrap | Optional fallback for background analysis |
| `REPLICATE_API_TOKEN` | Base credential | Images and default video account |
| `REPLICATE_API_TOKEN_VIDEO` | Optional video override | Match the submitting video account |
| `REPLICATE_API_TOKEN_MUSIC` | Optional music override | Unused by these workers |
| `TRIGGER_SECRET_KEY` | Target the correct Trigger environment | Confirm SDK access for recovery dispatch |
| `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` | Same environment as worker | Same Redis database as web |
| `WEAVER_ADAPTIVE_GENERATION` and `WEAVER_GENERATION_CREDITS_PER_USD` | Enable in staging with an approved whole-number rate | Match both settings or image jobs fail closed |
| `NEXT_PUBLIC_SUPABASE_URL` plus `SUPABASE_SECRET_KEY` or legacy `SUPABASE_SERVICE_ROLE_KEY` | Same project as worker | Required for scope checks and persistence |

Verify the same entitlement sources in both runtimes. For Stripe subscriptions, check `STRIPE_SECRET_KEY` and `STRIPE_EXPERT_PRICE_ID` and use the correct live or test account. Check Clerk and server-only operator allowlists where applicable. The deployment extension only syncs a subset. Verify runtime settings after each release. Do not copy the entire web environment to a worker.

For signed uploads, configure the GCS signer and reader on the web server, for example through `GCP_SERVICE_ACCOUNT_KEY_JSON` with a project ID. Verify bucket CORS for the actual origin and signed PUT requests. Verify the private Supabase `video-artifacts` bucket separately.

## Verification and release

1. Run `node --import tsx scripts/verify-weaver-providers.ts --catalog-only` for public NVIDIA model discovery. Omit the flag in a provisioned web environment, or use `--worker` in the worker environment. The checks use metadata only. NVIDIA, Trigger and Redis credentials are checked for presence only. No provider calls are made with user prompts.
2. Confirm the schema and permissions for messages, workspaces, conversations, workspace documents, credit RPCs, `code_builder_builds` with checkpoint columns, and `video_generation_jobs`. Check the actual worker version and deployment logs. Drain queued old agent payloads before switching to the strict schema.
3. Use a test account with Premium access to send two synthetic turns, force a primary failure in a test double and verify one fallback. A revoked Gemini key must never receive a prompt. Disconnect mid-answer and verify that an incomplete stream does not debit.
4. Test small text with an unfamiliar suffix, extensionless UTF-8, Office text, normal and scanned PDFs, multiple photos, a signed upload, a foreign object, a malformed archive and unsupported binary data. The picker accepts arbitrary extensions. One document up to 12 MiB or up to ten prepared images at 10 MiB each and 40 MiB combined are supported. The document text limit is 120,000 characters. Office XML is bounded to 4 MiB. The extractor reads text and cached values only. Encrypted archives, arbitrary binaries, macros, layouts and formula evaluation are outside its capabilities.
5. With an approved staging budget, test one confirmed example per media route, an interrupted job, a repeat with the same request ID, a full build and an approval pause. Verify the output, owner isolation, persisted conversation, billing and refunds. A 202 response only confirms submission. A worker start, delivered answer and successful settlement are separate checks.
6. Release only after review and live validation. Roll back both runtimes together, preserving the Redis bindings and worker version needed by active jobs. Review orphaned runs before resubmitting. A Redis claim lasts 24 hours and prevents duplicate entry during that window. It cannot atomically commit a provider call, database write and debit. Review `WEAVER_AGENT_SETTLEMENT_PENDING` and `WEAVER_REFUND_PENDING` against the ledger. The separate execution-kernel migrations are not a prerequisite for these routes.

## Offline and Charm boundaries

An already open, authenticated thread can use a device runtime registered through `registerOfflineWeaver`. The app bundle must verify the Weaver checkpoint and supply an in-process, network-disabled text generator with a revision, completion state and cancellation support. No checkpoint or replacement model ships here. No cold offline launch is claimed. The browser offline signal is a hint. An online request that fails ambiguously must not be resubmitted automatically.

Local turns stay in a separate in-memory transcript. They do not enter cloud history, memory, tool execution, billing or the next online prompt. Clear them explicitly or leave the thread. Keep the draft if the model is missing. Test airplane mode on an actual device with the trained artifact, then reconnect and inspect network traffic before claiming offline readiness.

For a future Charm integration, bind the paired device to the same account, workspace and conversation. A voice request may start research. External actions require a separate review on the paired phone, with an action-specific, expiring approval and a receipt. These are product requirements for future connectors.

| Intent | Research or read access | Separate approval |
| --- | --- | --- |
| Shopping | Compare options and total costs | Exact cart, merchant, delivery and payment |
| Travel | Draft an itinerary | Booking with dates, total price and cancellation terms |
| Account organization | Categorize transactions from an authorized read-only connection | Any money movement needs a separate supported flow |
| Insurance | Compare equivalent quotes and flag missing terms | Authorize contact and data sharing first. Review the final offer separately before any policy change |
| School | Explain a lesson or draft notes | Share with a named destination only after review |

A changed price, recipient or scope invalidates approval. A lost connection leaves actions pending. Never infer permission from a style choice, suggested format, past approval or the act of reconnecting.
