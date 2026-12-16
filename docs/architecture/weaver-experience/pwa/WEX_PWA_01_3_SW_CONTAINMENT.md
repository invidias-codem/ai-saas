# WEX-PWA-01.3 — service worker containment

Parent candidate: a4bc8a6e0291d4e8dd1cbf75d7b6237701da4f50
Baseline: 046ac98808ca2da96d80129f04e9e9b94cea25f0

## Scope and disposition

P0-03 regression containment only. Restore the exact baseline memory worker and both registration callers, and remove the WEX-only registration helper. No new worker scope, precaching, offline replay or origin cache deletion is authorized. This avoids shipping the newly introduced unrestricted CacheStorage deletion and misleading script-keyed registration cache. It does not qualify the legacy worker architecture.

The existing telemetry worker is unchanged. A regression test executes both worker activation handlers in a simulated VM and asserts that neither enumerates nor deletes origin caches. Browser lifecycle and device acceptance are not claimed.

## Remaining legacy risks (open, not accepted)

- Both baseline worker registration callers request scope /; different scripts at one scope replace one another. A single owner or isolated scopes with a reviewed migration are required before claiming coexistence.
- The legacy memory worker queues protected POSTs without binding queued records to an authenticated principal, and treats non-success HTTP responses as retryable. Its clear-before-send behavior and failed-event indexing/array insertion are not durable replay.
- The proposed CLEAR_MEMORY_QUEUE message did not provide a proven account-switch or in-flight replay barrier. Reverting it restores baseline behavior, not cross-account safety.
- Do not ship or claim qualified offline memory replay or general offline cold-start discovery on the basis of this containment. Dedicated migration/queue disposition and browser tests remain required. Do not delete stored user events automatically.
- No shell assets are precached. Existing online behavior is preserved; offline discovery remains unverified.

## Acceptance

The new origin-wide cache deletion regression is removed at source. P0-03 overall remains OPEN pending legacy scope and queue qualification. Existing S5/S6 acceptance is not established; see updated matrix. CI and new regression tests require execution on the new candidate.

No changes to authentication, billing, production, neural training, workspace authority, or existing service worker data have been made by this source change.
