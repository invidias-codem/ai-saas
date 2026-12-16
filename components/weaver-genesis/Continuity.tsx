import { useRef, useState } from 'react';
import { MessageCircle, Plus, LockKeyhole, Sparkles } from 'lucide-react';

export interface ContinuityData {
  workspaces: { id: string; name: string }[];
  conversations: { id: string; title: string; workspaceId: string }[];
}

export type Access =
  | { kind: 'free' }
  | { kind: 'unavailable' }
  | { kind: 'premium'; history: ContinuityData };

export function NextChapter({ name, base, close }: { name: string; base: string; close: () => void }) {
  return (
    <>
      <p className="question">What could you build with {name}?</p>
      <div className="row"><Sparkles size={22} aria-hidden />Your pulse, Studio and discovery activities stay free.</div>
      <div className="row"><LockKeyhole size={22} aria-hidden />With Premium, turn a conversation into a poster, a reaction GIF, a track or an app. Pick up your project again from history.</div>
      <p className="note">Generation may use credits. Your discovery notes stay in this browser.</p>
      <div className="actions">
        <button className="pill" onClick={close}>Keep exploring</button>
        <a className="pill primary" href={base + '/pricing'}>View plans</a>
      </div>
      <a className="link" href={base + '/weaver/genesis?check=plan'}>Already subscribed? Check access</a>
    </>
  );
}

export function Continuity({ history, base, search }: {
  history: ContinuityData;
  base: string;
  search: boolean;
}) {
  const [workspace, setWorkspace] = useState(history.workspaces[0]?.id ?? '');
  const [query, setQuery] = useState('');
  const [pending, setPending] = useState(false);
  const submitted = useRef(false);
  const items = history.conversations.filter(item => item.workspaceId === workspace &&
    item.title.toLowerCase().includes(query.trim().toLowerCase()));

  if (!workspace) return <>
    <p>Choose a workspace to start your first conversation.</p>
    <a className="pill primary" href={base + '/dashboard'}>Set up workspace</a>
  </>;

  return (
    <>
      <form action={base + '/conversation/new'} method="get" onSubmit={event => {
        if (submitted.current) { event.preventDefault(); return; }
        submitted.current = true;
        setPending(true);
      }}>
        <input type="hidden" name="surface" value="weaver" />
        <label>Workspace
          <select name="workspaceId" value={workspace} onChange={e => {
            setWorkspace(e.target.value);
            setQuery('');
          }}>
            {history.workspaces.map(w => <option value={w.id} key={w.id}>{w.name}</option>)}
          </select>
        </label>
        <button className="primary pill begin" type="submit" disabled={pending}>
          <Plus size={18} aria-hidden />{pending ? 'Opening…' : 'New conversation'}
        </button>
      </form>
      <label>Recent conversations
        <input type="search" autoFocus={search} placeholder="Find a conversation" value={query}
          onChange={event => setQuery(event.target.value)} />
      </label>
      <div className="weaver-recents">
        {items.length === 0 && <p>{query ? 'No matching titles.' : 'No recent conversations in this workspace.'}</p>}
        {items.map(item => (
          <a key={item.id} className="row" href={base + '/weaver/genesis/conversation/' + encodeURIComponent(item.id)}>
            <MessageCircle size={18} aria-hidden />{item.title}
          </a>
        ))}
      </div>
      <p className="note">Conversations use your account. Local notes are separate.</p>
    </>
  );
}
