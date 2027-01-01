'use client';

export interface BuildSnapshot {
  status: 'queued' | 'running' | 'completed' | 'failed' | 'cancelled';
  phase: string;
  progress: number;
  available: boolean;
  plan?: unknown;
  files?: Array<{ path: string; content: string }>;
}

// Read-only checkpoint display. No builder controls, previews or generated markup.
export function BuildProgressView({ snapshot }: { snapshot: BuildSnapshot }) {
  return <div className="grid gap-4 py-3 text-xs md:grid-cols-2">
    <section className="min-w-0"><h3 className="mb-1 font-semibold">Plan</h3>
      <pre className="max-h-56 overflow-auto whitespace-pre-wrap break-words">
        {snapshot.plan ? JSON.stringify(snapshot.plan, null, 2) : 'Waiting for the plan…'}
      </pre>
    </section>
    <section className="min-w-0"><h3 className="mb-1 font-semibold">Code</h3>
      {Array.isArray(snapshot.files) && snapshot.files.length ? snapshot.files.map((file, i) =>
        <details key={file.path + i} open={i === 0}>
          <summary className="cursor-pointer break-words">{String(file.path)}</summary>
          <pre className="max-h-56 overflow-auto">{String(file.content)}</pre>
        </details>) : 'Waiting for files…'}
    </section>
  </div>;
}
