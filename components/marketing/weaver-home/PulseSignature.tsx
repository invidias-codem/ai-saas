'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { cn } from '@/lib/utils';

export type PulseVariant = 'primary' | 'premium';
export type PulseSize = 'sm' | 'md' | 'lg' | 'xl';

const SIZE_CSS_VAR: Record<PulseSize, string> = {
  sm: 'var(--wex-pulse-size-sm)',
  md: 'var(--wex-pulse-size-md)',
  lg: 'var(--wex-pulse-size-lg)',
  xl: 'var(--wex-pulse-size-xl)',
};

interface PulseSignatureProps {
  /** Free and premium variants are geometrically identical; the value keeps the
   *  entitlement boundary explicit at the call site (gate checked upstream). */
  variant?: PulseVariant;
  size?: PulseSize;
  intent: string;
  /** Interaction-triggered: plays one non-looping active pulse (<= 300ms),
   *  then returns to the idle loop. */
  active?: boolean;
  onPress?: (ev: React.PointerEvent) => void;
  reducedMotion?: boolean;
}

/* Weaver pulse signature — the single pulse mark reused across every surface.
 * The SVG ring is presentational (role="presentation", aria-hidden); the mark
 * is identified by an accessible name built from `intent`. Variant changes
 * nothing visually: free and premium are geometrically identical, tier
 * distinction is an entitlement badge + plan gate only. When `onPress` is
 * given the mark itself is the interactive control (button role, pointer +
 * Enter/Space activation, >= 44px touch target via the `xl`/`lg` sizes).
 */
export function PulseSignature({
  variant = 'primary',
  size = 'md',
  intent = 'Weaver pulse',
  active = false,
  onPress,
  reducedMotion,
}: PulseSignatureProps) {
  const prefersReduced =
    typeof matchMedia !== 'undefined' &&
    matchMedia('(prefers-reduced-motion: reduce)').matches;
  const off = reducedMotion ?? prefersReduced;
  const interactive = Boolean(onPress);
  const [playing, setPlaying] = useState(false);
  const activeRef = useRef(false);
  const pulseRef = useRef<HTMLDivElement>(null);

  // One non-looping active pulse (<= 300ms), then return to idle.
  useEffect(() => {
    if (off || !active || activeRef.current) return;
    activeRef.current = true;
    setPlaying(true);
    const handle = setTimeout(() => {
      setPlaying(false);
      activeRef.current = false;
    }, 300);
    return () => clearTimeout(handle);
  }, [active, off]);

  const handlePress = useCallback((ev: React.PointerEvent) => {
    if (off) {
      onPress?.(ev);
      return;
    }
    setPlaying(true);
    onPress?.(ev);
    const handle = setTimeout(() => setPlaying(false), 300);
    return () => clearTimeout(handle);
  }, [off, onPress]);

  const handleKeyDown = useCallback(
    (ev: React.KeyboardEvent<HTMLDivElement>) => {
      if (!interactive) return;
      if (ev.key === 'Enter' || ev.key === ' ') {
        ev.preventDefault();
        if (onPress && pulseRef.current) {
          const rect = pulseRef.current.getBoundingClientRect();
          const synthetic = {
            clientX: rect.left + rect.width / 2,
            clientY: rect.top + rect.height / 2,
            currentTarget: pulseRef.current,
          } as unknown as React.PointerEvent;
          onPress(synthetic);
        }
      }
    },
    [interactive, onPress]
  );

  const sizeValue = SIZE_CSS_VAR[size];
  const state = playing ? 'active' : 'idle';

  return (
    <div
      ref={pulseRef}
      className={cn(
        'wex-pulse',
        off ? undefined : playing ? 'wex-pulse--active' : 'wex-pulse--animate'
      )}
      style={{ width: sizeValue, height: sizeValue }}
      role={interactive ? 'button' : undefined}
      tabIndex={interactive ? 0 : undefined}
      aria-label={`Weaver pulse — ${intent} — ${state}`}
      onPointerDown={handlePress}
      onKeyDown={handleKeyDown}
    >
      <svg
        role="presentation"
        aria-hidden="true"
        className="wex-pulse-svg"
        viewBox="0 0 100 100"
        style={{ width: '100%', height: '100%' }}
      >
        <circle
          className="wex-pulse-ring"
          cx="50"
          cy="50"
          r="48"
          stroke="var(--wex-pulse-color)"
          strokeWidth="var(--wex-pulse-border-width)"
          fill="none"
        />
      </svg>
    </div>
  );
}
