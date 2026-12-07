'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

/** Dynamic viewport height for iOS Safari (address bar show/hide). */
export function useViewportHeight() {
  const [dvh, setDvh] = useState(() =>
    typeof window === 'undefined' ? '100vh' : `${window.innerHeight}px`
  );
  useEffect(() => {
    const set = () => setDvh(`${window.innerHeight}px`);
    window.addEventListener('resize', set);
    return () => window.removeEventListener('resize', set);
  }, []);
  return dvh;
}

/** Installed PWA / standalone display mode. */
export function useStandalone() {
  const [standalone, setStandalone] = useState(() => {
    if (typeof window === 'undefined') return false;
    const nav = window.navigator as Navigator & { standalone?: boolean };
    return (
      !!nav.standalone || window.matchMedia('(display-mode: standalone)').matches
    );
  });
  useEffect(() => {
    const mq = window.matchMedia('(display-mode: standalone)');
    const h = (e: MediaQueryListEvent) => setStandalone(e.matches);
    mq.addEventListener('change', h);
    return () => mq.removeEventListener('change', h);
  }, []);
  return standalone;
}

/** prefers-reduced-motion media query, re-rendered on change. */
export function useReducedMotion() {
  const [rm, setRm] = useState(() => {
    if (typeof window === 'undefined') return false;
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  });
  useEffect(() => {
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const h = (e: MediaQueryListEvent) => setRm(e.matches);
    mq.addEventListener('change', h);
    return () => mq.removeEventListener('change', h);
  }, []);
  return rm;
}

/** Online/offline state for graceful offline banner. */
export function useOnline() {
  const [online, setOnline] = useState(
    typeof navigator === 'undefined' ? true : navigator.onLine
  );
  useEffect(() => {
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    return () => {
      window.removeEventListener('online', on);
      window.removeEventListener('offline', off);
    };
  }, []);
  return online;
}

/**
 * Pointer event deduplication + touch cancellation.
 * Tracks the last event time per pointerId; returns true if the same pointer
 * fired again within `windowMs` (duplicate). `clear` drops a pointer on
 * pointerup/pointercancel so a fresh gesture can start.
 */
export function usePointerDedup(opts: { windowMs?: number } = {}) {
  const { windowMs = 150 } = opts;
  const seen = useRef<Map<number, number>>(new Map());
  const isDuplicate = useCallback((pointerId: number, time: number) => {
    const last = seen.current.get(pointerId);
    if (last !== undefined && time - last < windowMs) return true;
    seen.current.set(pointerId, time);
    return false;
  }, [windowMs]);
  const clear = useCallback((pointerId: number) => {
    seen.current.delete(pointerId);
  }, []);
  return { isDuplicate, clear };
}
