/**
 * WEX-PWA-01 Track B B4 — shared feedback adapter interface.
 *
 * Platform boundary (SHARED_CORE_CONTRACTS.md §10): core owns deterministic
 * parameters; adapters own platform effects. This interface is the adapter
 * contract. A future native adapter (AVAudioEngine / CoreHaptics or
 * platform equivalents, invoked only through qualified native APIs)
 * implements this same interface; this package ships the web implementation.
 *
 * Sound parameter shape mirrors packages/weaver-core/src/index.ts
 * `DerivedSoundParams` (contract §6): oscillator, frequency_hz, duration_ms,
 * attack_ms, decay_ms, gain. Core is declarations-only until Wave 2 (B2/B3)
 * and @lattice-os/weaver-core is not linked in this workspace, so the shape
 * is mirrored here and can be replaced by a direct import once B2 lands.
 * No platform API is touched in this file.
 */

export type FeedbackKind = 'pulse' | 'confirm' | 'alert' | 'ambient' | 'tick';

export interface SoundParams {
  oscillator: 'sine' | 'square' | 'sawtooth' | 'triangle';
  frequency_hz: number; // Hz, > 0
  duration_ms: number; // >= 0, adapter-bounded
  attack_ms: number; // gain ramp-up, >= 0
  decay_ms: number; // gain sustain shape, >= 0
  gain: number; // 0..1
}

export interface FeedbackOptions {
  kind?: FeedbackKind;
  sound?: SoundParams; // procedural sound rendered by the audio adapter
  haptics?: number | number[]; // vibration pattern in ms (Vibration API)
}

export interface FeedbackCapabilities {
  audio: boolean; // AudioContext available on this platform
  haptics: boolean; // navigator.vibrate available on this platform
}

export interface FeedbackAdapter {
  readonly capabilities: FeedbackCapabilities;
  readonly soundEnabled: boolean;
  readonly hapticsEnabled: boolean;
  /**
   * User-gesture-gated: acquires/resumes the AudioContext.
   * Call only from a click/tap/key handler — never on page load (no autoplay).
   */
  init(): Promise<void>;
  /** Renders sound and/or haptics for one interaction. No-ops when disabled, uninitialized, or rate-limited. */
  play(options?: FeedbackOptions): Promise<void>;
  vibrate(pattern: number | number[]): void;
  setSoundEnabled(enabled: boolean): void;
  setHapticsEnabled(enabled: boolean): void;
  destroy(): void;
}
