/**
 * Strict schema validation for personalization records and public exports.
 * Unknown fields are rejected at every level (strict objects), numeric ranges
 * are bounded, colors are #RRGGBB, timestamps are RFC3339 UTC, and every
 * string is scanned for URL schemes / script-like content so imported presets
 * can never carry executable scripts or arbitrary asset URLs.
 */

import type {
  FeedbackConfiguration,
  PersonalizationIntent,
  PersonalizationPulseV1,
  PersonalizationSoundV1,
  PersonalizationThemeV1,
  PersonalizationV1,
  StoredRecordV1,
  UnsignedStoredRecord,
  ValidationResult,
  WeaverSignatureV1,
  WeaverPersonalizationExportV1,
} from './types';

const MAX_NAME_LENGTH = 100;
const MAX_SEED_LENGTH = 128;
const MAX_MODES = 8;
const MAX_MODE_LENGTH = 32;
const MAX_ID_LENGTH = 256;
const HEX_DIGEST_MIN_LENGTH = 16;

const HEX_COLOR = /^#([0-9a-fA-F]{6})$/;
const RFC3339 = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?([+-]\d{2}:\d{2}|Z)$/;
const HEX_DIGEST = /^[0-9a-fA-F]+$/;
const URL_SCHEME = /^[a-zA-Z][a-zA-Z0-9+.-]*:/; // any arbitrary URL scheme
const SCRIPT_MARKUP = /<\s*script\b|javascript:|data:\s*text\/(html|javascript)|vbscript:|on\w+\s*=/i;

const INTENTS: PersonalizationIntent[] = ['calm', 'focus', 'alert', 'playful', 'neutral'];
const OSCILLATORS: PersonalizationSoundV1['oscillator'][] = [
  'sine', 'square', 'sawtooth', 'triangle',
];

export function fail(errors: string[]): ValidationResult {
  return { ok: errors.length === 0, errors };
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function inRange(value: number, min: number, max: number, path: string, errors: string[]): void {
  if (value < min || value > max) {
    errors.push(`${path}: must be between ${min} and ${max} (got ${value})`);
  }
}

/** Rejects any key not on the allowlist (strict objects). */
function strictKeys(
  value: unknown,
  allowed: readonly string[],
  path: string,
  errors: string[],
): void {
  if (!isPlainObject(value)) {
    errors.push(`${path}: must be an object`);
    return;
  }
  for (const key of Object.keys(value)) {
    if (!allowed.includes(key)) {
      errors.push(`${path}.${key}: field is not allowlisted`);
    }
  }
}

/** Scans every string value for URL schemes and script-like content. */
export function scanForUnsafeContent(value: unknown, path = '$'): string[] {
  const errors: string[] = [];
  (function walk(node: unknown, p: string): void {
    if (typeof node === 'string') {
      if (URL_SCHEME.test(node)) errors.push(`${p}: arbitrary URLs are not allowed`);
      if (SCRIPT_MARKUP.test(node)) errors.push(`${p}: script-like content is not allowed`);
      return;
    }
    if (Array.isArray(node)) {
      node.forEach((item, idx) => walk(item, `${p}[${idx}]`));
      return;
    }
    if (isPlainObject(node)) {
      for (const key of Object.keys(node)) walk(node[key], `${p}.${key}`);
    }
  })(value, path);
  return errors;
}

function requiredString(
  value: unknown,
  path: string,
  errors: string[],
  { minLength = 1, maxLength }: { minLength?: number; maxLength?: number } = {},
): void {
  if (typeof value !== 'string') {
    errors.push(`${path}: must be a string`);
    return;
  }
  if (value.length < minLength) errors.push(`${path}: must be at least ${minLength} character(s)`);
  if (maxLength !== undefined && value.length > maxLength) {
    errors.push(`${path}: must be at most ${maxLength} character(s)`);
  }
}

function requiredHexColor(value: unknown, path: string, errors: string[]): void {
  if (typeof value !== 'string' || !HEX_COLOR.test(value)) {
    errors.push(`${path}: must be a #RRGGBB color`);
  }
}

function requiredTimestamp(value: unknown, path: string, errors: string[]): void {
  if (typeof value !== 'string' || !RFC3339.test(value)) {
    errors.push(`${path}: must be an RFC3339 UTC timestamp`);
  }
}

export function validateSignature(value: unknown, path: string, errors: string[]): void {
  strictKeys(value, ['algorithm', 'params', 'digest', 'derived', 'test_vector_version'], path, errors);
  if (!isPlainObject(value)) return;
  const sig = value as unknown as WeaverSignatureV1;
  if (sig.algorithm !== 'weaver-sig/v1') {
    errors.push(`${path}.algorithm: must be 'weaver-sig/v1'`);
  }
  if (!isPlainObject(sig.params)) {
    errors.push(`${path}.params: must be an object`);
  } else {
    requiredString(sig.params.intent, `${path}.params.intent`, errors);
    requiredString(sig.params.seed, `${path}.params.seed`, errors, { maxLength: MAX_SEED_LENGTH });
    if (!isFiniteNumber(sig.params.personalization_version) || sig.params.personalization_version < 0) {
      errors.push(`${path}.params.personalization_version: must be a number >= 0`);
    }
  }
  if (typeof sig.digest !== 'string' || !HEX_DIGEST.test(sig.digest) || sig.digest.length < HEX_DIGEST_MIN_LENGTH) {
    errors.push(`${path}.digest: must be a non-empty hex digest`);
  }
  if (!isPlainObject(sig.derived)) {
    errors.push(`${path}.derived: must be an object`);
  } else {
    const derived = sig.derived as { pulse?: unknown; sound?: unknown; theme?: unknown };
    validateTheme(derived.theme, `${path}.derived.theme`, errors);
    validateSound(derived.sound, `${path}.derived.sound`, errors);
    validatePulse(derived.pulse, `${path}.derived.pulse`, errors);
  }
  if (!isFiniteNumber(sig.test_vector_version) || sig.test_vector_version < 0) {
    errors.push(`${path}.test_vector_version: must be a number >= 0`);
  }
}

export function validateTheme(value: unknown, path: string, errors: string[]): void {
  strictKeys(value, ['accent', 'surface', 'text'], path, errors);
  if (!isPlainObject(value)) return;
  const theme = value as unknown as PersonalizationThemeV1;
  requiredHexColor(theme.accent, `${path}.accent`, errors);
  requiredHexColor(theme.surface, `${path}.surface`, errors);
  requiredHexColor(theme.text, `${path}.text`, errors);
}

export function validatePulse(value: unknown, path: string, errors: string[]): void {
  strictKeys(value, ['rate', 'intensity', 'color'], path, errors);
  if (!isPlainObject(value)) return;
  const pulse = value as unknown as PersonalizationPulseV1;
  if (!isFiniteNumber(pulse.rate)) errors.push(`${path}.rate: must be a number`);
  else inRange(pulse.rate, 0, 1, `${path}.rate`, errors);
  if (!isFiniteNumber(pulse.intensity)) errors.push(`${path}.intensity: must be a number`);
  else inRange(pulse.intensity, 0, 1, `${path}.intensity`, errors);
  requiredHexColor(pulse.color, `${path}.color`, errors);
}

export function validateSound(value: unknown, path: string, errors: string[]): void {
  strictKeys(
    value,
    ['oscillator', 'frequency_hz', 'duration_ms', 'attack_ms', 'decay_ms', 'gain'],
    path,
    errors,
  );
  if (!isPlainObject(value)) return;
  const sound = value as unknown as PersonalizationSoundV1;
  if (!OSCILLATORS.includes(sound.oscillator)) {
    errors.push(`${path}.oscillator: must be one of ${OSCILLATORS.join(', ')}`);
  }
  if (!isFiniteNumber(sound.frequency_hz) || sound.frequency_hz <= 0) {
    errors.push(`${path}.frequency_hz: must be > 0`);
  }
  for (const field of ['duration_ms', 'attack_ms', 'decay_ms'] as const) {
    const v = sound[field];
    if (!isFiniteNumber(v) || v < 0) errors.push(`${path}.${field}: must be >= 0`);
  }
  if (!isFiniteNumber(sound.gain)) errors.push(`${path}.gain: must be a number`);
  else inRange(sound.gain, 0, 1, `${path}.gain`, errors);
}

export function validateFeedback(value: unknown, path: string, errors: string[]): void {
  strictKeys(value, ['enabled', 'modes'], path, errors);
  if (!isPlainObject(value)) return;
  const feedback = value as unknown as FeedbackConfiguration;
  if (typeof feedback.enabled !== 'boolean') {
    errors.push(`${path}.enabled: must be a boolean`);
  }
  if (!Array.isArray(feedback.modes)) {
    errors.push(`${path}.modes: must be an array`);
  } else if (feedback.modes.length > MAX_MODES) {
    errors.push(`${path}.modes: at most ${MAX_MODES} modes`);
  } else {
    for (let i = 0; i < feedback.modes.length; i++) {
      const mode = feedback.modes[i];
      if (typeof mode !== 'string' || mode.length < 1 || mode.length > MAX_MODE_LENGTH) {
        errors.push(`${path}.modes[${i}]: must be a non-empty string up to ${MAX_MODE_LENGTH} characters`);
      }
    }
  }
}

export function validatePersonalizationV1(value: unknown, path = '$'): ValidationResult {
  const errors: string[] = [];
  strictKeys(
    value,
    ['schema_version', 'personalization_id', 'intent', 'theme', 'pulse', 'sound', 'signature', 'created_at', 'updated_at'],
    path,
    errors,
  );
  if (!isPlainObject(value)) return fail(errors);
  const p = value as unknown as PersonalizationV1;
  if (p.schema_version !== 1) errors.push(`${path}.schema_version: must be 1`);
  requiredString(p.personalization_id, `${path}.personalization_id`, errors, { maxLength: MAX_ID_LENGTH });
  if (!INTENTS.includes(p.intent)) errors.push(`${path}.intent: must be one of ${INTENTS.join(', ')}`);
  validateTheme(p.theme, `${path}.theme`, errors);
  validatePulse(p.pulse, `${path}.pulse`, errors);
  validateSound(p.sound, `${path}.sound`, errors);
  validateSignature(p.signature, `${path}.signature`, errors);
  requiredTimestamp(p.created_at, `${path}.created_at`, errors);
  requiredTimestamp(p.updated_at, `${path}.updated_at`, errors);
  return fail([...errors, ...scanForUnsafeContent(value, path)]);
}

export function validateStoredRecord(value: unknown, path = '$'): ValidationResult {
  const errors: string[] = [];
  strictKeys(value, ['record_version', 'personalization', 'display_name', 'feedback', 'local_signature', 'updated_at'], path, errors);
  if (!isPlainObject(value)) return fail(errors);
  const record = value as unknown as StoredRecordV1;
  if (record.record_version !== 1) errors.push(`${path}.record_version: must be 1`);
  const personalization = validatePersonalizationV1(record.personalization, `${path}.personalization`);
  errors.push(...personalization.errors);
  // display_name is optional cosmetic metadata; presence + cap are enforced.
  requiredString(record.display_name, `${path}.display_name`, errors, { minLength: 0, maxLength: MAX_NAME_LENGTH });
  validateFeedback(record.feedback, `${path}.feedback`, errors);
  if (
    typeof record.local_signature !== 'string' ||
    !/^[0-9a-f]{64}$/.test(record.local_signature)
  ) {
    errors.push(`${path}.local_signature: must be a lowercase hex SHA-256`);
  }
  requiredTimestamp(record.updated_at, `${path}.updated_at`, errors);
  return fail([...errors, ...scanForUnsafeContent(record, path)]);
}

export function validateExportV1(value: unknown, path = '$'): ValidationResult {
  const errors: string[] = [];
  strictKeys(
    value,
    ['format', 'version', 'signature_algorithm', 'display_name', 'seed', 'appearance', 'sound', 'motion', 'feedback', 'signature'],
    path,
    errors,
  );
  if (!isPlainObject(value)) return fail(errors);
  const export_ = value as unknown as WeaverPersonalizationExportV1;
  if (export_.format !== 'weaver-personalization/json') errors.push(`${path}.format: must be 'weaver-personalization/json'`);
  if (export_.version !== 1) errors.push(`${path}.version: must be 1`);
  if (export_.signature_algorithm !== 'weaver-sig/v1') errors.push(`${path}.signature_algorithm: must be 'weaver-sig/v1'`);
  requiredString(export_.display_name, `${path}.display_name`, errors, { minLength: 0, maxLength: MAX_NAME_LENGTH });
  requiredString(export_.seed, `${path}.seed`, errors, { minLength: 1, maxLength: MAX_SEED_LENGTH });
  validateTheme(export_.appearance, `${path}.appearance`, errors);
  validateSound(export_.sound, `${path}.sound`, errors);
  validatePulse(export_.motion, `${path}.motion`, errors);
  validateFeedback(export_.feedback, `${path}.feedback`, errors);
  validateSignature(export_.signature, `${path}.signature`, errors);
  return fail([...errors, ...scanForUnsafeContent(export_, path)]);
}
