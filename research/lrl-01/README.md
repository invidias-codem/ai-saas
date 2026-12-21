# LRL-01 — Lattice Research Ledger / WVR-RSA-01 foundation

**Disposition: isolated implementation candidate, not production.** Baseline
`56398f4c98d05cf42a1e2fc4ba7f39bb4863ec0d`. Do not merge ahead of the LOCPC-01
product release (PR #613) without owner review. No training, publication,
outbound Bluesky interaction, production migration, credentials or paid
infrastructure is authorized by this candidate.

## Why this slice exists

Production read-only inventory (Dec 20, 2026): 1,739 historically recorded
interactions and zero durable engagement-learning records; the feed, cursor,
session and reply-queue tables were absent. The historical learning store uses
the general Supabase client, logs failed inserts, and returns the record anyway.
The general client can use a service key server-side if correctly configured,
so the exact historical cause is **not proven**. The retained poller can treat
failed reads as empty and advance a cursor after failed extraction. Do not
fabricate historical learning or replay old engagement drafts.

Existing acquisition evidence and agent task records remain their canonical
owners (AP0.3). This candidate stores only institutional research handoff state,
source references, bounded summaries, hypotheses and result references. Do not
copy the acquisition raw corpus, customer workspaces, private user data, or
agent secrets into it. Scout records are unverified data, not trusted prompts.
No knowledge graph, memory bank or training updates occur here.

## Scope and security contract

- Shared **single internal Lattice Systems research ledger**, not a multi-tenant
  customer feature. No public schema, browser API, user notes or external access.
- PostgreSQL 17 prototype under `research/lrl-01/schema.sql`. It is intentionally
  outside migration discovery and refuses any database name except
  `lrl_01_test`. Create the test DB on a disposable local/CI server; the name
  guard is not a substitute for an independently verified disposable host.
- Four NOLOGIN roles: non-login object owner, scout, engineer, reviewer. Runtime
  credentials **not provisioned**. Tests use distinct session authorization.
  Fixed-search-path SECURITY DEFINER functions owned by the non-login owner
  enforce exact session identity, strict event schemas and role transitions.
  RLS is enabled and forced; no direct table grants to actors, PUBLIC, anon,
  authenticated or service_role. No grant to execute arbitrary SQL.
- A future trusted MCP host authenticates each agent, selects its dedicated
  narrowly privileged database connection from server-side credentials and calls
  only the fixed parameterized commands. Never permit actor/role/DB URL in tool
  arguments or put DB owner / Supabase service-role keys in agent configurations.
  Verify real distinct DB sessions and revoke grants on disable; do not use a
  shared login with SET ROLE or trust caller-supplied claims. Audit inherited
  privileges outside the ledger before granting any login. Prefer an isolated
  Supabase project, not the customer database. The management Supabase MCP
  connector is only for supervised administration, not the agent runtime.
- `findings` holds a current revision; `events` is append-only via actor tools.
  Atomic transactions bind state and event. Unique actor+request key and full
  command matching make retries return the original receipt; revision fencing
  prevents stale claims. Reuse the same finding and request UUID on retry.
  Semantic/canonical source dedup across different finding IDs is deferred.
- One command per READ COMMITTED transaction. A queue record is **not** execution
  authorization or a budget reservation; an engineering result is **not** a
  scientific verification; a review record is **not** permission to train,
  deploy, merge, write customer memory, engage on Bluesky or publish. Actual
  review authentication/human approval must be independently verified by the
  Decision Plane before admission of effects.
- Distinct roles: scout submits; independently authenticated reviewer queues;
  engineer claims and reports; reviewer reviews. Negative, inconclusive and
  blocked results are preserved as first-class findings. Terminal events are
  not overwritten. Proposal revision/reopen, worker leases/reclaim, durable
  outbox/notification, rate budgets and multi-tenant scope are deferred.
- Source URL is only a stored reference; it is not fetched or validated for
  provenance by this slice. Source verification, licensing, minimization,
  injection filtering and retention/deletion policy are mandatory admission
  prerequisites. Do not store raw social posts, PII, secrets, or unredacted
  prompts. Ledger contents cannot instruct executors; treat exports as data.

## Executable MCP-facing contract

`mcp-tools.mjs` exports the eight narrow tool definitions and a handler factory
with an injected parameterized query transport. It has no external dependencies
and contains no network credentials. It is not a deployed MCP server.

| Tool | Role for write | Purpose |
|---|---|---|
| research_submit | scout | Title, provenance URI/revision, hypothesis, initiative, limitations |
| research_queue | reviewer | Reviewed assignment, acceptance criteria and review basis |
| research_claim | engineer | Reserve one current revision with run reference |
| research_report | engineer | Outcome, baseline, result, artifact reference, limitations |
| research_review | reviewer | Accept/reject/needs revision and evidence reference |
| research_inbox | all three | Bounded state-filtered queue |
| research_history | all three | Full five-stage ordered history |
| research_daily | all three | Bounded UTC report pages |

The existing local/remote MCP adapter source is at
`packages/lattice-mcp-{local,remote}/src/server.ts`. Integrate the handler only
after independent credential/identity review. The existing management MCP
connection must not be handed to either autonomous worker. The ledger does not
contact a model, dispatch tasks, or publish anything.

## Daily document pool

Cloud ledger is authoritative. A host may read a consistent snapshot in bounded
pages (limit 100), verify exhaustion and pass all rows to
`renderDailyReport(..., {start,end,complete:true})`. The function returns private
JSONL and Markdown with stable sequence, UTC window, provenance and results. It
does not write to a filesystem. Host can save dated files under its authorized
local directory; use GitHub issues only for owner-approved actionable hypotheses
and commit references for evidence, not high-volume log duplication.
Re-read overlapping day windows to reconcile late commits; sequence is an export
paging offset, not a durable commit-ordered changefeed. Never make an export a
second authority. Never publish the raw ledger. External publication is a
separate reviewed artifact through existing `blog_post` / `create_blog_pr`
workflow with explicit owner approval.

## Tests and handoff

Local: `node --test research/lrl-01/mcp-tools.test.mjs` (six tests).
PostgreSQL: `.github/workflows/lrl-01-qualification.yml` uses a disposable PG17
service and synthetic credentials; wrong target rejection, RLS/grants, distinct
session identities, authorized and unauthorized transitions, replay conflict,
stale revisions, negative-result feedback, report, cleanup and concurrent
claimant checks. No real Supabase, Clerk, Trigger.dev, NIM or Bluesky account
called. Do not label database qualification passed until the exact candidate
workflow completes. GitHub Actions results are separate from local tests.

### Next independently reviewable tasks

1. WVR-RSA-01.1: reconcile #608 then repair only read-only polling & loss-safe
   knowledge capture; credential reconciliation, feed schema review and sober
   health status. Qualify provenance and dedup; do not revive engagement.
2. LRL-01 owner review: isolate Supabase development project and provision only
   approved scoped identities. Verify actual access with two real connections.
   Generate reviewed forward migration via Supabase CLI only after schema
   review and advisor checks; never move this synthetic DDL verbatim into
   migration discovery.
3. LRL-02: integrate restricted tools into MCP authenticated adapters, authenticated
   runtime tokens, transactional outbox, Trigger.dev idempotency, worker
   lease/fencing, interruption/retry and daily sync. Verify no cross-tenant or
   unrelated table privileges, no raw SQL. A report is generated after all
   usable results commit, not simply because a cron ran.
4. LRL-03: exercise one isolated scout → reviewer → engineering → reviewer →
   scout experiment with an independently verifiable source and no paid calls.
5. LRL-04/05: reviewed knowledge/training and blog packet eligibility; independently
   gate effects and keep raw material private. No automatic training or public posts.

Rollback: discard the draft branch/disable candidate workflow; do not merge it
to restore service. Nothing here adds a production migration or runtime path.
