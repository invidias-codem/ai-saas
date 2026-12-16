import { useEffect, useState } from 'react';
import { colors, type Preferences } from './model';
import { Pulse } from './Pulse';

interface Props {
  draft: Preferences;
  update: (next: Preferences) => void;
  save: () => void;
  discard: () => void;
  preview: () => void;
}

export function Studio({ draft, update, save, discard, preview }: Props) {
  const [systemReduced, setSystemReduced] = useState(false);
  useEffect(() => {
    const media = matchMedia('(prefers-reduced-motion: reduce)');
    const sync = () => setSystemReduced(media.matches);
    sync();
    media.addEventListener('change', sync);
    return () => media.removeEventListener('change', sync);
  }, []);

  return (
    <section className="page studio">
      <div className="preview">
        <div className="kicker">Studio</div>
        <h1>{draft.name.trim() || 'Weaver'}</h1>
        <Pulse settings={draft} preview onGesture={preview} />
      </div>
      <form className="panel" onSubmit={e => { e.preventDefault(); if (draft.name.trim()) save(); }}>
        <label>Companion name
          <input required maxLength={24} autoComplete="off" value={draft.name}
            onChange={e => update({ ...draft, name: e.target.value })} />
        </label>
        <div className="row">
          <span className="label">Pulse color</span>
          <div className="swatches">
            {Object.entries(colors).map(([name, hue]) => (
              <button key={hue} type="button" className="swatch" aria-label={name}
                title={name} aria-pressed={hue === draft.hue}
                style={{ background: 'hsl(' + hue + ' 78% 71%)' }}
                onClick={() => update({ ...draft, hue })} />
            ))}
          </div>
        </div>
        {(['intensity', 'speed'] as const).map(key => (
          <label key={key} className="row">
            {key === 'speed' ? 'Motion speed' : 'Intensity'}
            <input type="range" min={0} max={100} value={draft[key]}
              disabled={key === 'speed' && (systemReduced || draft.reduced)}
              onChange={e => update({ ...draft, [key]: e.target.valueAsNumber })} />
          </label>
        ))}
        <label className="row">Reduce motion
          <input type="checkbox" checked={draft.reduced}
            onChange={e => update({ ...draft, reduced: e.target.checked })} />
        </label>
        <p className="note">{systemReduced ? 'Your device has reduced motion enabled.' : 'Changes apply in this browser only.'}</p>
        <div className="actions">
          <button type="button" className="pill" onClick={discard}>Discard</button>
          <button className="primary pill" disabled={!draft.name.trim()}>Save changes</button>
        </div>
      </form>
    </section>
  );
}
