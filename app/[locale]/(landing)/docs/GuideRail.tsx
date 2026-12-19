'use client';

import { useEffect, useRef, useState } from 'react';
import s from './docs.module.css';

type Section = { id: string; title: string };

export function GuideRail({ items, label }: { items: Section[]; label: string }) {
  const [active, setActive] = useState(items[0]?.id);
  const rail = useRef<HTMLElement>(null);

  useEffect(() => {
    const sections = items.map(({ id }) => document.getElementById(id));
    let frame = 0;
    const measure = () => {
      frame = 0;
      let current = items[0]?.id;
      for (const section of sections) {
        if (section && section.getBoundingClientRect().top <= 185) current = section.id;
      }
      setActive(current);
    };
    const schedule = () => { if (!frame) frame = requestAnimationFrame(measure); };
    measure();
    window.addEventListener('scroll', schedule, { passive: true });
    window.addEventListener('resize', schedule);
    return () => {
      window.removeEventListener('scroll', schedule);
      window.removeEventListener('resize', schedule);
      cancelAnimationFrame(frame);
    };
  }, [items]);

  useEffect(() => {
    const node = rail.current;
    const link = node?.querySelector<HTMLElement>('[aria-current]');
    if (!node || !link) return;
    if (node.scrollWidth > node.clientWidth) {
      node.scrollLeft = link.offsetLeft - (node.clientWidth - link.offsetWidth) / 2;
    } else if (link.offsetTop < node.scrollTop || link.offsetTop + link.clientHeight > node.scrollTop + node.clientHeight) {
      node.scrollTop = link.offsetTop - node.clientHeight / 2;
    }
  }, [active]);

  return (
    <nav ref={rail} className={s.rail} aria-label={label}>
      {items.map(({ id, title }) => (
        <a key={id} href={'#' + id} aria-current={active === id ? 'location' : undefined}>{title}</a>
      ))}
    </nav>
  );
}
