import { LayoutGrid, MessageCircle, LockKeyhole, Plus, Trash2 } from 'lucide-react';
import { useRef, useState } from 'react';
import type { Access } from './Continuity';
import type { Entry } from './model';

interface Props {
  workspace: string;
  setWorkspace: (id: string) => void;
  notes: Entry[];
  access: Access;
  base: string;
  conversations: () => void;
  edit: (index: number) => void;
  remove: (index: number) => void;
}

export function Workspace({ workspace, setWorkspace, notes, edit, remove, access, base, conversations }: Props) {
  const premium = access.kind === 'premium';
  const [pending, setPending] = useState(false);
  const submitted = useRef(false);
  return (
    <section className="page">
      <div className="kicker">Weaver Studio</div>
      <h1>Workspace</h1>
      <p className="sub">{premium ? 'Each new note is a conversation with Weaver.' : 'Keep notes and checklists on this device.'}</p>
      {premium && <div className="panel">
        <form action={base + '/conversation/new'} method="get" onSubmit={event => {
          if (submitted.current) { event.preventDefault(); return; }
          submitted.current = true;
          setPending(true);
        }}>
          <input type="hidden" name="surface" value="weaver" />
          {access.history.workspaces.length > 0 && <label>Workspace
            <select name="workspaceId" value={workspace} onChange={event => setWorkspace(event.target.value)}>{access.history.workspaces.map(space =>
              <option key={space.id} value={space.id}>{space.name}</option>)}</select>
          </label>}
          <button disabled={pending} className="pill primary begin"><Plus size={18} />{pending ? 'Opening…' : 'New note'}</button>
        </form>
        {access.history.conversations.filter(item => item.workspaceId === workspace).slice(0, 4).map(item => <a className="row note-thread" key={item.id}
          href={base + '/weaver/genesis/conversation/' + encodeURIComponent(item.id)}>
          <MessageCircle size={18} /><span>{item.title}</span>
        </a>)}
        <button className="link" onClick={conversations}>Find a conversation</button>
      </div>}
      <div className="panel">
        <div className="kicker">On this device</div>
        {!premium && <button className="link" onClick={conversations}>
          <LockKeyhole size={18} aria-hidden />{access.kind === 'free' ? 'Weaver conversations · Premium' : 'Check conversation access'}
        </button>}
        {notes.length === 0 && (
          <div className="empty">
            <LayoutGrid size={32} aria-hidden />
            <p>Save a prompt from Discover or start a note here.</p>
          </div>
        )}
        {notes.map((note, index) => (
          <div className="entry" key={note.date + '-' + index}>
            <button onClick={() => edit(index)}>
              <small>{note.title} · {new Date(note.date).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}</small>
              <p>{note.text}</p>
            </button>
            <button className="icon" aria-label={'Delete item ' + (index + 1)} onClick={() => remove(index)}>
              <Trash2 size={20} aria-hidden />
            </button>
          </div>
        ))}
        <div className="actions">
          <a href="#discover" className="pill">Discover</a>
          <button className="pill primary" onClick={() => edit(-1)}><Plus size={20} aria-hidden />{premium ? 'New local note' : 'New note'}</button>
        </div>
      </div>
    </section>
  );
}
