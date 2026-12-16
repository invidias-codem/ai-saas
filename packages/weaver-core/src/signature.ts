/**
 * @weaver-core v1 — Weaver Signature Engine (deterministic procedural signature).
 *
 * Derives pulse / sound / theme / motion / feedback parameters from an intent
 * and an adapter-supplied 128-bit seed. Same (intent, seed) => same output on
 * every platform. No PII, no biometrics, no neural inference. All parameters
 * carry explicit bounds.
 *
 * Mathematical spec (weaver-sig/v1):
 *   domainDigest(domain) = SHA-256(`${DERIVATION_VERSION}|${domain}|${intent}|${seedHex}`)
 *   Each domain digest is versioned and domain-separated by the `domain` label,
 *   so visual, audio, motion, and feedback parameters never collide.
 *   Integers are read as big-endian u16/u8 and scaled to [0, 1] via /0xFFFF.
 */

import { sha256, bytesToHex } from './hash.js';
import { canonicalJson } from './canonical.js';
import type {
  DerivedPulseParams,
  DerivedSoundParams,
  DerivedThemeParams,
  DerivedMotionParams,
  DerivedFeedbackParams,
  DerivedParameters,
  PersonalizationIntent,
  SignatureAlgorithm,
  WeaverSignatureV1,
  SignatureParams,
} from './index.js';

// ------------------------------------------------------------
// Versioned derivation algorithm
// ------------------------------------------------------------

export const DERIVATION_ALGORITHM: SignatureAlgorithm = 'weaver-sig/v1';
export const DERIVATION_VERSION = 1;
export const TEST_VECTOR_VERSION = 1;
export const SEED_BITS = 128;
export const SEED_HEX_CHARS = SEED_BITS / 4; // 32 hex chars

// ------------------------------------------------------------
// Explicit parameter bounds
// ------------------------------------------------------------

export const BOUNDS = {
  pulse: { rate: { min: 0, max: 1 }, intensity: { min: 0, max: 1 } },
  sound: {
    frequency_hz: { min: 200, max: 1000 },
    duration_ms: { min: 300, max: 1200 },
    attack_ms: { min: 0, max: 200 },
    decay_ms: { min: 100, max: 1000 },
    gain: { min: 0, max: 1 },
  },
  motion: { rhythm: { min: 0, max: 1 } },
  feedback: {},
} as const;

const OSCILLATORS: readonly ('sine' | 'square' | 'sawtooth' | 'triangle')[] = [
  'sine', 'square', 'sawtooth', 'triangle',
];
const EASINGS: readonly ('linear' | 'ease-in' | 'ease-out' | 'ease-in-out')[] = [
  'linear', 'ease-in', 'ease-out', 'ease-in-out',
];
const AUDITORY_CHARACTERS: readonly ('soft' | 'neutral' | 'crisp')[] = [
  'soft', 'neutral', 'crisp',
];
const VALID_INTENTS: readonly PersonalizationIntent[] = [
  'calm', 'focus', 'alert', 'playful', 'neutral',
];

function u16(bytes: Uint8Array, offset: number): number {
  return (bytes[offset] << 8) | bytes[offset + 1];
}
function u8(bytes: Uint8Array, offset: number): number {
  return bytes[offset];
}
function unit16(bytes: Uint8Array, offset: number): number {
  return u16(bytes, offset) / 0xFFFF; // 0..1
}
function scale16(bytes: Uint8Array, offset: number, min: number, max: number): number {
  return min + (u16(bytes, offset) / 0xFFFF) * (max - min);
}
function hexByte(b: number): string {
  return (b >>> 4).toString(16) + (b & 0xF).toString(16);
}
function colorHex(bytes: Uint8Array, offset: number): string {
  return '#' + hexByte(bytes[offset]) + hexByte(bytes[offset + 1]) + hexByte(bytes[offset + 2]);
}

/**
 * Domain-separated SHA-256 digest. The `domain` label guarantees visual, audio,
 * motion, and feedback parameters are derived from independent digests.
 */
function domainDigest(domain: string, intent: PersonalizationIntent, seedHex: string): Uint8Array {
  return sha256(`${DERIVATION_VERSION}|${domain}|${intent}|${seedHex}`);
}

/**
 * Validate a 128-bit hex seed. Throws on invalid input (trust boundary).
 */
export function validateSeed(seed: string): void {
  if (typeof seed !== 'string' || seed.length !== SEED_HEX_CHARS) {
    throw new Error(`seed must be a ${SEED_BITS}-bit hex string (${SEED_HEX_CHARS} chars), got ${seed == null ? seed : seed.length + ' chars'}`);
  }
  if (!/^[0-9a-f]{32}$/.test(seed)) {
    throw new Error('seed must be lowercase hex ([0-9a-f]{32})');
  }
}

/**
 * Validate intent. Throws on invalid input (trust boundary).
 */
export function validateIntent(intent: unknown): intent is PersonalizationIntent {
  return typeof intent === 'string' && VALID_INTENTS.includes(intent as PersonalizationIntent);
}

/**
 * Derive pulse / sound / theme / motion / feedback parameters from intent + seed.
 * Deterministic: same (intent, seed) => same output on every platform.
 */
export function deriveParameters(
  intent: PersonalizationIntent,
  seed: string,
): DerivedParameters {
  if (!validateIntent(intent)) {
    throw new Error(`invalid intent: ${JSON.stringify(intent)}`);
  }
  validateSeed(seed);

  const pulse = domainDigest('pulse', intent, seed);
  const sound = domainDigest('sound', intent, seed);
  const theme = domainDigest('theme', intent, seed);
  const motion = domainDigest('motion', intent, seed);
  const feedback = domainDigest('feedback', intent, seed);

  return {
    pulse: {
      rate: unit16(pulse, 0),
      intensity: unit16(pulse, 2),
      color_hex: colorHex(pulse, 4),
    },
    sound: {
      oscillator: OSCILLATORS[u8(sound, 0) % OSCILLATORS.length],
      frequency_hz: scale16(sound, 1, BOUNDS.sound.frequency_hz.min, BOUNDS.sound.frequency_hz.max),
      duration_ms: scale16(sound, 3, BOUNDS.sound.duration_ms.min, BOUNDS.sound.duration_ms.max),
      attack_ms: scale16(sound, 5, BOUNDS.sound.attack_ms.min, BOUNDS.sound.attack_ms.max),
      decay_ms: scale16(sound, 7, BOUNDS.sound.decay_ms.min, BOUNDS.sound.decay_ms.max),
      gain: unit16(sound, 9),
    },
    theme: {
      accent_hex: colorHex(theme, 0),
      surface_hex: colorHex(theme, 3),
    },
    motion: {
      rhythm: unit16(motion, 0),
      easing: EASINGS[u8(motion, 2) % EASINGS.length],
      loop: (u8(motion, 3) % 2) === 0,
    },
    feedback: {
      haptics: (u8(feedback, 0) % 2) === 0,
      auditory_character: AUDITORY_CHARACTERS[u8(feedback, 1) % AUDITORY_CHARACTERS.length],
    },
  };
}

// ------------------------------------------------------------
// Signature generation
// ------------------------------------------------------------

/**
 * Sign a personalization envelope. Digest is SHA-256 over the canonical
 * personalization payload (signature field excluded). Derived parameters come
 * from intent × seed. Returns a WeaverSignatureV1.
 */
export function signPersonalization(
  personalization: { intent: PersonalizationIntent; seed: string; [key: string]: unknown },
): WeaverSignatureV1 {
  if (!validateIntent(personalization.intent)) {
    throw new Error(`invalid intent: ${JSON.stringify(personalization.intent)}`);
  }
  validateSeed(personalization.seed);

  const params: SignatureParams = {
    intent: personalization.intent,
    seed: personalization.seed,
    personalization_version: 1,
  };

  // Canonical payload without the signature field, so the signature binds the
  // personalization content, not itself.
  const { signature: _sig, ...payload } = personalization;
  const digest = bytesToHex(sha256(canonicalJson(payload)));
  const derived = deriveParameters(personalization.intent, personalization.seed);

  return {
    algorithm: DERIVATION_ALGORITHM,
    params,
    digest,
    derived,
    test_vector_version: TEST_VECTOR_VERSION,
  };
}
