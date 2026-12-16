'use client';

import { useAuth, useUser } from '@clerk/nextjs';
import {
  AudioLines, CircleDashed, CircleDot, CircleHelp, CirclePlay, Compass,
  LayoutGrid, LockKeyhole, MoveHorizontal, Scan, SlidersVertical,
  Sparkles, UserRound, Volume2, VolumeX,
} from 'lucide-react';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import {
  defaults, modes, readSnapshot, storageKey, viewFor, views, writeSnapshot,
  type Entry, type Gesture, type Mode, type Snapshot, type View,
} from './model';
import { Dialog, Editor, Play, Prompt, Sense, type Panel } from './Panels';
import { Pulse } from './Pulse';
import { Studio } from './Studio';
import { Workspace } from './Workspace';
import { useSound } from './useSound';

const navIcons = { Discover: Compass, Studio: SlidersVertical, Workspace: LayoutGrid, Profile: UserRound };
const modeIcons = { Explore: Sparkles, Sense: AudioLines, Play: CirclePlay, Reframe: Scan };

// Delay local reads until after hydration. No writes occur until a user action.
const subscribe = () => () => {};
const client = () => true;
const server = () => false;

export function Genesis({ dashboardHref }: { dashboardHref: string }) {
  const { isLoaded, userId, orgId } = useAuth();
  const { user } = useUser();
  const hydrated = useSyncExternalStore(subscribe, client, server);
  if (!hydrated || !isLoaded || !userId || user?.id !== userId) {
    return <main className="weaver-genesis" role="status">
      {hydrated && isLoaded && !userId ? <a href={dashboardHref}>Sign in to open Weaver</a> : 'Opening Weaver…'}
    </main>;
  }
  const scope = storageKey(userId, orgId);
  const initials = [user.firstName, user.lastName].map(s => s?.[0]).join('').toUpperCase() || 'W';
  return <GenesisShell key={scope} scope={scope} initials={initials} dashboardHref={dashboardHref} />;
}

export function GenesisShell({ scope, initials, dashboardHref }: {
  scope: string;
  initials: string;
  dashboardHref: string;
}) {
  const [state, setState] = useState(() => readSnapshot(scope));
  const [view, setView] = useState<View>(() => viewFor(location.hash));
  const [draft, setDraft] = useState(state.data.settings);
  const [panel, setPanel] = useState<Panel | null>(null);
  const [editIndex, setEditIndex] = useState(-1);
  const [promptIndex, setPromptIndex] = useState({ Explore: 0, Reframe: 0 });
  const [lastMode, setLastMode] = useState(-1);
  const [notice, setNotice] = useState('');
  const main = useRef<HTMLElement>(null);
  const sound = useSound();
  const dirty = view === 'Studio' && JSON.stringify(draft) !== JSON.stringify(state.data.settings);

  useEffect(() => {
    const leave = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = true;
    };
    const navigate = () => {
      const next = viewFor(location.hash);
      if (dirty && next !== 'Studio' && !window.confirm('Discard unsaved Studio changes?')) {
        history.replaceState(history.state, '', '#studio');
        return;
      }
      if (next !== view) setDraft(state.data.settings);
      setPanel(null);
      setView(next);
    };
    window.addEventListener('hashchange', navigate);
    if (dirty) window.addEventListener('beforeunload', leave);
    return () => {
      window.removeEventListener('hashchange', navigate);
      window.removeEventListener('beforeunload', leave);
    };
  }, [dirty, view, state]);

  useEffect(() => {
    main.current?.focus({ preventScroll: true });
    window.scrollTo(0, 0);
  }, [view]);

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(''), 2500);
    return () => window.clearTimeout(timer);
  }, [notice]);

  const { settings, notes } = state.data;

  function commit(data: Snapshot, message: string) {
    const sessionOnly = state.sessionOnly || !writeSnapshot(scope, data);
    setState({ data, sessionOnly });
    setNotice(sessionOnly ? 'Session only. Browser storage unavailable.' : message);
    setPanel(null);
  }

  function saveEntry(entry: Entry) {
    if (editIndex < 0 && entry.title !== 'Note' && notes.some(n => n.title === entry.title && n.text === entry.text)) {
      setPanel(null);
      setNotice('Already in Workspace');
      return;
    }
    const updated = editIndex < 0 ? [entry, ...notes] : notes.map((n, i) => i === editIndex ? entry : n);
    commit({ settings, notes: updated }, 'Saved to Workspace');
  }

  function openMode(mode: Mode) {
    const index = modes.indexOf(mode);
    setEditIndex(-1);
    setPanel(mode);
    setLastMode(index);
    sound.play(index);
  }

  function activate(action: Gesture) {
    if (action === 'Hold') {
      sound.play(3);
      location.hash = 'studio';
    } else if (action === 'Tap') openMode('Explore');
    else {
      const step = action === 'Next' ? 1 : -1;
      const start = lastMode < 0 && step < 0 ? 0 : lastMode;
      openMode(modes[(start + step + modes.length) % modes.length]);
    }
  }

  const close = () => setPanel(null);
  const title = panel === 'Edit' ? notes[editIndex]?.title ?? 'New note'
    : panel === 'Guide' ? 'Meet your pulse'
    : panel === 'Reset' ? 'Reset your pulse?'
    : panel === 'Delete' ? 'Delete this item?' : panel;

  return (
    <div lang="en" className={'weaver-genesis ' + view.toLowerCase()}>
      <header>
        <a className="brand" href={dashboardHref} aria-label="Lattice OS dashboard">
          <svg width="36" height="38" viewBox="0 0 36 38" fill="none" stroke="currentColor"
            strokeWidth="1.55" strokeLinejoin="round" aria-hidden="true">
            <path d="M18 2 34 11 18 20 2 11Z M18 10 34 19 18 28 2 19Z M18 18 34 27 18 36 2 27Z" />
          </svg>
          Lattice OS
        </a>
        <nav aria-label="Weaver">
          {views.map(item => {
            const Icon = navIcons[item];
            return <a key={item} href={'#' + item.toLowerCase()} aria-current={view === item ? 'page' : undefined}>
              <Icon size={19} aria-hidden />{item}
            </a>;
          })}
        </nav>
        <div className="tools">
          <button className="icon" title={sound.label} aria-label={sound.label} aria-pressed={sound.enabled}
            disabled={sound.unavailable} onClick={() => sound.toggle()}>
            {sound.enabled ? <Volume2 size={22} /> : <VolumeX size={22} />}
          </button>
          <a className="avatar" href="#profile" aria-label="Open profile">{initials}</a>
        </div>
      </header>

      <main tabIndex={-1} ref={main}>
        {view === 'Discover' && (
          <section className="hero">
            <div className="kicker">Genesis</div>
            <h1>{settings.name}</h1>
            <p className="sub">Ready to discover.</p>
            <Pulse settings={settings} onGesture={activate} />
            <div className="hints">
              <button onClick={() => activate('Tap')} title="Open a prompt"><CircleDot size={18} />Tap</button>
              <i />
              <button onClick={() => activate('Hold')} title="Customize in Studio"><CircleDashed size={18} />Hold</button>
              <i />
              <button onClick={() => activate('Next')} title="Cycle modes"><MoveHorizontal size={18} />Swipe</button>
            </div>
            <div className="modes">
              {modes.map(mode => {
                const Icon = modeIcons[mode];
                return <button key={mode} className="mode" onClick={() => openMode(mode)}>
                  <Icon size={26} strokeWidth={1.55} aria-hidden />{mode}
                </button>;
              })}
            </div>
          </section>
        )}

        {view === 'Studio' && (
          <Studio draft={draft} update={setDraft}
            preview={() => { sound.play(2); setNotice('Pulse preview'); }}
            discard={() => { setDraft(settings); location.hash = 'discover'; }}
            save={() => {
              const next = { ...draft, name: draft.name.trim() };
              setDraft(next);
              commit({ settings: next, notes }, 'Pulse saved');
              location.hash = 'discover';
            }} />
        )}

        {view === 'Workspace' && (
          <Workspace notes={notes}
            edit={index => { setEditIndex(index); setPanel('Edit'); }}
            remove={index => { setEditIndex(index); setPanel('Delete'); }} />
        )}

        {view === 'Profile' && (
          <section className="page">
            <div className="kicker">Weaver</div>
            <h1>Profile</h1>
            <div className="panel">
              <div className="row">Companion<a className="link" href="#studio"><SlidersVertical size={20} />{settings.name}</a></div>
              <div className="row">Saved items<a className="link" href="#workspace">Workspace ({notes.length})</a></div>
              <div className="row">Storage<span>{state.sessionOnly ? 'Session only' : 'This browser'}</span></div>
              <div className="row">Cloud sync<span>Off</span></div>
              <p className="note">Weaver notes and settings stay in this browser. Clearing site data removes them.
                Prompts are prewritten. These activities use no AI or device sensors.</p>
              <div className="actions">
                <button className="pill" onClick={() => setPanel('Reset')}>Reset pulse settings</button>
                <a className="pill" href={dashboardHref}>Dashboard</a>
              </div>
            </div>
          </section>
        )}
      </main>

      <footer>
        <span><LockKeyhole size={15} />{state.sessionOnly ? 'Session only' : 'Local only'}</span>
        <button className="icon" aria-label="Interaction guide" onClick={() => setPanel('Guide')}><CircleHelp size={22} /></button>
      </footer>
      <div role="status" id="genesis-notice">{notice}</div>
      {panel && title && (
        <Dialog title={title} close={close}>
          {panel === 'Guide' && <>
            <p>Tap the ring to open a prompt. Hold for half a second and release to customize it in Studio. Swipe left or right to cycle through modes.</p>
            <p>Or use the buttons below the ring with Tab and Enter. Press Escape to close a panel.</p>
            <p>Prompts are prewritten. No microphone or camera is used.</p>
            <button className="primary pill" onClick={close}>Got it</button>
          </>}
          {(panel === 'Explore' || panel === 'Reframe') && (
            <Prompt mode={panel} index={promptIndex[panel]} save={saveEntry}
              next={() => setPromptIndex({ ...promptIndex, [panel]: promptIndex[panel] + 1 })} />
          )}
          {panel === 'Play' && <Play hue={settings.hue} sound={sound} />}
          {panel === 'Sense' && <Sense settings={settings} sound={sound} />}
          {panel === 'Edit' && <Editor entry={notes[editIndex]} save={saveEntry} />}
          {panel === 'Delete' && <>
            <p>This removes the item from this browser.</p>
            <div className="actions">
              <button className="pill" onClick={close}>Cancel</button>
              <button className="primary pill" onClick={() =>
                commit({ settings, notes: notes.filter((_, i) => i !== editIndex) }, 'Item removed')
              }>Delete</button>
            </div>
          </>}
          {panel === 'Reset' && <>
            <p>Restore the original name, color and motion. Your notes will stay in Workspace.</p>
            <button className="primary pill" onClick={() => {
              setDraft(defaults);
              commit({ settings: defaults, notes }, 'Pulse reset');
            }}>Reset settings</button>
          </>}
        </Dialog>
      )}
    </div>
  );
}
