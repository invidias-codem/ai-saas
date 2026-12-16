/**
 * @weaver-core v1 — signature engine unit tests.
 *
 * Assert-based, no framework. Run: npx tsx tests/index.ts
 * Covers: determinism, explicit bounds, test-vector reproduction, seed
 * validation, domain separation, serialize/deserialize round-trip, validation.
 */

import * as fs from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert';
const __dirname = path.dirname(fileURLToPath(import.meta.url));
import {
  deriveParameters,
  signPersonalization,
  validatePersonalization,
  serializePersonalization,
  deserializePersonalization,
  exportPersonalization,
  validateSeed,
  BOUNDS,
  DERIVATION_ALGORITHM,
  TEST_VECTOR_VERSION,
  type PersonalizationIntent,
} from '../src/index.js';

const VECTOR_DIR = path.join(__dirname, '..', 'test-vectors', 'v1');

let passes = 0;
let fails = 0;
function test(name: string, fn: () => void): void {
  try {
    fn();
    passes++;
    console.log(`  pass: ${name}`);
  } catch (err) {
    fails++;
    console.error(`  FAIL: ${name} — ${(err as Error).message}`);
  }
}
function summary(): void {
  console.log(`${passes} passed, ${fails} failed`);
  if (fails > 0) process.exit(1);
}

const SEED = 'cb403521119c3ad78f7c088f85c80df9'; // 128-bit hex
const INTENTS: PersonalizationIntent[] = [
  'calm', 'focus', 'alert', 'playful', 'neutral',
];

// ─── 1. Determinism ───
test('deriveParameters is deterministic (same intent + seed => same output)', () => {
  const a = deriveParameters('calm', SEED);
  const b = deriveParameters('calm', SEED);
  assert.deepStrictEqual(a, b);
});
test('signPersonalization is deterministic (same personalization => same digest)', () => {
  const p = makePersonalization('calm', SEED);
  const s1 = signPersonalization(p);
  const s2 = signPersonalization(p);
  assert.strictEqual(s1.digest, s2.digest);
  assert.strictEqual(s1.algorithm, DERIVATION_ALGORITHM);
  assert.strictEqual(s1.test_vector_version, TEST_VECTOR_VERSION);
});

// ─── 2. Explicit bounds ───
test('all derived pulse params are within bounds', () => {
  for (const intent of INTENTS) {
    const d = deriveParameters(intent, SEED);
    assert.ok(d.pulse.rate >= 0 && d.pulse.rate <= 1, 'pulse.rate');
    assert.ok(d.pulse.intensity >= 0 && d.pulse.intensity <= 1, 'pulse.intensity');
    assert.ok(/^#[0-9a-f]{6}$/.test(d.pulse.color_hex), 'pulse.color_hex');
  }
});
test('all derived sound params are within bounds', () => {
  for (const intent of INTENTS) {
    const d = deriveParameters(intent, SEED);
    assert.ok(d.sound.frequency_hz > 0, 'sound.frequency_hz > 0');
    assert.ok(d.sound.duration_ms >= 0, 'sound.duration_ms >= 0');
    assert.ok(d.sound.attack_ms >= 0, 'sound.attack_ms >= 0');
    assert.ok(d.sound.decay_ms >= 0, 'sound.decay_ms >= 0');
    assert.ok(d.sound.gain >= 0 && d.sound.gain <= 1, 'sound.gain');
    assert.ok(['sine','square','sawtooth','triangle'].includes(d.sound.oscillator), 'sound.oscillator');
  }
});
test('all derived theme/motion/feedback params are within bounds', () => {
  for (const intent of INTENTS) {
    const d = deriveParameters(intent, SEED);
    assert.ok(/^#[0-9a-f]{6}$/.test(d.theme.accent_hex), 'theme.accent_hex');
    assert.ok(/^#[0-9a-f]{6}$/.test(d.theme.surface_hex), 'theme.surface_hex');
    assert.ok(d.motion.rhythm >= 0 && d.motion.rhythm <= 1, 'motion.rhythm');
    assert.ok(['linear','ease-in','ease-out','ease-in-out'].includes(d.motion.easing), 'motion.easing');
    assert.ok(typeof d.motion.loop === 'boolean', 'motion.loop');
    assert.ok(typeof d.feedback.haptics === 'boolean', 'feedback.haptics');
    assert.ok(['soft','neutral','crisp'].includes(d.feedback.auditory_character), 'feedback.auditory_character');
  }
});
test('BOUNDS constants are declared for every domain', () => {
  assert.ok(BOUNDS.pulse.rate && BOUNDS.pulse.intensity);
  assert.ok(BOUNDS.sound.frequency_hz && BOUNDS.sound.gain);
  assert.ok(BOUNDS.motion.rhythm);
});

// ─── 3. Seed validation (trust boundary) ───
test('validateSeed accepts a valid 128-bit hex seed', () => {
  assert.doesNotThrow(() => validateSeed(SEED));
});
test('validateSeed rejects wrong length', () => {
  assert.throws(() => validateSeed('deadbeef'), /128-bit/);
});
test('validateSeed rejects non-hex', () => {
  assert.throws(() => validateSeed('z'.repeat(32)), /hex/);
});
test('deriveParameters rejects invalid intent and seed', () => {
  assert.throws(() => deriveParameters('bogus' as PersonalizationIntent, SEED));
  assert.throws(() => deriveParameters('calm', 'not-hex'));
});

// ─── 4. Domain separation ───
test('same seed, different intents produce different derived parameters', () => {
  const outputs = INTENTS.map((i) => JSON.stringify(deriveParameters(i, SEED)));
  assert.ok(new Set(outputs).size === INTENTS.length, 'intents must diverge');
});
test('different seeds, same intent produce different derived parameters', () => {
  const a = deriveParameters('calm', SEED);
  const b = deriveParameters('calm', 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa');
  assert.notDeepStrictEqual(a, b);
});

// ─── 5. Test vectors reproduce ───
const manifest = JSON.parse(fs.readFileSync(path.join(VECTOR_DIR, 'MANIFEST.json'), 'utf8'));
test('MANIFEST declares implemented status and vectors', () => {
  assert.strictEqual(manifest.status, 'implemented');
  assert.ok(manifest.vectors.length >= 5, 'at least 5 vectors');
});
for (const entry of manifest.vectors) {
  test(`test vector reproduces: ${entry.id}`, () => {
    const vector = JSON.parse(fs.readFileSync(path.join(VECTOR_DIR, entry.file), 'utf8'));
    assert.strictEqual(vector.intent, entry.intent);
    assert.strictEqual(vector.seed.length, 32);
    const derived = deriveParameters(vector.intent, vector.seed);
    assert.deepStrictEqual(derived, vector.expected.derived);
    const p = makePersonalization(vector.intent, vector.seed, vector.id);
    const signed = signPersonalization(p);
    assert.strictEqual(signed.digest, vector.expected.digest);
  });
}

// ─── 6. Serialize / deserialize round-trip ───
test('serializePersonalization round-trips through deserializePersonalization', () => {
  const p = makePersonalization('focus', SEED, 'wex-pwa-01-rt-001');
  const signed = signPersonalization(p);
  const complete = { ...p, signature: signed };
  const serialized = serializePersonalization(complete);
  assert.strictEqual(serialized.format, 'weaver-personalization/json');
  assert.strictEqual(serialized.version, 1);
  const back = deserializePersonalization(serialized);
  assert.deepStrictEqual(back, complete);
});
test('exportPersonalization equals serializePersonalization', () => {
  const p = makePersonalization('playful', SEED, 'wex-pwa-01-exp-001');
  const signed = signPersonalization(p);
  const complete = { ...p, signature: signed };
  assert.deepStrictEqual(exportPersonalization(complete), serializePersonalization(complete));
});

// ─── 7. Validation ───
test('validatePersonalization accepts a valid signed personalization', () => {
  const p = makePersonalization('neutral', SEED, 'wex-pwa-01-val-001');
  const signed = signPersonalization(p);
  const complete = { ...p, signature: signed };
  const result = validatePersonalization(complete);
  assert.strictEqual(result.ok, true);
  assert.deepStrictEqual(result.errors, []);
});
test('validatePersonalization rejects out-of-range gain', () => {
  const p = makePersonalization('calm', SEED, 'wex-pwa-01-bad-001');
  p.sound.gain = 1.5;
  const signed = signPersonalization(p);
  const result = validatePersonalization({ ...p, signature: signed });
  assert.strictEqual(result.ok, false);
  assert.ok(result.errors.some((e) => e.includes('gain')));
});
test('validatePersonalization rejects bad signature algorithm', () => {
  const p = makePersonalization('calm', SEED, 'wex-pwa-01-badalg-001');
  const signed = signPersonalization(p);
  const result = validatePersonalization({ ...p, signature: { ...signed, algorithm: 'bogus' } });
  assert.strictEqual(result.ok, false);
});

function makePersonalization(
  intent: PersonalizationIntent,
  seed: string,
  id = 'wex-pwa-01-test',
): any {
  const d = deriveParameters(intent, seed);
  return {
    schema_version: 1,
    personalization_id: id,
    user_id: 'clerk_user_test_000000000000000001',
    workspace_id: null,
    intent,
    seed,
    theme: { accent: d.theme.accent_hex, surface: d.theme.surface_hex, text: '#eaecf0' },
    pulse: { rate: d.pulse.rate, intensity: d.pulse.intensity, color: d.pulse.color_hex },
    sound: {
      oscillator: d.sound.oscillator, frequency_hz: d.sound.frequency_hz,
      duration_ms: d.sound.duration_ms, attack_ms: d.sound.attack_ms,
      decay_ms: d.sound.decay_ms, gain: d.sound.gain,
    },
    signature: {
      algorithm: 'weaver-sig/v1',
      params: { intent, seed, personalization_version: 1 },
      digest: '',
      derived: { pulse: d.pulse, sound: d.sound, theme: d.theme, motion: d.motion, feedback: d.feedback },
      test_vector_version: 0,
    },
    created_at: '2026-12-06T00:00:00Z',
    updated_at: '2026-12-06T00:00:00Z',
  };
}

summary();
