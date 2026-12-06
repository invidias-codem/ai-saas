# MUSE_DEVICE_PROTOCOL.md — Muse Tabletop Device & Sensory-Event Protocol (Lattice OS)

**Work package:** B5 — WVR-PAR-01.2 Track B correction (WEX-R05: persistent Weaver identity vs session/device credentials; WEX-R02: server-authoritative expression state, device side)
**Status:** PROPOSED design only. Not implemented. No firmware, no hardware, no source writes, no live sensor collection, no production changes. Docs-only edit.
**Repository:** /Users/jjem/Projects/ai-saas
**Branch inspected:** documentation/wvr-par-01-reconciliation (checkout HEAD 7936f7e410c05d408e6428876e5068fd6ef79729 (parent commit); PR #582 head advances with this revision)
**Baseline (origin/main):** dcbf122f18292775c343064d1ac90d4dcee014db — remote main HEAD verified; local main 80c49ad6c6c01f6f665b839695b6f26135041a54 is an ancestor; Muse protocol re-attested against dcbf122f Relay endpoints (all six present), drift risk: none
**Consumed inputs:** BACKEND_SOURCE_INVENTORY.md (B1), AUTHORITY_MATRIX.md + THREAT_MODEL.md (B4), API_CONTRACTS.md (B3 WeaverIdentityV1)
**Relay baseline inspected (read-only):** /api/relay/exchange, observe, poll, result, intent, trigger
**Evidence artifact location:** /Users/jjem/.hermes/cache/scratch/MUSE_DEVICE_PROTOCOL.md (scratch; deliberately NOT written into /Users/jjem/Projects/ai-saas source tree)
**Submission status:** WP-IR5 (WVR-PAR-01.3) — committed 7936f7e410c05d408e6428876e5068fd6ef79729, pushed; PR #582 head 7936f7e4 (parent of this revision) — OPEN/draft, awaiting independent re-review.

---

## 1. Scope and non-goals

**In scope:** device enrollment model, unique device credentials, device-to-owner binding, workspace/location binding, credential rotation, device revocation, signed observation envelopes, replay protection, bounded offline buffering, command authorization, firmware trust model, sensor permissions, secure reconnect, sensory capability categories, observed/inferred/predicted information strata, the governed Muse→Relay→World Model→Delta Engine→Decision Plane→Engram→Weaver pipeline, location-specific isolation, persistent Weaver identity vs rotating session/device credentials (WEX-R05), server-authoritative device observation expression state (WEX-R02), and the training boundary.

**Non-goals (explicitly out of this cycle):** firmware implementation, hardware selection/purchase, live sensor data collection, source-code changes to /Users/jjem/Projects/ai-saas, database migrations, production deployment, neural training on sensory data, automatic cross-location memory fusion.

This document is a design baseline for a follow-up implementation work package. Baseline gaps it relies on (T-01/T-02/T-03/T-10) remain open findings in THREAT_MODEL.md and are design mitigations here, not fixes.

---

## 2. Authority and threat context carried forward (B4)

Lattice OS governing principle: probabilistic intelligence PROPOSES, deterministic policy GRANTS AUTHORITY, validated execution PERFORMS, evidence RECORDS. Muse observations enter as UNVERIFIED World Model content; nothing about a Muse observation grants authority by itself.

Seven gates (G1–G7) from AUTHORITY_MATRIX.md apply unchanged to every Muse code path: device qualification, hardware availability (device registered/online/not revoked; Relay session bound to user+device pair), user permissions (Clerk), workspace permissions (accepted membership), commercial entitlement, runtime availability, resource/budget limits. Any gate fails → denied, non-disclosing message, server-side audit log.

Threat register carried forward and addressed by this design:
- **T-01** Device-ID collision/hijack at exchange (`onConflict: 'device_id'` without user ownership check) → mitigation proposed: device-to-owner binding + ownership-verified exchange (§3.2, §3.6). T-01 remains OPEN in THREAT_MODEL.md; baseline exchange code unmodified by this package.
- **T-02** Observation injection at observe (no device-ownership check) → mitigation proposed: signed envelopes + ownership-verified ingestion (§6 WEX-R02, §3.6). T-02 remains OPEN in THREAT_MODEL.md; baseline observe code unmodified by this package.
- **T-03** Agent self-approval (trigger hardcodes `requires_approval: false`) → mitigation proposed: route trigger through `queueCommand` default `requires_approval: true`; T-03 remains OPEN in THREAT_MODEL.md — baseline trigger/route.ts hardcoded `requires_approval: false`, unmodified by this read-only package.
- **T-10** Automatic neural training authorization → explicit per-entity revocable consent; no sensory data to training this cycle.
- **T-11** Delta Engine mistaken for a sensory prediction engine → documented boundary: Delta Engine audits textual claims only; never gates Muse actuation.

Baseline schema gap: exchange route writes `relay_devices`, but no `relay_devices` migration exists in inspected relay migrations (20260517081022 … 20260517135236). This design adds a `muse_devices` registry table as a prerequisite.

---

## 3. Device model and enrollment

### 3.1 Unique device identity
- Every Muse device is assigned a `device_id` (UUIDv4) generated at enrollment, plus a device-scoped ed25519 key pair (device credential). The private key is generated and stored inside the device's secure element/TPM-equivalent and never exported; the public key is registered at enrollment. Design intent only — no secure-element implementation exists in this repo; a software-only fallback is out of scope for this design cycle.
- `device_id` is opaque and random; it is not derived from serial numbers, MAC addresses, or user identity, so it cannot be guessed or correlated across owners.

### 3.2 Device-to-owner binding
- Enrollment requires an authenticated Clerk session (`requireAuth`, G3). The device presents its public key and signs an enrollment challenge. The server verifies the signature, then inserts one row into `muse_devices(device_id PK, user_id FK auth.users, location_id, public_key, status, registered_at, last_seen_at, revoked_at, credential_generation)`.
- Exchange (`/api/relay/exchange`) is modified so the `device_id` upsert rejects any conflict where the existing row's `user_id != authenticated user_id` — binding a session to the `(user_id, device_id)` pair (proposed mitigation for T-01; T-01 remains OPEN). A device can be bound to exactly one owner; re-enrollment under another owner requires explicit revocation + re-enrollment by that owner.

### 3.3 Workspace / location binding
- Each Muse device is bound to exactly one `location_id` (user-defined location context, e.g. "home", "org-acme") at enrollment. `location_id` is stored on the device row and stamped on every observation envelope. Locations are isolation domains: observations from location A are never merged into location B's World Model projection by the protocol.
- A user may own multiple Muse devices across multiple locations (home Muse, office Muse). The protocol treats each `(user_id, location_id, device_id)` tuple as a separate observation stream. Correlation between locations requires an explicit user-initiated action (never automatic).

### 3.4 Enrollment flow
1. Device generates key pair, displays enrollment code; user authenticates via Clerk in the Lattice companion app and approves binding.
2. Companion app calls `/api/relay/exchange` with Clerk auth code + `device_id`, `device_name`, `platform`, `location_id`, device public key, and a signature over the enrollment challenge.
3. Server verifies Clerk session, verifies device signature, checks `muse_devices` ownership on conflict, inserts/updates the device row bound to `(user_id, location_id)`, issues a short-lived device session token + refresh token (user-scoped only; never service-role credentials — T-05 preserved).
4. Device stores tokens in secure storage; all subsequent Relay calls present the device session token.

### 3.5 Persistent Weaver identity vs rotating session/device credentials (WEX-R05)

**Persistent Weaver identity** — `weaver:{clerk_user_id}` agent principal (B3 WeaverIdentityV1, API_CONTRACTS.md §1). Bound to the authenticated Clerk session; stable per user; namespaced per user (`'weaver'` per Clerk userId) so agent actions are attributable independent of any single HTTP session or device. The Weaver identity is a logical agent principal, not a device credential: it does not sign observation envelopes, is not derived from `device_id`, and does not rotate with device credentials.

**Physical Muse hardware identity** — `device_id` (UUIDv4, random, generated at enrollment; not derived from serial number, MAC address, or user identity) plus a device-scoped ed25519 key pair. The public key is registered at enrollment into `muse_devices.public_key`; the private key lives in the device secure element/TPM-equivalent (design intent — no secure-element implementation exists in this repo; a software-only fallback is out of scope for this design cycle). The pair (`device_id`, registered public key) is the physical hardware identity and signs observation envelopes (§6).

**Rotating session/device credentials** — short-lived device session token + refresh token issued at enrollment/re-enrollment (§3.4). Refresh tokens are single-use with reuse detection; rotation increments `muse_devices.credential_generation`, invalidates all tokens issued under the previous generation, and requires the device to re-sign the next observation envelope with the new key (§4). Credentials are user-scoped only; never service-role credentials (T-05 preserved).

**Namespace separation rule** — the persistent Weaver identity (`weaver:{clerk_user_id}`), the physical device identity (`device_id` + ed25519 key pair), and the rotating credentials (session token / refresh token / `credential_generation`) are three distinct namespaces. Device-credential compromise or rotation never re-roots the Weaver identity; Clerk session rotation never re-keys the device. The binding between them is administrative: enrollment binds `device_id` to `clerk_user_id` via `muse_devices.user_id` under an authenticated Clerk session (§3.2).

**Contract field reconciliation (muse_devices)** — `device_id` PK; `user_id` FK (`auth.users` / clerk_user_id); `location_id` (isolation domain — every observation carries `location_id` and World Model writes are location-scoped, §3.3/§14); `public_key` (registered at enrollment, valid only at the current `credential_generation`); `status` (`'active' | 'revoked' | 'quarantined'`); `registered_at`; `last_seen_at`; `revoked_at` (set only on revocation; row is never deleted so the revocation event is audit-preserved); `credential_generation` (increments on rotation, revocation, or re-enrollment; stale-generation signatures/tokens rejected with non-disclosing 401-equivalent). Revocation marks `status = 'revoked'` + `revoked_at`; the revocation check is uncached and evaluated on every Relay request (G2) — no cached revocation state.

### 3.6 Existing Relay baseline vs proposed authority enforcement (WEX-R02/R05 scope boundary)

**Existing functionality (baseline, unmodified by this package):** Relay exchange/observe/poll/result/intent/trigger endpoints as inspected at dcbf122f (§1). Exchange writes device rows; observe ingests observations; poll returns command queues scoped to `(user_id, device_id)`; result records idempotent command results. Baseline behavior carries the T-01/T-02/T-03/T-10/T-11 gaps documented in §16.

**Proposed authority enforcement (design mitigations, not implemented):** `muse_devices` registry table (DDL absent in baseline migrations — §16 gap), ownership-verified exchange conflict resolution, signed observation envelopes with ed25519 verification against the registered public key at current `credential_generation`, replay protection (`seq`/`nonce`), uncached per-request revocation checks, `credential_generation` rotation with token invalidation, and the Weaver-identity / device-identity / credential namespace separation (§3.5). None of these are implemented; no source writes, migrations, or route changes accompany this package. T-01 and T-02 remain OPEN findings in THREAT_MODEL.md; mitigations here are design-only.

---

## 4. Credential rotation

- Device credentials rotate on: (a) user-initiated revocation/re-enrollment, (b) suspected compromise, (c) scheduled rotation interval (design parameter, e.g. 90 days).
- Rotation increments `credential_generation` on `muse_devices`, issues a new device public key registration, invalidates all tokens issued under the previous generation, and requires the device to re-sign the next observation envelope with the new key. Relay rejects envelopes signed with a key whose `credential_generation` is stale (rejects with non-disclosing 401-equivalent).
- Refresh tokens are single-use with reuse detection; refresh-token family tree reset on rotation (consistent with T-05 mitigation: short-lived tokens, rotation, reuse detection).

---

## 5. Device revocation

- Revocation is per-device: owner (or workspace admin for org-located devices) marks `muse_devices.status = 'revoked'` + `revoked_at`; row deletion is not used so the revocation event is audit-preserved (consistent with G4 revocation semantics).
- G2 hardware-availability check: Relay exchange/poll/observe reject any request from a revoked device; the revocation check is uncached and evaluated on every request (no cached revocation state).
- Revoked device's observation stream stops immediately; pending commands for the device are marked `cancelled`; the device cannot re-enroll until re-bound by an authorized owner.
- Revocation events are emitted to the Decision Event stream (audit-logged; Business tier org audit log).

---

## 6. Signed observation envelopes

Every Muse observation is transmitted as a signed envelope:

```
{
  envelope_version: 1,
  device_id, location_id, user_id,
  capability: "touch"|"gesture"|...|"speech_output",
  observed_at: ISO-8601 UTC,
  seq: <monotonic per-device uint64>,
  nonce: <random 128-bit>,
  payload_hash: sha256(canonical payload),
  payload: { ... capability-specific observation ... },
  sig: ed25519(device_private_key, canonical(envelope minus sig))
}
```

- Relay ingestion verifies: device session valid, device not revoked, device bound to the authenticated user, `location_id` matches the device's registered location, signature verifies against the registered public key at the current `credential_generation`. Unsigned or invalid signatures are rejected before any observation is written (proposed mitigation for T-02; T-02 remains OPEN).
- Observation payload schema is capability-typed; arbitrary free-form sensor blobs are not accepted.
- `observed_at` is device clock time; server records `received_at` independently. Skew tolerance is a narrow window (design parameter); envelopes outside the window are rejected (replay/freshness).

- **WEX-R02 (device side, server-authoritative expression state):** device observations enter the World Model as UNVERIFIED content (§13 stage [4]); the device never asserts pulse/mood/telemetry or any expression state. Expression state is server-authoritative (WeaverExpressionStateV1, API_CONTRACTS.md §1) and may only be established by the server from authenticated, ownership-verified ingestion. A device observation is an input fact, not an assertion of the user's expression.

---

## 7. Replay protection

- Per-device monotonic `seq`; Relay tracks the highest accepted `seq` per device and rejects envelopes with `seq <= highest_seen` (within a bounded lookback window to survive reorder).
- `nonce` is stored briefly (short TTL cache) to reject identical envelope resubmission within the window.
- Idempotency key on command results (result endpoint) mirrors the existing credit-ledger idempotency pattern (BILLING.md) so retried command results cannot double-apply.

---

## 8. Bounded offline buffering

- When offline, the device buffers signed envelopes in a ring buffer with two hard bounds: maximum entry count (design parameter) and maximum age (design parameter, e.g. 24h). On overflow, oldest entries are discarded (FIFO); the device records a `buffer_overflow` event locally but never silently drops specific high-integrity categories — those categories instead require online capture (design decision point).
- Raw ambient audio/video is never buffered by default (retention disabled by default — §10). Buffered envelopes are encrypted at rest on the device using a device-local key.
- On reconnect, buffered envelopes flush in `seq` order through the signed-envelope path; server-side replay protection reorders safely. Partial flush on connection loss resumes from the last acknowledged `seq`.

---

## 9. Command authorization

- All device-directed commands flow through `RelayGateway.queueCommand`, which defaults `requires_approval = true` (server path already correct; no baseline route modified by this package). Mitigation proposed: route trigger/route.ts through `queueCommand` instead of hardcoded `requires_approval: false`; the bypass remains in baseline trigger/route.ts — T-03 remains OPEN in THREAT_MODEL.md, not closed.
- Side-effect commands (write_file, run_script, open_app, calendar_create, take_screenshot, ...) require `requires_approval = true` and an independent human/organizational approver before dispatch (no agent self-approval — G4 rule). Read-only safe actions (`read_file`, `list_directory`, `get_system_info`, `echo`) remain in `SAFE_WITHOUT_APPROVAL_ACTIONS`.
- Commands are scoped to `(user_id, device_id)` (poll/result already correct). The device polls only its own command queue; a device cannot observe or claim another device's commands.
- Every command issuance, approval, rejection, and result is a Decision Event (audit-logged).

---

## 10. Firmware trust (model, not implementation)

- Firmware updates are distributed as signed manifests (ed25519 over manifest hash; hash covers signed firmware image). The device verifies the manifest signature against a vendor root of trust before installing; installation requires the device to be enrolled and online; rollback is prevented by monotonic firmware version checks.
- The device reports `firmware_version` at enrollment and on each observe envelope; stale-firmware devices can be quarantined (status `quarantined`) by G2 hardware availability.
- No firmware build, signing infrastructure, or update client exists in this repo; this section is a trust model only.

---

## 11. Sensor permissions

### 11.1 Capability categories

| Category | Modality | Example observations | Default consent | Raw retention default |
|---|---|---|---|---|
| Touch | contact/pressure on tabletop surface | tap, long-press, swipe, object placement | Required (per-episode) | No raw storage |
| Gesture | hand/body gesture in view | wave, point, pinch-to-zoom | Required | No raw storage |
| Proximity | presence/distance sensing | user approached, user left | Required (implicit presence) | Binary presence events only |
| Movement | acceleration/orientation of device | device moved, tilted | Required | Aggregated deltas only |
| Ambient light | illuminance | room lux level | Required | Aggregated samples only |
| Temperature | ambient temperature | °C reading | Required | Aggregated samples only |
| Humidity | relative humidity | %RH reading | Required | Aggregated samples only |
| Audio | ambient sound | raw audio, speech segments | **Required; raw disabled by default** | Never by default |
| Vision | camera imagery | frames, object detection | **Required; raw disabled by default** | Never by default |
| Speech output | TTS to device speaker | spoken response to user | Required (output) | Utterance text may be logged; audio not retained |

- **Observation permissions before capture:** each capability is a separately gated permission on the device row (`muse_devices_sensor_consents` or equivalent consent flags). Capture of any category requires its consent flag to be `granted` at capture time. Consent can be revoked per-capability per-device; revoked sensors stop producing observations on the next check (matches AUTHORITY_MATRIX §5 "Sensor revocation").
- **Raw ambient audio/video retention disabled by default:** Audio and Vision capabilities never store raw samples/frames unless the user explicitly enables raw retention for a bounded purpose; the protocol default stores only derived, non-identifying features (e.g., "speech detected: yes/no", lux, occupancy) and never retains raw mic/camera bytes.
- **No identifying profiles of visitors/coworkers/third parties:** The protocol may record observed facts (e.g., "presence detected", "voice activity") but may not build or store face/voice prints or identity-linked profiles of any person other than the owner without that person's explicit authorization and consent, and without workspace/org approval where applicable. Visitor/coworker data is never added to the owner's World Model as an identified entity.

### 11.2 Information strata (kept separate)
- **Observed facts:** raw sensor-derived assertions at capture time (e.g., "touch at (x,y) at t", "lux 120 at t"). Stored as UNVERIFIED World Model nodes; never enriched with identity unless consented.
- **Inferred relationships:** derived links between facts (e.g., "user was present at home location during 09:00–10:00"). Stored as causal edges with provenance; never conflated with observed facts.
- **Predicted outcomes:** forward-looking scores (e.g., "probability user is at desk"). Produced only by the perception/Delta path, marked predictive, never treated as observed fact, never used to gate actuation (T-11 boundary).

---

## 12. Secure reconnect

- On network restoration, the device presents its session token; if expired, it uses the refresh token (single-use, reuse-detected). If refresh fails, the device re-enters the enrollment challenge flow without re-generating its device key (unless rotation is required).
- Reconnect performs a device heartbeat: server verifies device status (online/not revoked/not quarantined), returns the highest acknowledged `seq`, and the device resumes buffered-envelope flush from `seq + 1`.
- Exponential backoff on reconnect attempts (jittered); no thundering herd. Failed envelope deliveries are retried with the same `seq` until acknowledged.

---

## 13. Governed pipeline (Muse → Weaver state projection)

```
Muse observation
  → [1] authenticated Relay ingestion (signed envelope, device+owner binding, replay check)
  → [2] consent/policy validation (capability consent granted; location isolation; G1–G7)
  → [3] perception adapter (normalizes capability payload into observation facts; facts/inferred/predicted strata separated)
  → [4] World Model (write as UNVERIFIED temporal knowledge nodes, location-scoped, event-sourced OBSOLETED/SUPERSEDES)
  → [5] Delta Engine evaluation (claim audit against graph projections; textual claims only — NOT a sensory prediction engine; never gates actuation)
  → [6] Decision Plane authorization (deterministic policy; engines propose, policy grants; no engine self-approval)
  → [7] eligible Engram consolidation (distillation only for observations the user/org has consented to consolidate; no personal sensory data to training this cycle)
  → [8] Weaver state projection (read-only projection served to the user-facing intelligence)
```

Enforcement points: [1] Relay gateway, [2] policy validator at ingestion, [6] Decision Plane contracts (lib/intelligence/decision/contracts). Every stage emits a Decision Event; denials logged with gate ID only.

---

## 14. Location-specific isolation

- Multiple Muse devices per user (home, office) each bind to one `location_id`. Observations carry `location_id`; World Model writes are location-scoped; poll/command queues are scoped to `(user_id, device_id)` within a location.
- The protocol does **not** auto-combine home and org observations into a single user profile. Cross-location correlation (e.g., "same user at home and office") is never performed by the protocol; any such correlation requires explicit user action and separate consent.
- Workspace permissions (G4) apply per location context: org-located Muse devices additionally require workspace/org membership for the observer.

---

## 15. Training boundary

- **Contextual adaptation ≠ neural weight updates:** the device may adapt its local presentation behavior (e.g., UI timing) from observed patterns without persisting personal sensory data.
- **No personal sensory data to training in this cycle:** Muse observations (audio, vision, touch, ...) are never used for fine-tuning or training of any model. Training/fine-tuning on user or organizational memory requires explicit, per-entity, revocable consent, is tier-independent, and is never auto-granted (T-10, AUTHORITY_MATRIX rule 9). This design does not implement a training pipeline; it establishes the prohibition.

---

## 16. Baseline gaps this design depends on (remain open)

| Gap | Reference | Design mitigation in B5 |
|---|---|---|
| `relay_devices` table absent from inspected migrations | exchange/route.ts writes an undeclared table | Add `muse_devices` registry (owner, location, public key, generation, revocation) |
| Exchange upserts device without ownership check | T-01 | Ownership-verified conflict resolution |
| Observe inserts without device-ownership check | T-02 | Signed envelopes + ownership-verified ingestion proposed (§6 WEX-R02, §3.6); T-02 remains OPEN |
| Persistent Weaver identity not separated from device/session credentials | WEX-R05 | `weaver:{clerk_user_id}` principal vs `device_id` + ed25519 key pair vs rotating session/refresh tokens and `credential_generation` (§3.5) |
| `muse_devices` field contract not reconciled across contracts | WEX-R05 | `device_id` PK, `user_id` FK, `location_id` isolation domain, `public_key`, `status`, `registered_at`, `last_seen_at`, `revoked_at`, `credential_generation`; revocation marks `status = 'revoked'` + `revoked_at` (audit-preserved row, uncached per-request check) (§3.5) |
| Trigger hardcodes `requires_approval: false` | T-03 | Remove bypass; route through queueCommand default true |
| No neural-training consent gate | T-10 | Explicit prohibition + consent requirement in this design |
| Delta Engine could be mistaken for sensory predictor | T-11 | Documented textual-claims-only boundary |

Implementation of the mitigations (table DDL, route edits) is deferred to a follow-up implementation work package; this package is read-only design.

---

## 17. Summary of security properties

- Device identity unguessable; bound to one owner and one location.
- Persistent Weaver identity (`weaver:{clerk_user_id}`) separated from physical device identity (`device_id` + ed25519) and rotating credentials (session/refresh tokens, `credential_generation`).
- All observation transport authenticated and signed; unsigned data never ingested.
- Replay and offline-buffer abuse bounded by seq/nonce/window controls.
- Commands default to requiring approval; no agent self-approval — design statement only (not implemented); T-03 remains OPEN in THREAT_MODEL.md, baseline trigger/route.ts unmodified by this read-only package.
- Sensor capture gated on per-capability consent; raw audio/video off by default; no third-party profiles without consent.
- Observed / inferred / predicted kept as separate strata.
- Home/org isolation preserved; no automatic cross-location fusion.
- No personal sensory data to training this cycle.

## Consolidation — re-attestation @ dcbf122f
Drift risk: none. All six Relay endpoints used by the Muse pipeline (exchange, observe, poll, result, intent, trigger) verified PRESENT at dcbf122f and map to the B5 §13 governed pipeline stages. T-01/T-02/T-03 mitigations are design-only (baseline Relay code unmodified by this package) and remain open findings in THREAT_MODEL.md; device-to-owner binding, signed envelopes, rotation, and the Weaver-identity/credential separation (WEX-R05) are proposed, not implemented. T-01/T-02 remain OPEN. muse_devices registry DDL remains absent (baseline gap, documented §16).
