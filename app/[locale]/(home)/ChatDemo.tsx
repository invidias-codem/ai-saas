'use client';

import { useEffect, useRef, useState } from 'react';
import { PersonIcon } from '@radix-ui/react-icons';
import { Loader2, Pause, Play, Plus, RotateCcw, SendHorizontal, Sparkles } from 'lucide-react';
import { defaults } from '@/components/weaver-genesis/model';
import { mountPulse } from '@/components/weaver-genesis/renderer';
import { nextFrame, scenes, start } from './demo-playback';
import { Poster, SkyJournal } from './DemoResults';
import s from './weaver-home.module.css';

function ThreadMark() {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const pulse = mountPulse(canvas.current!, { ...defaults, reduced: true });
    return () => pulse?.destroy();
  }, []);
  return <canvas ref={canvas} aria-hidden="true" />;
}

// Only the public presentation is reproduced here. No chat client, session or media jobs.
export function ChatDemo() {
  const panel = useRef<HTMLDivElement>(null);
  const [frame, setFrame] = useState(() => start(0));
  const [paused, setPaused] = useState(false);
  const [reduced, setReduced] = useState(true);
  const [visible, setVisible] = useState(false);
  const playing = !paused && !reduced && visible;

  useEffect(() => {
    const media = window.matchMedia('(prefers-reduced-motion: reduce)');
    const motion = () => setReduced(media.matches);
    let onScreen = typeof IntersectionObserver === 'undefined';
    const update = () => setVisible(onScreen && !document.hidden);
    const observer = onScreen ? null : new IntersectionObserver(([entry]) => {
      onScreen = entry.intersectionRatio >= .35;
      update();
    }, { threshold: .35 });
    observer?.observe(panel.current!);
    document.addEventListener('visibilitychange', update);
    media.addEventListener('change', motion);
    motion();
    update();
    return () => {
      observer?.disconnect();
      document.removeEventListener('visibilitychange', update);
      media.removeEventListener('change', motion);
    };
  }, []);

  useEffect(() => {
    if (!playing) return;
    const { delay, next } = nextFrame(frame);
    const timer = window.setTimeout(() => setFrame(current => current === frame ? next : current), delay);
    return () => window.clearTimeout(timer);
  }, [frame, playing]);

  const { topic, prompt, reply } = scenes[frame.index];
  const phase = reduced ? 'result' : frame.phase;
  const composing = phase === 'typing' || phase === 'send';
  const busy = phase === 'working' || phase === 'responding';
  const status = phase === 'working' ? 'Working' : phase === 'responding' ? 'Responding' : 'Ready';

  return (
    <section id="discover" className={`${s.section} ${s.discovery}`} aria-labelledby="examples-title">
      <div>
        <p className={s.label}>Discover Weaver</p>
        <h2 id="examples-title">Where could one question <em>take you?</em></h2>
        <p>Follow a spark of curiosity from a night under the stars to a project you can build.</p>
        <div role="group" aria-label="Choose a chat demo" className={s.topics}>
          {scenes.map((scene, index) => (
            <button type="button" key={scene.topic} aria-pressed={frame.index === index}
              onClick={() => setFrame(paused ? { ...start(index), phase: 'result' } : start(index))}>
              {scene.topic}
            </button>
          ))}
        </div>
      </div>
      <div ref={panel} className={s.demo} data-playing={playing} role="group" aria-label="Scripted chat demo">
        <div className={s.demoTitle}>
          <ThreadMark />
          <div>Weaver <small aria-hidden="true">{status}</small></div>
          <span>Chat demo</span>
          {!reduced && <>
            <button type="button" aria-label="Replay this demo" title="Replay this demo"
              onClick={() => { setPaused(false); setFrame(start(frame.index)); }}>
              <RotateCcw size={17} />
            </button>
            <button type="button" aria-label={paused ? 'Resume demo' : 'Pause demo'}
              title={paused ? 'Resume demo' : 'Pause demo'} onClick={() => setPaused(value => !value)}>
              {paused ? <Play size={17} /> : <Pause size={17} />}
            </button>
          </>}
        </div>

        {/* Keep partial words, the visual composer and their updates out of the accessibility tree. */}
        <div className="sr-only">
          <p>You asked “{prompt}”</p>
          <p>Weaver replied “{reply}”</p>
        </div>
        <div className={s.thread}>
          {composing ? (
            <div className={s.greeting} aria-hidden="true">
              <Sparkles size={24} />
              <strong>What’s on your mind?</strong>
            </div>
          ) : (
            <>
              <div className={s.question} aria-hidden="true">
                <p>{prompt}</p><span><PersonIcon width={16} height={16} /></span>
              </div>
              <div className={s.answer}>
                <span className={s.avatar} aria-hidden="true" />
                <div>
                  {phase === 'working' ? (
                    <div className={s.dots} aria-hidden="true"><i /><i /><i /></div>
                  ) : (
                    <p aria-hidden="true">{phase === 'result' ? reply : reply.slice(0, frame.length)}</p>
                  )}
                  {phase === 'result' && topic === 'Poster' && <Poster />}
                  {phase === 'result' && topic === 'Build' && <SkyJournal />}
                </div>
              </div>
            </>
          )}
        </div>
        <div className={s.composer} aria-hidden="true">
          <Plus size={19} />
          {composing ? (
            <span className={s.draft}>{prompt.slice(0, frame.length)}</span>
          ) : <span>Message Weaver…</span>}
          <span className={s.send} data-phase={phase}>
            {busy ? <Loader2 size={18} /> : <SendHorizontal size={19} />}
          </span>
        </div>
      </div>
    </section>
  );
}
