import { useEffect, useRef, useState } from 'react';

export function GifExport({ src }: { src: string }) {
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const active = useRef<AbortController | null>(null);
  useEffect(() => () => { active.current?.abort(); }, []);
  useEffect(() => () => { if (url) URL.revokeObjectURL(url); }, [url]);

  async function prepare() {
    if (active.current) return;
    const controller = new AbortController();
    active.current = controller;
    setBusy(true);
    setFailed(false);
    try {
      const { exportGif } = await import('./gif');
      const gif = await exportGif(src, controller.signal);
      if (!controller.signal.aborted) setUrl(URL.createObjectURL(gif));
    } catch {
      if (!controller.signal.aborted) setFailed(true);
    } finally {
      active.current = null;
      setBusy(false);
    }
  }

  return url ? <a className="weaver-create" href={url} download="weaver-reaction.gif">Download GIF</a> :
    <div><button className="weaver-create" onClick={prepare} disabled={busy}>
      {busy ? 'Preparing GIF…' : 'Export looping GIF · up to 8s'}
    </button>{failed && <p role="alert">GIF export failed on this device. Your MP4 is still available.</p>}</div>;
}
