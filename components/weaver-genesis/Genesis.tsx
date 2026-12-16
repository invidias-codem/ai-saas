'use client';

import { UserButton, useAuth, useUser } from '@clerk/nextjs';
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
import { advance, readProgress, showInvitation, type Progress } from './discovery';
import { Continuity, NextChapter, type Access } from './Continuity';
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

export function Genesis({ locale, access, owner, organization }: {
  locale: string;
  access: Access;
  owner: string;
  organization: string | null;
}) {
  const dashboardHref = '/' + locale + '/weaver/genesis';
  const { isLoaded, userId, orgId } = useAuth();
  const { user } = useUser();
  const hydrated = useSyncExternalStore(subscribe, client, server);
  if (!hydrated || !isLoaded || !userId || user?.id !== userId) {
    return <main className="weaver-genesis" role="status">
      {hydrated && isLoaded && !userId ? <a href={dashboardHref}>Sign in to open Weaver</a> : 'Opening Weaver…'}
    </main>;
  }
  if (userId !== owner || (orgId ?? null) !== organization) {
    return <main className="weaver-genesis"><a href={'/' + locale + '/weaver/genesis'}>Reload for this account</a></main>;
  }
  const scope = storageKey(userId, orgId);
  const initials = [user.firstName, user.lastName].map(s => s?.[0]).join('').toUpperCase() || 'W';
  return <GenesisShell access={access} base={'/' + locale} key={scope} scope={scope} initials={initials} dashboardHref={dashboardHref} />;
}

function GenesisShell({ scope, initials, dashboardHref, access, base }: {
  access: Access;
  base: string;
  scope: string;
  initials: string;
  dashboardHref: string;
}) {
  const [state, setState] = useState(() => readSnapshot(scope));
  const [view, setView] = useState<View>(() => viewFor(location.hash));
  const [draft, setDraft] = useState(state.data.settings);
  const premium = access.kind === 'premium';
  const [workspace, setWorkspace] = useState(() => premium ? access.history.workspaces[0]?.id ?? '' : '');
  const [progress, setProgress] = useState(() => readProgress(scope));
  const [panel, setPanel] = useState<Panel | null>(() => location.hash === '#history' ? 'History' : null);
  const invite = access.kind === 'free' && showInvitation(progress, premium);

  function discover(feature: Progress['seen'][number] | 'dismiss') {
    if (premium) return;
    const next = advance(progress, feature);
    if (next === progress) return;
    setProgress(next);
    try {
      localStorage.setItem(scope + '.discovery', JSON.stringify(next));
    } catch {
      // The invitation remains dismissible in memory when storage is unavailable.
    }
  }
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
      setPanel(location.hash === '#history' ? 'History' : null);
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
    discover(mode);
    setPanel(mode);
    setLastMode(index);
    sound.play(index);
  }

  function activate(action: Gesture) {
    if (action === 'Hold') {
      sound.play(3);
      location.hash = 'studio';
    } else if (premium) {
      setPanel(action === 'Tap' ? 'Conversation' : 'History');
    } else if (action === 'Tap') openMode('Explore');
    else {
      const step = action === 'Next' ? 1 : -1;
      const start = lastMode < 0 && step < 0 ? 0 : lastMode;
      openMode(modes[(start + step + modes.length) % modes.length]);
    }
  }

  const close = () => {
    if (location.hash === '#history') history.replaceState(history.state, '', '#discover');
    setPanel(null);
  };
  const title = panel === 'Conversation' || panel === 'History'
    ? premium ? 'Conversations' : access.kind === 'free' ? 'Your next chapter' : 'Access unavailable'
    : panel === 'Edit' ? notes[editIndex]?.title ?? 'New local note'
    : panel === 'Guide' ? 'Meet your pulse'
    : panel === 'Reset' ? 'Reset your pulse?'
    : panel === 'Delete' ? 'Delete this item?' : panel;

  return (
    <div lang="en" className={'weaver-genesis ' + view.toLowerCase()}>
      <header>
        <a className="brand" href={dashboardHref} aria-label="Weaver home">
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
            <p className="sub">{premium ? 'Tap to talk. Swipe for history.' : 'Ready to discover.'}</p>
            <Pulse settings={settings} onGesture={activate} />
            <div className="hints">
              <button onClick={() => activate('Tap')} title={premium ? 'Open conversations' : 'Open a prompt'}><CircleDot size={18} />Tap</button>
              <i />
              <button onClick={() => activate('Hold')} title="Customize in Studio"><CircleDashed size={18} />Hold</button>
              <i />
              <button onClick={() => activate('Next')} title={premium ? 'Recent conversations' : 'Cycle modes'}><MoveHorizontal size={18} />Swipe</button>
            </div>
            <div className="modes">
              {modes.map(mode => {
                const Icon = modeIcons[mode];
                return <button key={mode} className="mode" onClick={() => openMode(mode)}>
                  <Icon size={26} strokeWidth={1.55} aria-hidden />{mode}
                </button>;
              })}
            </div>
            {invite && !panel && (
              <aside className="evolve" aria-label="Explore Premium">
                <button className="link" onClick={() => setPanel('Conversation')}>
                  <Sparkles size={17} aria-hidden />See what’s next for {settings.name}
                </button>
                <button className="link" onClick={() => discover('dismiss')}>Not now</button>
              </aside>
            )}
          </section>
        )}

        {view === 'Studio' && (
          <Studio draft={draft} update={setDraft}
            preview={() => { sound.play(2); setNotice('Pulse preview'); }}
            discard={() => { setDraft(settings); location.hash = 'discover'; }}
            save={() => {
              const next = { ...draft, name: draft.name.trim() };
              discover('Studio');
              setDraft(next);
              commit({ settings: next, notes }, 'Pulse saved');
              location.hash = 'discover';
            }} />
        )}

        {view === 'Workspace' && (
          <Workspace workspace={workspace} setWorkspace={setWorkspace} notes={notes} access={access} base={base} conversations={() => setPanel('History')}
            edit={index => { setEditIndex(index); setPanel('Edit'); }}
            remove={index => { setEditIndex(index); setPanel('Delete'); }} />
        )}

        {view === 'Profile' && (
          <section className="page">
            <div className="kicker">Weaver</div>
            <h1>Profile</h1>
            <div className="panel">
              <div className="row">Account<UserButton afterSignOutUrl={base} /></div>
              <div className="row">Companion<a className="link" href="#studio"><SlidersVertical size={20} />{settings.name}</a></div>
              <div className="row">Saved items<a className="link" href="#workspace">Workspace ({notes.length})</a></div>
              <div className="row">Storage<span>{state.sessionOnly ? 'Session only' : 'This browser'}</span></div>
              <div className="row">Local note sync<span>Off</span></div>
              <div className="row">Weaver
                <button className="link" onClick={() => setPanel('Conversation')}>
                  {premium ? 'Premium · Conversations' : access.kind === 'free' ? 'Explore Premium' : 'Check access'}
                </button>
              </div>
              <p className="note">Local notes and settings stay in this browser. Clearing site data removes them.
                Discovery prompts are prewritten. Premium conversations use your account and are separate from local notes.</p>
              <div className="actions">
                <button className="pill" onClick={() => setPanel('Reset')}>Reset pulse settings</button>
                <a className="pill" href="#workspace">Open notes</a>
              </div>
            </div>
          </section>
        )}
      </main>

      <footer>
        <span><LockKeyhole size={15} />{state.sessionOnly ? 'Notes in session' : 'Notes on this device'}</span>
        <button className="icon" aria-label="Interaction guide" onClick={() => setPanel('Guide')}><CircleHelp size={22} /></button>
      </footer>
      <div role="status" id="genesis-notice">{notice}</div>
      {panel && title && (
        <Dialog title={title} close={close} sheet={panel === 'History' || panel === 'Conversation'}>
          {(panel === 'History' || panel === 'Conversation') && (
            access.kind === 'premium' ? <Continuity workspace={workspace} setWorkspace={setWorkspace} history={access.history} base={base} search={panel === 'History'} />
              : access.kind === 'free' ? <NextChapter name={settings.name} base={base} close={close} />
                : <><p>We couldn’t load your conversations. Discovery and Studio are still available.</p>
                  <button className="pill" onClick={() => location.reload()}>Retry</button></>
          )}
          {panel === 'Guide' && <>
            <p>{premium ? 'Tap the ring to open conversations or swipe for recent chats.' : 'Tap the ring to open a prompt or swipe to cycle through modes.'} Hold for half a second and release to customize it in Studio.</p>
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
