'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { ArrowDown, ArrowRight, ArrowUpRight, Check, ChevronDown, Pause, Play } from 'lucide-react';
import { colors, defaults } from '@/components/weaver-genesis/model';
import { mountPulse } from '@/components/weaver-genesis/renderer';
import { ChatDemo } from './ChatDemo';
import s from './weaver-home.module.css';

const tones = ['Copper', 'Violet', 'Ice', 'Sage', 'Rose'] as const;
type Tone = typeof tones[number];

function Signature() {
  return (
    <svg width="35" height="35" viewBox="0 0 40 40" fill="none" aria-hidden="true">
      {[0, 45, 90, 135].map(angle => (
        <ellipse key={angle} cx="20" cy="20" rx="11" ry="18" stroke="currentColor"
          strokeWidth="1.35" transform={`rotate(${angle} 20 20)`} />
      ))}
    </svg>
  );
}

function Ring() {
  const canvas = useRef<HTMLCanvasElement>(null);
  const instance = useRef<ReturnType<typeof mountPulse>>(null);
  const [tone, setTone] = useState<Tone>('Copper');
  const [paused, setPaused] = useState(false);
  const [visible, setVisible] = useState(true);
  const [hasCanvas, setHasCanvas] = useState(false);

  useEffect(() => {
    const node = canvas.current!;
    const pulse = mountPulse(node, { ...defaults, hue: colors.Copper });
    instance.current = pulse;
    setHasCanvas(Boolean(pulse));
    const observer = typeof IntersectionObserver === 'undefined' ? null :
      new IntersectionObserver(([entry]) => setVisible(entry.isIntersecting));
    observer?.observe(node);
    return () => {
      observer?.disconnect();
      pulse?.destroy();
      instance.current = null;
    };
  }, []);

  useEffect(() => {
    instance.current?.set({ ...defaults, hue: colors[tone], reduced: paused || !visible });
  }, [tone, paused, visible]);

  function choose(next: Tone) {
    setTone(next);
    instance.current?.react(.65);
  }

  return (
    <div className={s.instrument} role="group" aria-label="Preview Weaver’s appearance">
      <button className={s.ring} type="button" aria-label="Try the next ring color"
        onClick={() => choose(tones[(tones.indexOf(tone) + 1) % tones.length])}>
        <canvas ref={canvas} aria-hidden="true" />
        {!hasCanvas && <span className={s.fallback} style={{ color: `hsl(${colors[tone]} 90% 75%)` }} />}
        <svg aria-hidden="true" width="32" height="32" viewBox="0 0 32 32" fill="currentColor">
          <path d="M16 0C17.5 12 20 14.5 32 16C20 17.5 17.5 20 16 32C14.5 20 12 17.5 0 16C12 14.5 14.5 12 16 0Z" />
        </svg>
      </button>
      <div className={s.palette}>
        {tones.map(name => (
          <button key={name} type="button" title={name} aria-label={name} aria-pressed={tone === name}
            onClick={() => choose(name)}>
            <span style={{ background: `hsl(${colors[name]} 88% 76%)` }}>
              {tone === name && <Check size={14} strokeWidth={3} aria-hidden="true" />}
            </span>
          </button>
        ))}
        {hasCanvas && <button type="button" className={s.motion} onClick={() => setPaused(!paused)}
          aria-label={paused ? 'Resume animation' : 'Pause animation'}>
          {paused ? <Play size={16} /> : <Pause size={16} />}
        </button>}
      </div>
    </div>
  );
}

const details = [
  ['What can I do for free?', 'Explore guided prompts, adjust the color and motion of your ring in Studio, and keep notes and checklists on this device. The preview above resets when you reload.'],
  ['What changes with Premium?', 'In a Premium workspace, each new note starts a conversation with Weaver. You can return to recent conversations and pick up where you left off.'],
  ['What powers Weaver?', 'Lattice OS connects Weaver to the models and tools behind your work. The examples on this page are prewritten and use no generation credits.'],
];

export function WeaverHome({ locale }: { locale: string }) {
  const base = '/' + locale;
  const enter = <Link className={s.cta} href={base + '/dashboard'} prefetch={false}>
    Open Weaver <ArrowRight size={19} aria-hidden="true" />
  </Link>;
  return (
    <div className={s.home} id="top">
      <a href="#intro" className={s.skip}>Skip to content</a>
      <header className={s.header}>
        <a href="#top" className={s.brand}><Signature />Weaver</a>
        <nav aria-label="Main">
          <a href="#discover">Discover</a>
          <a href="#membership">Membership</a>
          <Link href={base + '/sovereign'}>Lattice OS <ArrowUpRight size={14} /></Link>
        </nav>
        <Link className={s.sign} href={base + '/sign-in'} prefetch={false}>Sign in <ArrowUpRight size={16} /></Link>
      </header>
      <main id="intro">
        <section className={s.hero} aria-labelledby="welcome">
          <div className={s.stage}>
            <div className={s.copy}>
              <p className={s.label}>Your personal AI workspace</p>
              <h1 id="welcome">Meet <em>Weaver.</em></h1>
              <p>Bring a question, a rough draft, or the start of an idea. Think it through and bring it to life in one conversation.</p>
              <div className={s.actions}>
                {enter}
                <a href="#discover">Watch the demo <ArrowDown size={16} /></a>
              </div>
            </div>
            <Ring />
          </div>
          <div className={s.horizon}>
            <Link href={base + '/sovereign'}>Powered by Lattice OS <ArrowUpRight size={14} /></Link>
            <a href="#membership">Membership <ChevronDown size={15} /></a>
          </div>
        </section>
        <ChatDemo />
        <section id="membership" className={s.section} aria-labelledby="membership-title">
          <div>
            <p className={s.label}>Membership</p>
            <h2 id="membership-title">Make Weaver <em>yours.</em></h2>
            {enter}
          </div>
          <div className={s.details}>
            {details.map(([title, body]) => <details key={title}>
              <summary>{title}<ChevronDown size={18} aria-hidden="true" /></summary>
              <p>{body}</p>
            </details>)}
          </div>
        </section>
      </main>
      <footer className={s.footer}>
        <a href="#top" className={s.brand}><Signature />Weaver</a>
        <nav aria-label="Footer">
          {['Sovereign', 'Privacy', 'Support', 'Docs', 'Downloads', 'Blog'].map(item =>
            <Link key={item} href={base + '/' + item.toLowerCase()}>{item === 'Sovereign' ? 'Lattice OS' : item}</Link>)}
        </nav>
      </footer>
    </div>
  );
}
