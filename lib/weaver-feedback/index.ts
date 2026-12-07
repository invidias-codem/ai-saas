/**
 * WEX-PWA-01 Track B B4 — web feedback adapter.
 *
 * Composes the Web Audio procedural sound renderer (web-audio.ts) and the
 * Web Vibration API behind the shared FeedbackAdapter interface (types.ts),
 * so a future native adapter can swap in behind the same contract.
 *
 * Graceful degradation:
 * - AudioContext unavailable => capabilities.audio = false, play() degrades to haptics only
 * - navigator.vibrate unavailable (e.g. iOS Safari) => capabilities.haptics = false;
 *   no custom/Safari haptic workarounds and no claim of iPhone physical haptics
 * - sound or haptics opted out => no-op; nothing plays, nothing vibrates
 * - never autoplay: AudioContext acquired only through gesture-gated init()
 */

import type {
  FeedbackAdapter,
  FeedbackCapabilities,
  FeedbackKind,
  FeedbackOptions,
  SoundParams,
} from './types';
import { WebAudioSoundRenderer } from './web-audio';

interface NavigatorWithVibrate {
  vibrate: (pattern: number | number[]) => boolean;
}

export interface WebFeedbackAdapterOptions {
  soundEnabled?: boolean;
  hapticsEnabled?: boolean;
}

function hapticsSupported(): boolean {
  return typeof navigator !== 'undefined' && typeof (navigator as NavigatorWithVibrate).vibrate === 'function';
}

function createWebFeedbackAdapter(opts: WebFeedbackAdapterOptions = {}): FeedbackAdapter {
  let soundEnabled = opts.soundEnabled ?? true;
  let hapticsEnabled = opts.hapticsEnabled ?? true;

  const renderer = new WebAudioSoundRenderer();
  const capabilities: FeedbackCapabilities = {
    audio: WebAudioSoundRenderer.isAvailable(),
    haptics: hapticsSupported(),
  };

  function vibrate(pattern: number | number[]): void {
    // iOS Safari has no navigator.vibrate: feature detection returns false and
    // this is a no-op. No undocumented Safari haptic workarounds.
    if (!hapticsEnabled || !capabilities.haptics) return;
    navigator.vibrate(pattern);
  }

  return {
    capabilities,
    get soundEnabled(): boolean {
      return soundEnabled;
    },
    get hapticsEnabled(): boolean {
      return hapticsEnabled;
    },
    async init(): Promise<void> {
      await renderer.init();
    },
    async play(options: FeedbackOptions = {}): Promise<void> {
      if (options.sound && soundEnabled) {
        await renderer.play(options.sound);
      }
      if (options.haptics !== undefined) {
        vibrate(options.haptics);
      }
    },
    vibrate(pattern: number | number[]): void {
      vibrate(pattern);
    },
    setSoundEnabled(enabled: boolean): void {
      soundEnabled = enabled;
    },
    setHapticsEnabled(enabled: boolean): void {
      hapticsEnabled = enabled;
    },
    destroy(): void {
      renderer.destroy();
      // Cancel any in-flight vibration where supported.
      if (capabilities.haptics) (navigator as NavigatorWithVibrate).vibrate([]);
    },
  };
}

export { WebAudioSoundRenderer } from './web-audio';
export type { FeedbackAdapter, FeedbackCapabilities, FeedbackOptions, SoundParams, FeedbackKind };
export { createWebFeedbackAdapter };
