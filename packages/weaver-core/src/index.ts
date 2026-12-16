/**
 * @weaver-core v1 — platform-independent public contract surface.
 *
 * Wave B2 implements the functions declared in Wave B1 (this file now carries
 * both the types and the real implementations, re-exported from internal
 * modules). Wave B1's type surface is preserved and extended with the motion
 * and feedback derivation domains required by the signature engine.
 *
 * Platform boundary: this package knows nothing of React DOM, React Native,
 * Expo, browser storage, browser audio, native haptics, or server credentials.
 * All platform-facing effects (clock, entropy, storage, audio output, haptics,
 * credentials) live in adapters; this core is pure TypeScript.
 *
 * Same signature + same versioned parameters => identical derived expression
 * on every platform (native reference parity via versioned test vectors).
 */

// ------------------------------------------------------------
// 1. Expression-state types
// ------------------------------------------------------------

export type ExpressionKind = 'pulse' | 'perception' | 'reframe' | 'ambient';

export interface WeaverExpressionStateV1 {
  expression_id: string;
  user_id: string;
  workspace_id: string | null;
  kind: ExpressionKind;
  content: string;
  metadata: Record<string, unknown>;
  revision: string;
  created_at: string;
  updated_at: string;
}

// ------------------------------------------------------------
// 2. Interaction definitions
// ------------------------------------------------------------

export type InteractionAggregateType =
  | 'conversation'
  | 'expression'
  | 'journal'
  | 'action';

export type InteractionEventType =
  | 'message_sent'
  | 'message_received'
  | 'action_queued'
  | 'action_completed'
  | 'delta_applied';

export interface WeaverInteractionEventInputV1 {
  aggregate_id: string;
  aggregate_type: InteractionAggregateType;
  event_type: InteractionEventType;
  payload: Record<string, unknown>;
  idempotency_key?: string | null;
  occurred_at: string;
}

// ------------------------------------------------------------
// 3. Signature generation & deterministic parameter derivation
// ------------------------------------------------------------

export type SignatureAlgorithm = 'weaver-sig/v1';

export interface SignatureParams {
  intent: string;
  seed: string; // adapter-supplied platform-independent entropy (128-bit)
  personalization_version: number;
}

export interface DerivedPulseParams {
  rate: number; // 0..1
  intensity: number; // 0..1
  color_hex: string; // #RRGGBB
}

export interface DerivedSoundParams {
  oscillator: 'sine' | 'square' | 'sawtooth' | 'triangle';
  frequency_hz: number;
  duration_ms: number;
  attack_ms: number;
  decay_ms: number;
  gain: number; // 0..1
}

export interface DerivedThemeParams {
  accent_hex: string; // #RRGGBB
  surface_hex: string; // #RRGGBB
}

export interface DerivedMotionParams {
  rhythm: number; // 0..1
  easing: 'linear' | 'ease-in' | 'ease-out' | 'ease-in-out';
  loop: boolean;
}

export interface DerivedFeedbackParams {
  haptics: boolean;
  auditory_character: 'soft' | 'neutral' | 'crisp';
}

export interface DerivedParameters {
  pulse: DerivedPulseParams;
  sound: DerivedSoundParams;
  theme: DerivedThemeParams;
  motion: DerivedMotionParams;
  feedback: DerivedFeedbackParams;
}

export interface WeaverSignatureV1 {
  algorithm: SignatureAlgorithm;
  params: SignatureParams;
  digest: string;
  derived: {
    pulse: DerivedPulseParams;
    sound: DerivedSoundParams;
    theme: DerivedThemeParams;
    motion: DerivedMotionParams;
    feedback: DerivedFeedbackParams;
  };
  test_vector_version: number;
}

// ------------------------------------------------------------
// 4. Personalization contracts
// ------------------------------------------------------------

export type PersonalizationIntent = 'calm' | 'focus' | 'alert' | 'playful' | 'neutral';

export interface PersonalizationThemeV1 {
  accent: string; // #RRGGBB
  surface: string; // #RRGGBB
  text: string; // #RRGGBB
}

export interface PersonalizationPulseV1 {
  rate: number; // 0..1
  intensity: number; // 0..1
  color: string; // #RRGGBB
}

export interface PersonalizationSoundV1 {
  oscillator: 'sine' | 'square' | 'sawtooth' | 'triangle';
  frequency_hz: number;
  duration_ms: number;
  attack_ms: number;
  decay_ms: number;
  gain: number; // 0..1
}

export interface PersonalizationV1 {
  schema_version: 1;
  personalization_id: string; // stable aggregate id (principal)
  user_id: string;
  workspace_id: string | null;
  intent: PersonalizationIntent;
  seed: string; // adapter-supplied 128-bit cosmetic entropy (separate from principal)
  theme: PersonalizationThemeV1;
  pulse: PersonalizationPulseV1;
  sound: PersonalizationSoundV1;
  signature: WeaverSignatureV1;
  created_at: string;
  updated_at: string;
}

// ------------------------------------------------------------
// 5. Validation, serialization, public personalization export
// ------------------------------------------------------------

export interface ValidationResultV1 {
  ok: boolean;
  errors: string[];
}

export interface SerializedPersonalizationV1 {
  format: 'weaver-personalization/json';
  version: 1;
  payload: string;
  signature: WeaverSignatureV1;
}

export type PersonalizationExportV1 = SerializedPersonalizationV1;

// ------------------------------------------------------------
// Public contract surface — real implementations (Wave B2)
// ------------------------------------------------------------

export {
  deriveParameters,
  signPersonalization,
  DERIVATION_ALGORITHM,
  DERIVATION_VERSION,
  TEST_VECTOR_VERSION,
  SEED_BITS,
  SEED_HEX_CHARS,
  BOUNDS,
  validateSeed,
  validateIntent,
} from './signature.js';
export { sha256 } from './hash.js';
export { canonicalJson } from './canonical.js';
export {
  validatePersonalization,
  serializePersonalization,
  deserializePersonalization,
  exportPersonalization,
} from './validation.js';
