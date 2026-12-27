// Client only. The signed application bundle installs its local inference
// implementation here after verifying its own model artifact. No URL, remote
// provider, tool executor, background upload or persistent storage is used.
export interface OfflineScope {
  userId: string;
  workspaceId: string;
  conversationId: string;
}
export interface OfflineTurn {
  prompt: string;
  answer: string;
  revision: string;
}
export interface LocalWeaver {
  family: 'Weaver';
  revision: string;
  generate(input: OfflineScope & { prompt: string; history: readonly OfflineTurn[]; signal: AbortSignal }):
    Promise<{ text: string; complete: boolean }>;
}

let installed: LocalWeaver | undefined;

export function registerOfflineWeaver(model: LocalWeaver) {
  if (model.family !== 'Weaver' || !model.revision.trim() || typeof model.generate !== 'function') {
    throw new Error('Invalid local Weaver model');
  }
  installed = model;
  return () => { if (installed === model) installed = undefined; };
}

export async function answerOffline(scope: OfflineScope, prompt: string, history: readonly OfflineTurn[],
  signal: AbortSignal): Promise<OfflineTurn> {
  const runtime = installed;
  if (!runtime) throw new Error('You’re offline. The Weaver model isn’t installed on this device. Your draft is still here.');
  if (!scope.userId || !scope.workspaceId || !scope.conversationId || !prompt.trim()) {
    throw new Error('This conversation is unavailable offline.');
  }
  const controller = new AbortController();
  const stop = () => controller.abort();
  const timer = setTimeout(stop, 90000);
  signal.addEventListener('abort', stop, { once: true });
  try {
    signal.throwIfAborted();
    const aborted = new Promise<never>((_, reject) => {
      controller.signal.addEventListener('abort', () => reject(new Error('Stopped')), { once: true });
    });
    const result = await Promise.race([aborted, runtime.generate({
      ...scope, prompt, history: history.slice(-8).map(turn => ({ ...turn })), signal: controller.signal,
    })]);
    if (runtime !== installed || result.complete !== true || !result.text.trim()) throw new Error('Incomplete');
    return { prompt, answer: result.text.trim(), revision: runtime.revision };
  } catch {
    throw new Error('Local Weaver couldn’t finish. Your draft is still here.');
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', stop);
  }
}
