import { useEffect, useRef, useState } from 'react';

export function useSound() {
  const [enabled, setEnabled] = useState(false);
  const [unavailable, setUnavailable] = useState(false);
  const context = useRef<AudioContext | null>(null);

  function stop() {
    void context.current?.close().catch(() => {});
    context.current = null;
  }
  useEffect(() => stop, []);

  function play(index: number, active = enabled) {
    if (!active) return;
    try {
      const audio = context.current ??= new AudioContext();
      if (audio.state === 'suspended') {
        void audio.resume().catch(() => {
          if (audio === context.current) setUnavailable(true);
        });
      }
      const tone = audio.createOscillator();
      const gain = audio.createGain();
      const now = audio.currentTime;
      tone.frequency.value = [261.63, 293.66, 329.63, 392, 440][index];
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.exponentialRampToValueAtTime(0.09, now + 0.03);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 1);
      tone.connect(gain).connect(audio.destination);
      tone.start();
      tone.stop(now + 1.1);
    } catch {
      stop();
      setUnavailable(true);
    }
  }

  function toggle(preview = true) {
    if (enabled) stop();
    else if (preview) play(2, true);
    setEnabled(!enabled);
  }
  const label = unavailable ? 'Sound unavailable' : enabled ? 'Mute sound' : 'Enable sound';
  return { enabled: enabled && !unavailable, unavailable, play, toggle, label };
}
