/**
 * Weaver Studio — free personalization configuration.
 *
 * The envelope shapes mirror packages/weaver-core contracts
 * (PersonalizationV1 / WeaverSignatureV1, PERSONALIZATION_FORMAT.md)
 * so the studio can hand signature-coordinated data to the B2 signature
 * engine. This module imports nothing from @lattice-os/weaver-core: the
 * engine is declarations-only in Wave B1 and is not a runtime dependency
 * of the app. Signature coordination (canonical payload + digest) is the
 * client adapter's concern and lives here.
 */

export type StudioIntent = 'calm' | 'focus' | 'alert' | 'playful' | 'neutral';

export interface StudioTheme {
  accent: string; // #RRGGBB
  surface: string; // #RRGGBB
  text: string; // #RRGGBB
}

export interface StudioPulse {
  rate: number; // 0..1 — idle loop speed (2500–3500ms range)
  intensity: number; // 0..1 — ring opacity / mark presence
  color: string; // #RRGGBB
}

export interface StudioSound {
  oscillator: 'sine' | 'square' | 'sawtooth' | 'triangle';
  frequency_hz: number; // > 0
  duration_ms: number; // >= 0
  attack_ms: number; // >= 0
  decay_ms: number; // >= 0
  gain: number; // 0..1
}

export interface StudioConfig {
  companionName: string;
  intent: StudioIntent;
  theme: StudioTheme;
  pulse: StudioPulse;
  sound: StudioSound;
  motionSpeed: number; // 0.25 .. 2 — preview animation speed multiplier
  soundEnabled: boolean;
  vibrationEnabled: boolean;
  reducedMotion: boolean;
}

export interface WeaverSignatureV1 {
  algorithm: 'weaver-sig/v1';
  params: { intent: StudioIntent; seed: string; personalization_version: number };
  digest: string; // hex, SHA-256 of the canonical payload (adapter-side)
  derived: { pulse: StudioPulse; sound: StudioSound; theme: StudioTheme };
  test_vector_version: number; // 0 until Wave 2 vectors are ingested
}

export const SAFE_DEFAULTS: StudioConfig = {
  companionName: 'Companion',
  intent: 'neutral',
  theme: { accent: '#7c6ef6', surface: '#0b0c0e', text: '#eaecf0' },
  pulse: { rate: 0.5, intensity: 0.6, color: '#7c6ef6' },
  sound: {
    oscillator: 'sine',
    frequency_hz: 220,
    duration_ms: 600,
    attack_ms: 50,
    decay_ms: 300,
    gain: 0.25,
  },
  motionSpeed: 1,
  soundEnabled: true,
  vibrationEnabled: false,
  reducedMotion: false,
};

// Intent presets track the contract's intent × parameter mapping
// (SHARED_CORE_CONTRACTS.md §5.2). Geometrically identical for free and
// premium — distinction is an entitlement badge/gate concern, never here.
export const PRESETS: Record<
  StudioIntent,
  Omit<
    Partial<StudioConfig>,
    | 'companionName'
    | 'motionSpeed'
    | 'soundEnabled'
    | 'vibrationEnabled'
    | 'reducedMotion'
  >
> = {
  calm: {
    intent: 'calm',
    theme: { accent: '#7c6ef6', surface: '#0b0c0e', text: '#eaecf0' },
    pulse: { rate: 0.3, intensity: 0.4, color: '#7c6ef6' },
    sound: {
      oscillator: 'sine',
      frequency_hz: 220,
      duration_ms: 600,
      attack_ms: 50,
      decay_ms: 300,
      gain: 0.25,
    },
  },
  focus: {
    intent: 'focus',
    theme: { accent: '#7c6ef6', surface: '#0b0c0e', text: '#eaecf0' },
    pulse: { rate: 0.5, intensity: 0.5, color: '#7c6ef6' },
    sound: {
      oscillator: 'sine',
      frequency_hz: 440,
      duration_ms: 600,
      attack_ms: 50,
      decay_ms: 300,
      gain: 0.3,
    },
  },
  alert: {
    intent: 'alert',
    theme: { accent: '#7c6ef6', surface: '#0b0c0e', text: '#eaecf0' },
    pulse: { rate: 0.9, intensity: 0.9, color: '#7c6ef6' },
    sound: {
      oscillator: 'square',
      frequency_hz: 880,
      duration_ms: 400,
      attack_ms: 20,
      decay_ms: 200,
      gain: 0.45,
    },
  },
  playful: {
    intent: 'playful',
    theme: { accent: '#7c6ef6', surface: '#0b0c0e', text: '#eaecf0' },
    pulse: { rate: 0.6, intensity: 0.7, color: '#7c6ef6' },
    sound: {
      oscillator: 'sawtooth',
      frequency_hz: 600,
      duration_ms: 500,
      attack_ms: 30,
      decay_ms: 250,
      gain: 0.35,
    },
  },
  neutral: {
    intent: 'neutral',
    theme: { accent: '#7c6ef6', surface: '#0b0c0e', text: '#eaecf0' },
    pulse: { rate: 0.5, intensity: 0.5, color: '#7c6ef6' },
    sound: {
      oscillator: 'sine',
      frequency_hz: 330,
      duration_ms: 600,
      attack_ms: 50,
      decay_ms: 300,
      gain: 0.25,
    },
  },
};

export function applyPreset(config: StudioConfig, intent: StudioIntent): StudioConfig {
  return { ...config, ...PRESETS[intent] };
}

export function newSeed(): string {
  if (typeof crypto === 'object' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return Array.from({ length: 16 }, () =>
    '0123456789abcdef'[Math.floor(Math.random() * 16)],
  ).join('');
}

// Canonical JSON: stable key ordering at every nesting level, UTF-8 safe.
// Required so the signature verifies across platforms/versions.
function canonical(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return '[' + value.map(canonical).join(',') + ']';
  }
  const record = value as Record<string, unknown>;
  return (
    '{' +
    Object.keys(record)
      .sort()
      .map((key) => JSON.stringify(key) + ':' + canonical(record[key]))
      .join(',') +
    '}'
  );
}

export function canonicalPayload(config: StudioConfig, seed: string): string {
  return canonical({
    companion_name: config.companionName,
    intent: config.intent,
    personalization_version: 1,
    pulse: config.pulse,
    seed,
    sound: config.sound,
    theme: config.theme,
  });
}

export async function signStudioConfig(
  config: StudioConfig,
  seed: string,
): Promise<WeaverSignatureV1> {
  const payload = canonicalPayload(config, seed);
  const digestBytes = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(payload),
  );
  const digest = Array.from(new Uint8Array(digestBytes))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  return {
    algorithm: 'weaver-sig/v1',
    params: { intent: config.intent, seed, personalization_version: 1 },
    digest,
    derived: { pulse: config.pulse, sound: config.sound, theme: config.theme },
    test_vector_version: 0,
  };
}
