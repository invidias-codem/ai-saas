# PERSONALIZATION_FORMAT.md — Weaver personalization export format (WEX-PWA-01 Track B)

## 0. Header
- Work package: WEX-PWA-01 Track B — B1 Shared Weaver Core (architecture + type-contract scaffolding; implementation Wave 2 B2/B3)
- Repository: /Users/jjem/Projects/ai-saas
- Branch: wex-pwa-01-implementation (baseline f17d781b)
- Artifact location: docs/architecture/weaver-experience/pwa/PERSONALIZATION_FORMAT.md
- Governing contract: packages/weaver-core/src/index.ts (PersonalizationV1, WeaverSignatureV1, SerializedPersonalizationV1)
- Status: DESIGN PROPOSAL — WEAVER_EXPERIENCE_IMPLEMENTATION=NOT_AUTHORIZED. No implementation source written; no production source modified; no merge, no deploy.
- Evidence consumed: SHARED_CORE_CONTRACTS.md, SIGNATURE_ENGINE_SPEC.md (pulse identity #7c6ef6, states idle/active/peak/off, sizes sm-xl), DESIGN_TRACEABILITY.md (§2 tokens, §6 WS-01 personalization controls), EXPRESSION_PROTOCOL.md
- Blocker recorded: Weaver_Native_WEX01.zip inaccessible (§9)

## 1. Format overview

Weaver personalization is a single versioned JSON envelope (PersonalizationV1) capturing one user's Weaver Studio personalization: intent, theme, pulse, and procedural sound parameters, bound by a deterministic signature.

Format properties:

| Property | Value |
|---|---|
| Encoding | JSON, UTF-8 |
| Schema | PersonalizationV1, schema_version 1 |
| Serialization | canonical JSON (stable key ordering) — see §6 |
| Signature | WeaverSignatureV1 digest over the canonical payload |
| Export envelope | SerializedPersonalizationV1 (format 'weaver-personalization/json', version 1) |
| Platform scope | platform-independent; adapters persist/render, core only transforms |

## 2. Envelope schema (PersonalizationV1)

| Field | Type | Constraint |
|---|---|---|
| schema_version | literal 1 | fixed |
| personalization_id | string | stable id, adapter or client-generated |
| user_id | string | Clerk userId |
| workspace_id | string \| null | organizational scope |
| intent | PersonalizationIntent | calm \| focus \| alert \| playful \| neutral |
| theme | PersonalizationThemeV1 | accent/surface/text, #RRGGBB |
| pulse | PersonalizationPulseV1 | rate, intensity, color |
| sound | PersonalizationSoundV1 | oscillator, frequency, envelope, gain |
| signature | WeaverSignatureV1 | signature over this envelope |
| created_at | string | RFC3339 UTC |
| updated_at | string | RFC3339 UTC |

### 2.1 Intent values

| Intent | Meaning |
|---|---|
| calm | low-rate, low-intensity pulse; sine tone, low-mid frequency |
| focus | moderate pulse; sine tone, mid frequency |
| alert | high-rate, high-intensity pulse; square/triangle tone, high frequency |
| playful | moderate pulse, variable intensity; varied oscillator/frequency |
| neutral | surface-default theme; moderate-low pulse |

### 2.2 Theme parameters

| Field | Type | Range | Example |
|---|---|---|---|
| accent | string | #RRGGBB | #7c6ef6 (pulse identity hue; reserved for pulse/active states per SIGNATURE_ENGINE_SPEC §2) |
| surface | string | #RRGGBB | #0b0c0e (page base) |
| text | string | #RRGGBB | #eaecf0 |

Note: accent is the pulse accent color only; premium vs free distinction is an entitlement badge + plan gate, never a separate palette (SIGNATURE_ENGINE_SPEC §2).

### 2.3 Pulse parameters

| Field | Type | Range | Example |
|---|---|---|---|
| rate | number | 0..1 | 0.4 |
| intensity | number | 0..1 | 0.6 |
| color | string | #RRGGBB | #7c6ef6 |

### 2.4 Sound parameters (procedural, platform-independent)

| Field | Type | Range/values | Example |
|---|---|---|---|
| oscillator | string | 'sine' \| 'square' \| 'sawtooth' \| 'triangle' | 'sine' |
| frequency_hz | number | > 0 | 440 |
| duration_ms | number | ≥ 0 | 600 |
| attack_ms | number | ≥ 0 | 50 |
| decay_ms | number | ≥ 0 | 300 |
| gain | number | 0..1 | 0.25 |

Core never renders audio; these parameters are consumed by an adapter's audio renderer. No browser audio or native audio API is referenced in core.

## 3. Signature generation

signPersonalization(personalization) → WeaverSignatureV1:

| Field | Meaning |
|---|---|
| algorithm | 'weaver-sig/v1' |
| params | { intent, seed, personalization_version } |
| digest | hex digest, deterministic over the canonical personalization payload |
| derived | pulse/sound/theme parameters derived from intent × seed |
| test_vector_version | test-vector version the signature was produced against |

Determinism rule: identical intent + seed + personalization_version ⇒ identical digest and derived parameters on every platform, including a future native application. Verified against versioned test vectors at packages/weaver-core/test-vectors/v1/.

## 4. Deterministic parameter derivation

deriveParameters(intent, seed) maps an intent and adapter-supplied seed to pulse/sound/theme parameters. Wave 2 fixes exact numeric mappings; this contract fixes:

| Parameter | Range / domain |
|---|---|
| pulse.rate | 0..1 |
| pulse.intensity | 0..1 |
| pulse.color | #RRGGBB |
| sound.oscillator | sine \| square \| sawtooth \| triangle |
| sound.frequency_hz | > 0 |
| sound.duration_ms | ≥ 0 |
| sound.attack_ms | ≥ 0 |
| sound.decay_ms | ≥ 0 |
| sound.gain | 0..1 |
| theme.accent | #RRGGBB |
| theme.surface | #RRGGBB |

Same (intent, seed) ⇒ same parameters — the basis of native/web expression parity.

## 5. Serialization

serializePersonalization(personalization) → SerializedPersonalizationV1:

```ts
{
  format: 'weaver-personalization/json',
  version: 1,
  payload: '<canonical JSON of the PersonalizationV1 envelope>',
  signature: <WeaverSignatureV1>
}
```

Canonicalization rules:
- stable, lexicographic key ordering at every nesting level
- UTF-8, no trailing whitespace, fixed number representation
- timestamps canonical RFC3339 UTC

deserializePersonalization reverses the transform and returns PersonalizationV1; validation (§7 of SHARED_CORE_CONTRACTS.md) applies on deserialize.

## 6. Public personalization export

exportPersonalization(personalization) → PersonalizationExportV1 (= SerializedPersonalizationV1).

The export is the self-describing, signature-bound artifact a client may store or transfer across platforms. Adapters persist it; core never touches storage. Constraints:

- no server credentials or secrets embedded
- no user_asserted authoritative fields (revision, user_id, workspace_id come from the authenticated session via the adapter, never from the exported blob)
- export round-trip: deserialize(export(p)) deep-equals p
- re-signing: any mutation invalidates the digest; exporters must call signPersonalization after mutation

## 7. Examples

### 7.1 Personalization envelope

```json
{
  "schema_version": 1,
  "personalization_id": "wex-pwa-01-calm-001",
  "user_id": "clerk_user_01...",
  "workspace_id": null,
  "intent": "calm",
  "theme": { "accent": "#7c6ef6", "surface": "#0b0c0e", "text": "#eaecf0" },
  "pulse": { "rate": 0.4, "intensity": 0.6, "color": "#7c6ef6" },
  "sound": { "oscillator": "sine", "frequency_hz": 220, "duration_ms": 600, "attack_ms": 50, "decay_ms": 300, "gain": 0.25 },
  "signature": {
    "algorithm": "weaver-sig/v1",
    "params": { "intent": "calm", "seed": "<adapter-entropy>", "personalization_version": 1 },
    "digest": "<hex>",
    "derived": { "pulse": { ... }, "sound": { ... }, "theme": { ... } },
    "test_vector_version": 0
  },
  "created_at": "2026-12-06T00:00:00Z",
  "updated_at": "2026-12-06T00:00:00Z"
}
```

### 7.2 Serialized export envelope

```json
{
  "format": "weaver-personalization/json",
  "version": 1,
  "payload": "<canonical JSON string of the envelope above>",
  "signature": { ... same as above ... }
}
```

Digest and derived values are placeholders pending Wave 2 signature-engine implementation; they are not valid signatures until then.

## 8. Compatibility with native applications

A future native application produces compatible expressions from the same signature when it matches vector_version + core_version and applies identical canonicalization and derivation. Versioned test vectors live at packages/weaver-core/test-vectors/v1/ (MANIFEST.json present; vectors populated in Wave 2).

Blocker: Weaver_Native_WEX01.zip (project 480399935481724928) is not locally accessible; no locator provided. Vectors cannot be ingested from it until the blocker clears (blocker recorded in DESIGN_TRACEABILITY.md §4).

## 9. Exit condition

- PERSONALIZATION_FORMAT.md written to docs/architecture/weaver-experience/pwa/; schema tables, signature, derivation, serialization, export, examples, and compatibility rule specified.
- Type surface in packages/weaver-core/src/index.ts matches this format (PersonalizationV1, WeaverSignatureV1, SerializedPersonalizationV1, export/serialize/deserialize declarations).
- No existing production source modified; nothing merged; nothing deployed.

## 10. Explicit non-implementation statement

All formats, schemas, tables, and examples in this document are proposed and not implemented. No source file outside docs/ and packages/weaver-core/ scaffolding was created, modified, or deleted; no runtime endpoint, export artifact, or native asset was added; no commit or merge was made. Signature digests shown are placeholders pending Wave 2.

-- End of PERSONALIZATION_FORMAT.md --
