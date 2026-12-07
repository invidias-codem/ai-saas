/**
 * WEX-PWA-01 Track B B4 — Web Audio procedural sound renderer.
 *
 * Guarantees:
 * - Deterministic synthesis: identical SoundParams => identical oscillator,
 *   frequency, envelope timing, and gain. No randomness, no entropy.
 * - Bounded duration, conservative amplitude (gain clamped to 0.1),
 *   smooth linear attack + exponential release envelopes.
 * - Web Audio API only: OscillatorNode + GainNode. No microphone, no
 *   getUserMedia, no external audio-generation API, no <audio> src.
 * - No autoplay: the AudioContext is created/resumed only in init(), which
 *   the caller must invoke from a user gesture (click/tap/key). Nothing
 *   runs at import time.
 * - Rate limiting: sounds closer than RATE_LIMIT_MS are dropped.
 * - AudioContext lifecycle: suspend on hide, resume on show, close on destroy.
 */

import type { SoundParams } from './types';

const MAX_DURATION_MS = 2000; // hard upper bound on any synthesized sound
const MAX_GAIN = 0.1; // conservative amplitude ceiling
const MIN_FREQUENCY_HZ = 60;
const MAX_FREQUENCY_HZ = 1200;
const RATE_LIMIT_MS = 250; // minimum gap between two rendered sounds
const RELEASE_TARGET = 0.0001; // exponential release asymptote (near silence)

interface AudioContextWindow extends Window {
  AudioContext?: typeof AudioContext;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

function getAudioContextCtor(): typeof AudioContext | undefined {
  return typeof window !== 'undefined' ? (window as AudioContextWindow).AudioContext : undefined;
}

export class WebAudioSoundRenderer {
  private ctx?: AudioContext;
  private initialized = false;
  private enabled = true;
  private lastPlayTime = 0;
  private pending = new Set<() => void>();

  static isAvailable(): boolean {
    return getAudioContextCtor() !== undefined;
  }

  async init(): Promise<void> {
    const Ctor = getAudioContextCtor();
    if (!Ctor) return;
    if (this.ctx) {
      await this.ctx.resume();
      this.initialized = true;
      return;
    }
    this.ctx = new Ctor();
    if (this.ctx.state === 'suspended') {
      await this.ctx.resume();
    }
    this.initialized = true;
    this.bindLifecycle();
  }

  private bindLifecycle(): void {
    if (typeof document === 'undefined') return;
    const onHide = () => this.ctx?.suspend();
    const onShow = () => this.ctx?.resume();
    document.addEventListener('visibilitychange', onHide, { passive: true });
    document.addEventListener('visibilitychange', onShow, { passive: true });
    this.pending.add(() => {
      document.removeEventListener('visibilitychange', onHide);
      document.removeEventListener('visibilitychange', onShow);
    });
  }

  /**
   * Render one procedural sound. Returns without synthesizing when disabled,
   * uninitialized, or rate-limited.
   */
  async play(params: SoundParams): Promise<void> {
    if (!this.enabled || !this.initialized || !this.ctx) return;
    const now = Date.now();
    if (now - this.lastPlayTime < RATE_LIMIT_MS) return; // rate limited: drop
    this.lastPlayTime = now;
    this.render(params);
  }

  private render(params: SoundParams): void {
    const ctx = this.ctx!;
    const now = ctx.currentTime;

    const durationMs = clamp(Number(params.duration_ms), 0, MAX_DURATION_MS);
    const attackMs = clamp(Number(params.attack_ms), 0, Math.min(150, durationMs / 2));
    const gain = clamp(Number(params.gain), 0, MAX_GAIN);
    const frequencyHz = clamp(Number(params.frequency_hz), MIN_FREQUENCY_HZ, MAX_FREQUENCY_HZ);

    const t0 = now;
    const tAttack = t0 + attackMs / 1000;
    const tEnd = t0 + durationMs / 1000;

    const gainNode = ctx.createGain();
    const osc = ctx.createOscillator();

    osc.type = params.oscillator;
    osc.frequency.setValueAtTime(frequencyHz, t0);

    // Smooth attack (linear ramp) then smooth release (exponential to near-silence).
    gainNode.gain.setValueAtTime(0, t0);
    gainNode.gain.linearRampToValueAtTime(gain, tAttack);
    gainNode.gain.exponentialRampToValueAtTime(RELEASE_TARGET, tEnd);
    gainNode.gain.setValueAtTime(0, tEnd + 0.05);

    osc.connect(gainNode);
    gainNode.connect(ctx.destination);

    osc.start(t0);
    osc.stop(tEnd + 0.1);

    const cleanup = () => {
      try { osc.disconnect(); } catch {}
      try { gainNode.disconnect(); } catch {}
      this.pending.delete(cleanup);
    };
    osc.onended = cleanup;
    this.pending.add(cleanup);
  }

  setSoundEnabled(enabled: boolean): void {
    this.enabled = enabled;
  }

  /** Suspends the context (page hidden) / resumes it (page shown). Handled automatically by init() lifecycle. */
  suspend(): void {
    this.ctx?.suspend();
  }

  async resume(): Promise<void> {
    await this.ctx?.resume();
  }

  /** Release the AudioContext and stop all in-flight sounds. */
  destroy(): void {
    for (const cleanup of this.pending) cleanup();
    this.pending.clear();
    this.initialized = false;
    if (this.ctx) {
      this.ctx.close().catch(() => {
        // context already closed or silent failure: nothing to do
      });
      this.ctx = undefined;
    }
  }
}
