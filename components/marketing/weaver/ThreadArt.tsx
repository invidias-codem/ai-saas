'use client';

import { useEffect, useRef } from 'react';
import { curve, origin, strand, strandCount, type Destination } from './thread';

const indices = Array.from({ length: strandCount }, (_, index) => index);
const starts = indices.map(origin);

export function ThreadArt({ page }: { page: Destination }) {
  const group = useRef<SVGGElement>(null);
  useEffect(() => {
    const media = window.matchMedia('(prefers-reduced-motion: reduce)');
    const paths = Array.from(group.current!.children);
    const ends = indices.map(i => strand(page, i));
    let frame = 0;
    const begin = performance.now();
    function finish() {
      cancelAnimationFrame(frame);
      paths.forEach((path, i) => path.setAttribute('d', curve(ends[i])));
    }
    function draw(now: number) {
      if (media.matches || now - begin >= 1450) return finish();
      paths.forEach((path, i) => {
        const t = Math.min(1, Math.max(0, (now - begin - i * 9) / 1160));
        const blend = t * t * (3 - 2 * t);
        const points = starts[i].map((from, j) => from + (ends[i][j] - from) * blend);
        path.setAttribute('d', curve(points));
      });
      frame = requestAnimationFrame(draw);
    }
    if (!media.matches) {
      draw(begin);
      media.addEventListener('change', finish);
    }
    return () => {
      cancelAnimationFrame(frame);
      media.removeEventListener('change', finish);
    };
  }, [page]);

  return (
    <svg className="wv-art" viewBox="-240 -184 480 368" fill="none" aria-hidden="true">
      <g ref={group}>
        {indices.map(i => (
          <path key={i} d={curve(strand(page, i))} stroke={i % 7 === 0 ? '#fffbf2' : 'currentColor'}
            strokeWidth={i % 7 === 0 ? 1.35 : 1.05} opacity={i % 7 === 0 ? .94 : .75} />
        ))}
      </g>
      <path d="M0 -12 Q1 -1 12 0 Q1 1 0 12 Q-1 1 -12 0 Q-1 -1 0 -12Z" fill="#fffaf2" />
    </svg>
  );
}
