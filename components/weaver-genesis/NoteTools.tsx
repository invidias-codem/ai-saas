'use client';

import { useAuth } from '@clerk/nextjs';
import { useRef, useState } from 'react';
import { ListChecks, NotebookPen, X } from 'lucide-react';
import { readStyle, styles, type Style, type ResponseStyle } from '@/lib/ucol/routing/weaverStyle';
import { readSnapshot, storageKey, writeSnapshot, type Entry } from './model';
import { Checklist, toChecklist } from './Checklist';

export function useNoteStyle(enabled: boolean) {
  const { userId, orgId } = useAuth();
  const key = userId && enabled ? storageKey(userId, orgId) + '.responseStyle' : null;
  const [choice, setChoice] = useState<Style>(() => {
    try { return key ? readStyle(localStorage.getItem(key)) : 'Auto'; }
    catch { return 'Auto'; }
  });
  function change(style: Style) {
    setChoice(style);
    try { if (key) localStorage.setItem(key, style); } catch { /* Tab only. */ }
  }
  return { choice, change };
}

export function StylePicker({ choice, change, resolved }: {
  choice: Style; change: (style: Style) => void; resolved: ResponseStyle;
}) {
  return <div className="note-style">
    <label>Reply style
      <select value={choice} onChange={e => change(readStyle(e.target.value))}>
        {styles.map(style => <option key={style}>{style}</option>)}
      </select>
    </label>
    <span>{choice === 'Auto' ? resolved + ' · current note' : 'Manual choice'}</span>
  </div>;
}

// Local tools never submit the draft or read another account's notebook.
export function DeviceNotes({ draft, insert }: { draft: string; insert: (text: string, replace: boolean) => void }) {
  const { userId, orgId } = useAuth();
  const dialog = useRef<HTMLDialogElement>(null);
  const [entries, setEntries] = useState<Entry[]>([]);
  const [text, setText] = useState('');
  const [status, setStatus] = useState('');
  const [fromLibrary, setFromLibrary] = useState(false);
  const [selected, setSelected] = useState<Entry | null>(null);
  if (!userId) return null;
  const key = storageKey(userId, orgId);
  function open() {
    const snapshot = readSnapshot(key);
    setEntries(snapshot.data.notes);
    setText(draft);
    setSelected(null);
    setFromLibrary(false);
    setStatus(snapshot.sessionOnly ? 'Browser storage is unavailable.' : '');
    dialog.current?.showModal();
  }
  function save() {
    const snapshot = readSnapshot(key);
    const { notes } = snapshot.data;
    const index = selected ? notes.findIndex(item => item.date === selected.date && item.text === selected.text) : -1;
    if (selected && index === -1) { setStatus('This note changed. Reopen it before saving.'); return; }
    const next: Entry = { title: selected?.title ?? 'Note', date: Date.now(), text: text.trim() };
    const updated = [next, ...notes.filter((_, i) => i !== index)];
    if (snapshot.sessionOnly || !writeSnapshot(key, { ...snapshot.data, notes: updated })) {
      setStatus('Could not save on this device. Keep a copy of your text.');
      return;
    }
    setEntries(updated);
    setSelected(next);
    setStatus('Saved on this device.');
  }
  return <>
    <button type="button" className="weaver-create" onClick={open}><NotebookPen size={16} /> On device</button>
    <dialog ref={dialog} className="device-notes" aria-label="On device">
      <div className="note-style">
        <h2>On this device</h2>
        <button aria-label="Close device notes" onClick={() => dialog.current?.close()}><X size={20} /></button>
      </div>
      <p>Save a private draft or turn lines into a checklist. Nothing here is sent to Weaver until you add it to the chat and send.</p>
      <textarea aria-label="Device note" rows={4} maxLength={2000} placeholder="One task per line" value={text}
        onChange={e => { setText(e.target.value); setStatus(''); }} />
      <Checklist text={text} change={setText} />
      <div className="local-actions">
        <button disabled={!text.trim()} onClick={() => setText(toChecklist(text))}><ListChecks size={16} /> Make checklist</button>
        <button disabled={!text.trim() || text.trim().length > 2000} onClick={save}>Save locally</button>
        <button disabled={!text.trim()} onClick={() => { insert(text, !fromLibrary); dialog.current?.close(); }}>Use in chat</button>
      </div>
      <p role="status">{text.length > 2000 ? 'Shorten to 2,000 characters to save.' : status}</p>
      {entries.length > 0 && <h3>Saved notes</h3>}
      {entries.map((entry, i) => <button className="device-entry" key={entry.date + '-' + i}
        onClick={() => { setText(entry.text); setSelected(entry); setFromLibrary(true); setStatus(''); }}>{entry.text.slice(0, 90)}</button>)}
    </dialog>
  </>;
}
