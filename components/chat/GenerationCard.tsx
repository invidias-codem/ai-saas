'use client';

import { useEffect, useState } from 'react';
import { buildArchive, buildReference, type BuildReference } from '@/components/weaver-genesis/deliverGeneration';
import { conversationEndpoint, operationHeaders } from '@/lib/ucol/routing/weaverTransport';
import { BuildProgressView, type BuildSnapshot } from './BuildProgressView';

export function useBuildReferences(owner: string | undefined, workspace: string | null, conversationId: string) {
  const key = owner && workspace && conversationId ? 'weaver:builds:' + JSON.stringify([owner, workspace, conversationId]) : '';

  type ScopedState = { key: string; items: BuildReference[]; dirty: boolean; epoch: number };
  function restore(scope: string, epoch: number): ScopedState {
    if (!scope || typeof window === 'undefined') return { key: scope, items: [], dirty: false, epoch };
    try {
      const stored = JSON.parse(sessionStorage.getItem(scope) || '[]');
      return { key: scope, items: buildReference.array().max(5).parse(stored), dirty: false, epoch };
    } catch {
      return { key: scope, items: [], dirty: false, epoch };
    }
  }
  const [state, setState] = useState<ScopedState>(() => restore(key, 0));

  // Conditionally adopt new scope before committing children. No storage writes.
  if (state.key !== key) {
    setState(restore(key, state.epoch + 1));
  }
  const epoch = state.epoch;

  // Persist to sessionStorage after local edits. Kept outside the functional
  // updater so the updater stays pure and side effects never run during render
  // evaluation (including React StrictMode double-render).
  useEffect(() => {
    if (!key || key !== state.key || !state.dirty) return;
    try { sessionStorage.setItem(key, JSON.stringify(state.items)); } catch { /* Keep this tab usable. */ }
  }, [key, state]);

  // Hide old references during a scope change. Discard callbacks from other scopes.
  return {
    items: key && state.key === key ? state.items : [],
    add: (ref: BuildReference) => setState(prev => !key || prev.key !== key || prev.epoch !== epoch ? prev : ({
      key, epoch, dirty: true,
      items: [ref, ...prev.items.filter(r => r.buildId !== ref.buildId)].slice(0, 5),
    })),
    dismiss: (ref: BuildReference) => setState(prev => !key || prev.key !== key || prev.epoch !== epoch ? prev : ({
      key, epoch, dirty: true,
      items: prev.items.filter(r => r.buildId !== ref.buildId),
    })),
  };
}

export function fetchBuildStatus(conversationId: string, reference: BuildReference, details?: boolean, signal?: AbortSignal) {
  return fetch(conversationEndpoint, {
    method: 'POST', cache: 'no-store', signal,
    headers: { 'Content-Type': 'application/json', ...operationHeaders('status') },
    body: JSON.stringify({ conversationId, requestId: reference.requestId,
      ...(details === undefined ? {} : { observe: { buildId: reference.buildId, details } }) }),
  });
}

export function GenerationCard({ reference, conversationId, dismiss }: {
  reference: BuildReference; conversationId: string; dismiss: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [snapshot, setSnapshot] = useState<BuildSnapshot>();
  const [message, setMessage] = useState('');
  const [attempt, retry] = useState(0);
  const [downloading, setDownloading] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let polls = 0;
    async function observe() {
      try {
        const response = await fetchBuildStatus(conversationId, reference, open, controller.signal);
        if (!response.ok) throw new Error();
        const row: BuildSnapshot = await response.json();
        if (controller.signal.aborted) return;
        setSnapshot(row);
        setMessage('');
        if (row.status !== 'running' && row.status !== 'queued') return;
        if (++polls >= 180) { setMessage('Still waiting. Check status when ready.'); return; }
        timer = setTimeout(observe, open ? 3500 : 8000);
      } catch {
        if (!controller.signal.aborted) setMessage('Status unavailable. No new build was submitted.');
      }
    }
    void observe();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [reference, conversationId, open, attempt]);

  async function download() {
    setDownloading(true);
    try {
      const response = await fetchBuildStatus(conversationId, reference);
      if (response.status !== 200 || !response.headers.get('Content-Type')?.includes('text/event-stream')) throw new Error();
      const url = URL.createObjectURL(await buildArchive(response));
      const link = document.createElement('a');
      link.download = 'weaver-project.zip';
      link.href = url;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
      setMessage('');
    } catch { setMessage('Archive unavailable. Check the build status before trying again.'); }
    finally { setDownloading(false); }
  }
  const terminal = snapshot && !['queued', 'running'].includes(snapshot.status);
  return <section aria-label="Code Builder progress" className="my-1 rounded-xl border bg-card px-3 text-sm">
    <div className="flex flex-wrap items-center gap-x-4">
      <span role="status" className="mr-auto">Code Builder · {terminal ? snapshot.status : snapshot?.phase ?? 'Checking'}
        {snapshot && ' · ' + snapshot.progress + '%'}</span>
      <button className="min-h-11 underline" type="button" aria-expanded={open} onClick={() => setOpen(!open)}>
        {open ? 'Hide' : 'View progress'}
      </button>
      {snapshot?.available && <button type="button" className="min-h-11 underline" disabled={downloading}
        onClick={download}>{downloading ? 'Preparing…' : 'Download ZIP'}</button>}
      {(terminal || message) && <button type="button" className="min-h-11" onClick={dismiss}>Dismiss</button>}
    </div>
    {snapshot?.status === 'completed' && !snapshot.available &&
      <p role="status">The build finished without a complete archive.</p>}
    {message && <p role="status">{message} <button type="button" className="underline" onClick={() => retry(n => n + 1)}>Check status</button></p>}
    {open && snapshot && <BuildProgressView snapshot={snapshot} />}
  </section>;
}
