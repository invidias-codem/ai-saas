import { LayoutGrid, MessageCircle, LockKeyhole, Plus, Trash2 } from 'lucide-react';
import type { Entry } from './model';

interface Props {
  notes: Entry[];
  premium: boolean;
  conversations: () => void;
  edit: (index: number) => void;
  remove: (index: number) => void;
}

export function Workspace({ notes, edit, remove, premium, conversations }: Props) {
  return (
    <section className="page">
      <div className="kicker">This browser</div>
      <h1>Workspace</h1>
      <p className="sub">Your notes and saved prompts</p>
      <div className="panel">
        <button className="link" onClick={conversations}>
          {premium ? <MessageCircle size={18} aria-hidden /> : <LockKeyhole size={18} aria-hidden />}
          {premium ? 'Recent conversations' : 'Weaver conversations · Premium'}
        </button>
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
          <button className="pill primary" onClick={() => edit(-1)}><Plus size={20} aria-hidden />New note</button>
        </div>
      </div>
    </section>
  );
}
