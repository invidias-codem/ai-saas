# LOCI-01 scheduling register

Cron declarations checked against 8627200f on December 29, 2026. Operational observations below are from December 24. Proposed owners are functional areas. The schedule column records UTC expressions from vercel.json. A dash means no schedule in that file. Every row requires cron authorization. Prefer the configured bearer secret. Discover and learn also accept the Bluesky post secret. No external invocation or budget is implied. The Vercel production deployment metadata matched main. A 24-hour log query exceeded retention and the available 50-minute grouped production sample returned no cron paths. The last successful run and external scheduler ownership for **every** row remain unverified.

| Path under /api/cron | Method | UTC | Proposed owner and purpose | Replay and cost gate |
|---|---|---|---|---|
| archive-sweep | GET | — | Documents · queue old content | Compare state and edit time. Verify queue receipt, worker storage and content integrity before activation. |
| blog-weekly | GET | — | Publishing · blog | Monday scheduling was retired in #653. Require a period key and publishing authority before replay. Provider cost. |
| bluesky-discover | GET | — | Social · discovery hold | Keep paused. No unsolicited interactions. |
| bluesky-engage | GET | — | Social · engagement hold | Keep paused. No unsolicited interactions. |
| bluesky-feed-poll | GET | 0 12 * * * | Social · feed | Verify cursors and rate limits. No engagement grant. |
| bluesky-learn | GET | — | Social · learning | Verify consent, source identity and cost before running. |
| bluesky-post | GET POST | — | Social · distribution | Verify opt-in, content approval and deduplication. No automatic posts. |
| daily-digest | GET | — | Notifications · digest | Require recipient opt-in and per-day delivery receipt. |
| error-resolution | GET | — | Operations · errors | Verify issue ownership, existing action and retry budget. |
| jepa-training-queue | GET | 0 0 * * * | Research · populate queue | Check divergence IDs. No optimizer or training authorization. |
| profile-builder | GET POST | — | Personalization · profiles | Check consent and source version before compute. |
| refinery | POST | — | Research · job processing | Require lease, approval and budget. Do not use a GET scheduler. |
| refresh-truth-scores | GET | — | Memory · scores | Validate source version and trust rules before updates. |
| slack-indexer | GET POST | 0 0 * * * | Search · indexing | Verify tenant, cursor, deduplication and embedding budget. |
| tool-registry-sync | GET | — | Tools · registry | Verify versioned writes and existing tool grants. |
| vectorization-drain | POST | — | Memory · embeddings | Check retry keys, model, dimensions and budget. Do not use a GET scheduler. |

## Archival recovery

Keep ingress disabled until worker and storage qualification. A missing publish receipt can follow actual delivery. Stop further claims on that sweep and inspect the outstanding COMPRESSING record against the queue delivery history and existing storage object. Verify the current document revision, a readable archive round trip and the database commit before accepting completion. Do not clear raw content, retry a provider operation or reset an ambiguous claim based on age alone. Require an approved recovery transaction for confirmed missed delivery. The existing commit function has no revision fence. Gate rollout on a worker-side compare-and-set and a crash recovery test.

For each external scheduler, record the owner, method, deployment revision, secret reference name, observed UTC time, authenticated result and durable application receipt. Check for overlap before proposing any change. Do not paste secrets or user payloads.
