'use client';

import { useEffect, useState } from 'react';

export const tones = ['Copper', 'Violet', 'Ice', 'Sage', 'Rose'] as const;
type Tone = typeof tones[number];
const key = 'weaver:public-tone:v1';

// A tab-local design preview. Do not read or write the signed-in Studio profile.
export function usePreviewTone() {
  const [tone, setTone] = useState<Tone>('Copper');
  useEffect(() => {
    function restore() {
      try {
        const choice = sessionStorage.getItem(key);
        setTone(tones.find(name => name === choice) ?? 'Copper');
      } catch { /* Storage can be disabled. The controls still work in memory. */ }
    }
    restore();
    window.addEventListener('pageshow', restore);
    return () => window.removeEventListener('pageshow', restore);
  }, []);
  function choose(next: Tone) {
    setTone(next);
    try { sessionStorage.setItem(key, next); } catch { /* Optional preference. */ }
  }
  return [tone, choose] as const;
}

export function Signature() {
  return (
    <svg width="35" height="35" viewBox="0 0 40 40" fill="none" aria-hidden="true">
      {[0, 45, 90, 135].map(angle => (
        <ellipse key={angle} cx="20" cy="20" rx="11" ry="18" stroke="currentColor"
          strokeWidth="1.35" transform={`rotate(${angle} 20 20)`} />
      ))}
    </svg>
  );
}
