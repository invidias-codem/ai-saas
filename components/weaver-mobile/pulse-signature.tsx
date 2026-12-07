'use client';

import { useCallback, useEffect, useState } from 'react';

/**
 * PulseSignature — Weaver distinctive pulse-based identity (SIGNATURE_ENGINE_SPEC.md §5).
 *
 * Renders a single SVG pulse ring, geometrically identical for free and premium
 * variants (premium distinction is an entitlement badge + plan gate upstream,
 * never a separate palette). state drives idle loop / active / peak / off.
 * reducedMotion prop overrides the OS media query; otherwise reads
 * matchMedia('(prefers-reduced-motion: reduce)') and re-renders on change.
 */
export type PulseVariant = 'primary' | 'premium';
export type PulseSize = 'sm' | 'md' | 'lg' | 'xl';
export type PulseState = 'idle' | 'active' | 'peak' | 'off';

export interface PulseSignatureProps {
  variant?: PulseVariant;
  size?: PulseSize;
  intent?: string;
  state?: PulseState;
  reducedMotion?: boolean;
  className?: string;
  'aria-label'?: string;
}

const SIZE_STYLE: Record<PulseSize, string> = {
  sm: 'var(--wex-pulse-size-sm)',
  md: 'var(--wex-pulse-size-md)',
  lg: 'var(--wex-pulse-size-lg)',
  xl: 'var(--wex-pulse-size-xl)',
};

export function PulseSignature({
  variant = 'primary',
  size = 'md',
  intent = 'neutral',
  state = 'idle',
  reducedMotion: propRm,
  className,
  'aria-label': ariaLabel,
}: PulseSignatureProps) {
  const [rm, setRm] = useState(() => {
    if (typeof window === 'undefined') return false;
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  });
  const reducedMotion = propRm ?? rm;
  const [pulseState, setPulseState] = useState<PulseState>(
    state === 'off' ? 'off' : 'idle'
  );

  useEffect(() => {
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const h = (e: MediaQueryListEvent) => setRm(e.matches);
    mq.addEventListener('change', h);
    return () => mq.removeEventListener('change', h);
  }, []);

  // Active/peak are one-shot interaction states: return to idle after the window.
  useEffect(() => {
    if (pulseState === 'off' || pulseState === 'idle') return;
    const ms = pulseState === 'peak' ? 200 : 300;
    const t = setTimeout(() => setPulseState('idle'), ms);
    return () => clearTimeout(t);
  }, [pulseState]);

  /** Trigger the active pulse from a tap / interaction. */
  const pulse = useCallback(() => {
    if (reducedMotion) return;
    setPulseState('active');
  }, [reducedMotion]);

  const label = ariaLabel ?? `Weaver pulse — ${intent}`;
  const sizeCss = SIZE_STYLE[size];
  const isIdleLoop = pulseState === 'idle' && !reducedMotion;

  return (
    <div
      className={[className, 'wex-pulse-sig-wrap'].filter(Boolean).join(' ')}
      style={{ width: sizeCss, height: sizeCss }}
    >
      <svg
        className={[
          'wex-pulse-sig',
          `wex-pulse-sig--${size}`,
          isIdleLoop ? 'wex-pulse--animate' : '',
          pulseState === 'active' ? 'wex-pulse--active' : '',
          pulseState === 'peak' ? 'wex-pulse--peak' : '',
          reducedMotion ? 'wex-reduced-motion-off' : '',
        ]
          .filter(Boolean)
          .join(' ')}
        role="presentation"
        aria-hidden="true"
        width={sizeCss}
        height={sizeCss}
        viewBox="0 0 48 48"
        onClick={pulse}
      >
        <circle
          cx="24"
          cy="24"
          r="20"
          fill="none"
          stroke="var(--wex-pulse)"
          strokeWidth="var(--wex-pulse-border-width)"
          strokeLinecap="round"
          pointerEvents="none"
        />
      </svg>
      <span className="wex-sr-only">{label}</span>
    </div>
  );
}
