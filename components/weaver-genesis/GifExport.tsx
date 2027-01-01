"use client";

import { useEffect, useState } from 'react';

type Props = { src: string; automatic?: boolean; downloadUrl?: string | null };
type Result = { file: File; url: string; shareable: boolean };
const action = 'inline-flex min-h-11 items-center justify-center rounded-lg border px-3 text-sm font-medium hover:bg-muted';

export function GifExport({ src, automatic = false, downloadUrl }: Props) {
  const [attempt, setAttempt] = useState(automatic ? 1 : 0);
  const [result, setResult] = useState<Result | null>(null);
  const [failed, setFailed] = useState(false);
  const [shareFailed, setShareFailed] = useState(false);
  const [playing, setPlaying] = useState(false);

  useEffect(() => {
    if (!attempt) return;
    const controller = new AbortController();
    const { signal } = controller;
    let url: string | undefined;
    async function prepare() {
      try {
        const { exportGif } = await import('./gif');
        signal.throwIfAborted();
        const blob = await exportGif(src, signal);
        signal.throwIfAborted();
        const file = new File([blob], 'animation.gif', { type: 'image/gif' });
        url = URL.createObjectURL(file);
        let shareable = false;
        try {
          shareable = typeof navigator.share === 'function' && !!navigator.canShare?.({ files: [file] });
        } catch { /* File download remains available. */ }
        setPlaying(!window.matchMedia('(prefers-reduced-motion: reduce)').matches);
        setResult({ url, file, shareable });
      } catch {
        if (!signal.aborted) setFailed(true);
      }
    }
    void prepare();
    return () => {
      controller.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [src, attempt]);

  async function share(file: File) {
    // Share synchronously from the tap. Never include a page URL, title or caption.
    try {
      setShareFailed(false);
      await navigator.share({ files: [file] });
    } catch (error) {
      if (!(error instanceof Error && error.name === 'AbortError')) setShareFailed(true);
    }
  }

  return (
    <div className="mt-2 max-w-2xl space-y-2">
      {result && playing && (
        // A local blob URL already contains the final animated frames.
        // eslint-disable-next-line @next/next/no-img-element
        <img className="max-h-[60vh] max-w-full rounded-xl" src={result.url} alt="Generated GIF" />
      )}
      {attempt > 0 && !result && !failed && <p role="status">Preparing GIF on this device…</p>}
      {failed && <p role="alert">GIF conversion failed on this device. You can still use the MP4.</p>}
      {failed && automatic && <video controls playsInline className="w-full rounded-xl" src={src} />}
      <div className="flex flex-wrap gap-2">
        {result && <>
          {result.shareable && <button type="button" className={action} onClick={() => share(result.file)}>Share GIF</button>}
          <a className={action} href={result.url} download={result.file.name}>Download GIF</a>
          <button type="button" className={action} onClick={() => setPlaying(value => !value)}>
            {playing ? 'Hide animation' : 'Play GIF'}
          </button>
        </>}
        {(!attempt || failed) && <button type="button" className={action} onClick={() => { setFailed(false); setAttempt(n => n + 1); }}>
          {failed ? 'Retry conversion' : 'Export looping GIF · up to 8s'}
        </button>}
        {downloadUrl && <a className={action} href={downloadUrl} download="video.mp4">Download MP4</a>}
      </div>
      {shareFailed && <p role="alert">Sharing didn’t work. Download the GIF and attach it in your app.</p>}
    </div>
  );
}
