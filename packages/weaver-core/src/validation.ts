/**
 * @weaver-core v1 — validation, serialization, and public personalization export.
 */

import { canonicalJson } from './canonical.js';
import { validateSeed, validateIntent, TEST_VECTOR_VERSION } from './signature.js';
import type {
  PersonalizationV1,
  WeaverSignatureV1,
  ValidationResultV1,
  SerializedPersonalizationV1,
  PersonalizationExportV1,
} from './index.js';

const HEX_COLOR = /^#[0-9a-f]{6}$/;
const RFC3339 = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/;

function isString(value: unknown): value is string {
  return typeof value === 'string';
}
function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
function inRange(value: unknown, min: number, max: number): boolean {
  return typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max;
}

/**
 * validatePersonalization(value) -> ValidationResultV1.
 *
 * Rules:
 * - schema_version === 1
 * - personalization_id, user_id non-empty strings
 * - intent ∈ {calm, focus, alert, playful, neutral}
 * - theme/pulse/sound colors valid #RRGGBB
 * - pulse rate/intensity, sound gain ∈ [0, 1]
 * - sound frequency_hz > 0, durations ≥ 0
 * - signature present with algorithm 'weaver-sig/v1' and non-empty digest
 * - timestamps valid RFC3339 UTC
 */
export function validatePersonalization(value: unknown): ValidationResultV1 {
  const errors: string[] = [];
  if (!isPlainObject(value)) {
    return { ok: false, errors: ['personalization must be an object'] };
  }
  const p = value as Record<string, unknown>;

  if (p.schema_version !== 1) errors.push('schema_version must be 1');
  if (!isString(p.personalization_id) || p.personalization_id.length === 0) errors.push('personalization_id must be a non-empty string');
  if (!isString(p.user_id) || p.user_id.length === 0) errors.push('user_id must be a non-empty string');
  if (!validateIntent(p.intent)) errors.push(`intent must be one of ${JSON.stringify(['calm','focus','alert','playful','neutral'])}`);

  const theme = p.theme;
  if (!isPlainObject(theme)) {
    errors.push('theme must be an object');
  } else {
    ['accent', 'surface', 'text'].forEach((k) => {
      if (!isString(theme[k]) || !HEX_COLOR.test(theme[k])) errors.push(`theme.${k} must be a valid #RRGGBB color`);
    });
  }

  const pulse = p.pulse;
  if (!isPlainObject(pulse)) {
    errors.push('pulse must be an object');
  } else {
    if (!inRange(pulse.rate, 0, 1)) errors.push('pulse.rate must be in [0, 1]');
    if (!inRange(pulse.intensity, 0, 1)) errors.push('pulse.intensity must be in [0, 1]');
    if (!isString(pulse.color) || !HEX_COLOR.test(pulse.color)) errors.push('pulse.color must be a valid #RRGGBB color');
  }

  const sound = p.sound;
  if (!isPlainObject(sound)) {
    errors.push('sound must be an object');
  } else {
    const oscillators: readonly string[] = ['sine', 'square', 'sawtooth', 'triangle'];
    if (!isString(sound.oscillator) || !oscillators.includes(sound.oscillator)) errors.push('sound.oscillator must be sine|square|sawtooth|triangle');
    if (typeof sound.frequency_hz !== 'number' || !Number.isFinite(sound.frequency_hz) || sound.frequency_hz <= 0) errors.push('sound.frequency_hz must be > 0');
    if (typeof sound.duration_ms !== 'number' || !Number.isFinite(sound.duration_ms) || sound.duration_ms < 0) errors.push('sound.duration_ms must be >= 0');
    if (typeof sound.attack_ms !== 'number' || !Number.isFinite(sound.attack_ms) || sound.attack_ms < 0) errors.push('sound.attack_ms must be >= 0');
    if (typeof sound.decay_ms !== 'number' || !Number.isFinite(sound.decay_ms) || sound.decay_ms < 0) errors.push('sound.decay_ms must be >= 0');
    if (!inRange(sound.gain, 0, 1)) errors.push('sound.gain must be in [0, 1]');
  }

  const signature = p.signature;
  if (!isPlainObject(signature)) {
    errors.push('signature must be present');
  } else {
    if (signature.algorithm !== 'weaver-sig/v1') errors.push("signature.algorithm must be 'weaver-sig/v1'");
    if (!isString(signature.digest) || signature.digest.length === 0) errors.push('signature.digest must be a non-empty string');
    if (signature.params) {
      const params = signature.params as Record<string, unknown>;
      if (!isString(params.seed) || !/^[0-9a-f]{32}$/.test(params.seed)) errors.push('signature.params.seed must be a 128-bit hex string');
    }
  }

  if (!isString(p.created_at) || !RFC3339.test(p.created_at)) errors.push('created_at must be valid RFC3339 UTC');
  if (!isString(p.updated_at) || !RFC3339.test(p.updated_at)) errors.push('updated_at must be valid RFC3339 UTC');

  return { ok: errors.length === 0, errors };
}

/**
 * Serialize PersonalizationV1 -> SerializedPersonalizationV1.
 * Canonical JSON payload, signature bound to content.
 */
export function serializePersonalization(
  personalization: PersonalizationV1,
): SerializedPersonalizationV1 {
  const result = validatePersonalization(personalization);
  if (!result.ok) {
    throw new Error('cannot serialize invalid personalization: ' + result.errors.join('; '));
  }
  const { signature: _sig, ...payload } = personalization;
  return {
    format: 'weaver-personalization/json',
    version: 1,
    payload: canonicalJson(payload),
    signature: personalization.signature,
  };
}

/**
 * Deserialize SerializedPersonalizationV1 -> PersonalizationV1.
 * Validation applies on deserialize.
 */
export function deserializePersonalization(
  serialized: SerializedPersonalizationV1,
): PersonalizationV1 {
  if (serialized.format !== 'weaver-personalization/json' || serialized.version !== 1) {
    throw new Error('unsupported serialization format/version');
  }
  const personalization = JSON.parse(serialized.payload) as PersonalizationV1;
  personalization.signature = serialized.signature;
  const result = validatePersonalization(personalization);
  if (!result.ok) {
    throw new Error('deserialized personalization failed validation: ' + result.errors.join('; '));
  }
  return personalization;
}

/**
 * Public personalization export: the serialized envelope.
 */
export function exportPersonalization(
  personalization: PersonalizationV1,
): PersonalizationExportV1 {
  return serializePersonalization(personalization);
}
