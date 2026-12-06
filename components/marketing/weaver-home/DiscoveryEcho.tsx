'use client';

import { useCallback, useState } from 'react';
import { PulseSignature } from './PulseSignature';

interface EchoReading {
  bearing: number; // degrees, 0-359, deterministic from tap offset
  strength: number; // 0-100
  phase: 'locked' | 'open';
}

export function DiscoveryEcho() {
  const [reading, setReading] = useState<EchoReading | null>(null);
  const [ripple, setRipple] = useState(0);

  const onPulsePress = useCallback((ev: React.PointerEvent) => {
    const rect = ev.currentTarget.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const dx = ev.clientX - cx;
    const dy = ev.clientY - cy;
    const radius = Math.max(rect.width, rect.height) / 2 || 1;
    // Fully procedural: bearing and strength are pure functions of the tap.
    const bearing = ((Math.atan2(dy, dx) * 180) / Math.PI + 360) % 360;
    const strength = Math.round(
      Math.min(100, Math.max(0, (Math.hypot(dx, dy) / radius) * 100))
    );
    setReading({ bearing, strength, phase: strength <= 90 ? 'locked' : 'open' });
    setRipple((key) => key + 1);
  }, []);

  return (
    <section className="wex-discovery" aria-labelledby="discovery-title">
      <div className="wex-eyebrow">Direct discovery</div>
      <h2 id="discovery-title">Tap the pulse. It answers.</h2>
      <p className="wex-lead">
        Deterministic signal echo: bearing and strength are computed
        procedurally from where you tap the pulse. No model, no inference, no
        network call.
      </p>
      <div className="wex-pulse-field">
        <PulseSignature
          size="lg"
          intent="Weaver discovery pulse — tap for a deterministic echo"
          onPress={onPulsePress}
        />
        {ripple > 0 && <div className="wex-ripple" data-key={ripple} />}
      </div>
      {reading && (
        <div className="wex-readout" aria-live="polite" aria-atomic="true">
          <span className="wex-readout-kind">Echo received</span>
          <span>
            bearing {reading.bearing}\u00B0 &middot; strength{' '}
            {reading.strength}% &middot; phase {reading.phase}
          </span>
        </div>
      )}
      <button
        type="button"
        className="wex-button wex-button--ghost wex-focus"
        onClick={() => {
          setReading(null);
          setRipple(0);
        }}
      >
        Clear echo
      </button>
    </section>
  );
}
