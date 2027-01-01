'use client';

import { createContext, useContext, useId, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { Check, Palette, Pipette, X } from 'lucide-react';
import {
  bubbleInk, original, readAppearance, saveAppearance, scenes, swatches,
  type Appearance, type AppearanceKeys,
} from './appearance';

const OpenAppearance = createContext<(() => void) | null>(null);

function bubbleStyle({ bubble }: Appearance) {
  return { '--weaver-bubble': bubble, '--weaver-ink': bubbleInk(bubble) } as CSSProperties;
}

export function AppearanceButton() {
  const open = useContext(OpenAppearance);
  return open && (
    <button type="button" className="appearance-trigger" title="Chat appearance"
      aria-label="Chat appearance" aria-haspopup="dialog" onClick={open}>
      <Palette size={20} aria-hidden />
    </button>
  );
}

// ThreadBoundary only mounts this after verifying the signed-in account.
export function ChatAppearance({ keys, children }: { keys: AppearanceKeys; children: ReactNode }) {
  const [current, setCurrent] = useState(() => readAppearance(keys.chat) ?? readAppearance(keys.base) ?? original);
  const [draft, setDraft] = useState(current);
  const [asDefault, setDefault] = useState(false);
  const [temporary, setTemporary] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useId();
  const custom = !Object.values(swatches).includes(draft.bubble);

  function open() {
    setDraft(current);
    setDefault(false);
    dialog.current?.showModal();
  }

  function apply() {
    setTemporary(!saveAppearance(keys, draft, asDefault));
    setCurrent(draft);
    dialog.current?.close();
  }

  return (
    <OpenAppearance.Provider value={open}>
      <main className="weaver-thread dark" data-weaver-scene={current.scene} style={bubbleStyle(current)}>
        {children}
        {temporary && <aside role="status" className="appearance-warning">
          Storage unavailable. Changes apply to this open chat only.
          <button type="button" onClick={() => setTemporary(false)} aria-label="Dismiss"><X size={18} /></button>
        </aside>}
        <dialog className="appearance-picker" ref={dialog} aria-labelledby={heading}>
          <div className="appearance-title">
            <h2 id={heading}>Chat appearance</h2>
            <button type="button" aria-label="Cancel" onClick={() => dialog.current?.close()}><X size={20} /></button>
          </div>
          <div className="appearance-scroll">
            <div className="appearance-preview" data-weaver-scene={draft.scene} style={bubbleStyle(draft)}>
              <p className="weaver-outgoing">Where should we go?</p>
              <p>Let’s find a quiet spot by the water.</p>
            </div>
            <fieldset>
              <legend>Your messages</legend>
              <div className="appearance-colors">
                {Object.entries(swatches).map(([name, color]) => (
                  <button key={name} type="button" aria-pressed={color === draft.bubble}
                    aria-label={name} title={name} onClick={() => setDraft({ ...draft, bubble: color })}>
                    <i style={{ backgroundColor: color, color: bubbleInk(color) }}>
                      {color === draft.bubble && <Check size={17} aria-hidden />}
                    </i>
                  </button>
                ))}
                <label title="Custom color" data-custom={custom}>
                  <i style={custom ? { background: draft.bubble, color: bubbleInk(draft.bubble) } : undefined}>
                    <Pipette size={16} aria-hidden />
                  </i>
                  <input aria-label="Custom bubble color" type="color" value={draft.bubble}
                    onChange={e => setDraft({ ...draft, bubble: e.target.value })} />
                </label>
              </div>
            </fieldset>
            <fieldset>
              <legend>Background</legend>
              <div className="appearance-scenes">
                {scenes.map(scene => (
                  <button key={scene} type="button" aria-pressed={scene === draft.scene}
                    onClick={() => setDraft({ ...draft, scene })}>
                    <i data-weaver-scene={scene}>
                      {scene === draft.scene && <Check size={18} aria-hidden />}
                    </i>
                    {scene}
                  </button>
                ))}
              </div>
            </fieldset>
            <label className="appearance-default">
              <input type="checkbox" checked={asDefault} onChange={e => setDefault(e.target.checked)} />
              Use as my default on this device
            </label>
            <p className="appearance-hint">{asDefault
              ? 'Other chats with their own style keep it.'
              : 'Only this chat will change on this device.'}</p>
          </div>
          <div className="appearance-footer">
            <button type="button" onClick={() => setDraft(asDefault ? original : readAppearance(keys.base) ?? original)}>
              {asDefault ? 'Reset to original' : 'Use default'}
            </button>
            <button type="button" onClick={apply}>Apply</button>
          </div>
        </dialog>
      </main>
    </OpenAppearance.Provider>
  );
}
