/**
 * Weaver Studio — explicit sound preview.
 *
 * Web Audio API lives in the client adapter (packages/weaver-core is
 * prohibited from touching browser audio). Procedural parameters flow
 * from StudioConfig.sound; nothing is synthesized without an explicit
 * user gesture, and a disabled sound flag short-circuits silently.
 */

export interface PlayableSound {
  oscillator: OscillatorType;
  frequency_hz: number;
  duration_ms: number;
  attack_ms: number;
  decay_ms: number;
  gain: number;
}

export function playSound(sound: PlayableSound, enabled: boolean): void {
  if (!enabled || typeof window === 'undefined' || !window.AudioContext) {
    return;
  }
  let ctx: AudioContext | null = null;
  try {
    const AudioCtor = (window as unknown as { AudioContext?: new () => AudioContext })
      .AudioContext;
    if (!AudioCtor) return;
    ctx = new AudioCtor();
    const now = ctx.currentTime;
    const attack = sound.attack_ms / 1000;
    const decay = sound.decay_ms / 1000;
    const duration = sound.duration_ms / 1000;

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = sound.oscillator;
    osc.frequency.value = Math.max(1, sound.frequency_hz);

    gain.gain.setValueAtTime(0, now);
    gain.gain.linearRampToValueAtTime(sound.gain, now + attack);
    gain.gain.exponentialRampToValueAtTime(
      0.0001,
      now + attack + duration + decay,
    );

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + attack + duration + decay + 0.05);

    const stopAt = now + attack + duration + decay + 0.2;
    osc.onended = () => {
      try {
        ctx?.close();
      } catch {
        /* closed already or unsupported — ignore */
      }
    };
    setTimeout(() => ctx?.close(), stopAt * 1000 + 100);
  } catch {
    /* Audio output unavailable or blocked by policy — preview silently fails. */
    try {
      ctx?.close();
    } catch {
      /* ignore */
    }
  }
}
