# AUTH-R2 — Count evidence integrity

A database transport failure, normalized HEAD 404/204, or missing exact count is not evidence of zero records. Gate count-dependent decisions on a successful SELECT status (200/206), no SDK error, and a nonnegative safe integer count.

This slice hardens three identified consumers:
- Bluesky posting/like/reply budgets: deny if any required count is unavailable.
- Slack indexer: refuse to proceed when the rate-limit count is unavailable.
- Acquisition ingestion: throw before reconciliation can accept an unqualified count as zero.

Verified zero remains a legitimate result. This is not a concurrency/atomic reservation repair; existing race windows and action-log persistence behavior require separate review. Further audit: metrics, truth-score refresh (readability is not refresh success), diagnostic scripts and VDI verification, plus remaining HEAD consumers. No runtime activation, database migration or credential changes. Fresh CI and independent review required.
