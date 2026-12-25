import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Checklist, toChecklist } from './Checklist';
import { X } from 'lucide-react';
import { colors, prompts, type Entry, type Mode, type Preferences } from './model';
import type { useSound } from './useSound';

export type Panel = Mode | 'Conversation' | 'History' | 'Guide' | 'Reset' | 'Delete' | 'Edit';

export function Dialog({ title, close, children, sheet }: {
  sheet?: boolean;
  title: string;
  close: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = ref.current!;
    element.showModal();
    return () => element.close();
  }, []);
  return (
    <dialog className={sheet ? 'genesis-sheet' : undefined} ref={ref} aria-labelledby="genesis-title" onCancel={close}
      onClick={event => {
        if (event.target !== event.currentTarget) return;
        const box = event.currentTarget.getBoundingClientRect();
        const { clientX: x, clientY: y } = event;
        if (x < box.left || x > box.right || y < box.top || y > box.bottom) close();
      }}>
      <button aria-label="Close" className="icon close" onClick={close}><X size={20} /></button>
      <div className="kicker">Genesis</div>
      <h2 id="genesis-title">{title}</h2>
      {children}
    </dialog>
  );
}

export function Editor({ entry, save }: { entry?: Entry; save: (entry: Entry) => void }) {
  const [text, setText] = useState(entry?.text ?? '');
  return (
    <form onSubmit={event => {
      event.preventDefault();
      if (text.trim() && text.length <= 2000) save({ title: entry?.title ?? 'Note', text: text.trim(), date: Date.now() });
    }}>
      <label>Note
        <textarea maxLength={2000} required value={text} onChange={event => setText(event.target.value)} />
      </label>
      <Checklist text={text} change={setText} />
      {text.length > 2000 && <p role="alert">Shorten to 2,000 characters to save.</p>}
      <div className="actions">
        <button type="button" className="pill" disabled={!text.trim()} onClick={() => setText(toChecklist(text))}>Make checklist</button>
        <button className="primary pill" disabled={!text.trim() || text.length > 2000}>Save note</button>
      </div>
    </form>
  );
}

export function Prompt({ mode, index, next, save }: {
  mode: keyof typeof prompts;
  index: number;
  next: () => void;
  save: (entry: Entry) => void;
}) {
  const list = prompts[mode];
  const text = list[index % list.length];
  return (
    <>
      <p className="question" aria-live="polite">{text}</p>
      <div className="actions">
        <button className="pill" onClick={next}>Another prompt</button>
        <button className="primary pill" onClick={() => save({ title: mode, text, date: Date.now() })}>
          Save to workspace
        </button>
      </div>
    </>
  );
}

type AudioControls = ReturnType<typeof useSound>;

export function Sense({ settings, sound }: { settings: Preferences; sound: AudioControls }) {
  const reduced = settings.reduced || matchMedia('(prefers-reduced-motion: reduce)').matches;
  const values = {
    Color: Object.keys(colors).find(key => colors[key as keyof typeof colors] === settings.hue),
    Intensity: settings.intensity + '%',
    Motion: reduced ? 'Reduced' : settings.speed + '% speed',
    Sound: sound.unavailable ? 'Unavailable' : sound.enabled ? 'On' : 'Muted',
  };
  return (
    <>
      <p>Your current pulse settings. No device sensors are in use.</p>
      {Object.entries(values).map(([key, value]) => (
        <div key={key} className="row">{key}<span className="accent">{value}</span></div>
      ))}
      <div className="actions"><a className="primary pill" href="#studio">Open Studio</a></div>
    </>
  );
}

export function Play({ hue, sound }: { hue: number; sound: AudioControls }) {
  const pads = useRef<HTMLDivElement>(null);
  useEffect(() => {
    function key(event: KeyboardEvent) {
      if (!event.repeat && /^[1-5]$/.test(event.key) && !event.altKey && !event.ctrlKey && !event.metaKey) {
        const pad = pads.current?.querySelectorAll('button')[Number(event.key) - 1];
        pad?.focus();
        pad?.click();
      }
    }
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, []);
  return (
    <>
      <p>Tap a pad or use keys 1–5 to play a five-note scale.</p>
      <div className="pads" ref={pads}>
        {['C', 'D', 'E', 'G', 'A'].map((note, i) => (
          <button key={note} disabled={sound.unavailable} onClick={() => {
            if (!sound.enabled) sound.toggle(false);
            sound.play(i, true);
          }} style={{ backgroundImage: 'linear-gradient(hsl(' + (hue + i * 13) + ' 46% 56%), transparent)' }}>
            {note}
          </button>
        ))}
      </div>
      <button className="pill" disabled={sound.unavailable} onClick={() => sound.toggle()}>{sound.label}</button>
    </>
  );
}
