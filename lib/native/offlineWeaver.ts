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

interface Installation {
  runtime: LocalWeaver;
  revision: string;
  owners: WeakMap<OfflineTurn, OfflineScope>;
}

let installed: Installation | undefined;

// Only in-memory turns issued by this installation can re-enter the prompt.
// Neither a copied object nor matching revision text proves ownership.
export function offlineHistoryFor(scope: OfflineScope, history: readonly OfflineTurn[]): OfflineTurn[] {
  const bundle = installed;
  if (!bundle || bundle.runtime.revision !== bundle.revision) return [];
  return history.filter(turn => {
    const owner = bundle.owners.get(turn);
    return owner && owner.userId === scope.userId && owner.workspaceId === scope.workspaceId &&
      owner.conversationId === scope.conversationId && turn.revision === bundle.revision;
  });
}

export function registerOfflineWeaver(model: LocalWeaver) {
  if (model.family !== 'Weaver' || !model.revision.trim() || typeof model.generate !== 'function') {
    throw new Error('Invalid local Weaver model');
  }
  const installation: Installation = { runtime: model, revision: model.revision, owners: new WeakMap() };
  installed = installation;
  return () => { if (installed === installation) installed = undefined; };
}

export async function answerOffline(scope: OfflineScope, prompt: string, history: readonly OfflineTurn[],
  signal: AbortSignal): Promise<OfflineTurn> {
  const bundle = installed;
  if (!bundle || bundle.revision !== bundle.runtime.revision) throw new Error('You’re offline. The Weaver model isn’t installed on this device. Your draft is still here.');
  if (!scope.userId || !scope.workspaceId || !scope.conversationId || !prompt.trim()) {
    throw new Error('This conversation is unavailable offline.');
  }
  const owner = { ...scope };
  const controller = new AbortController();
  const stop = () => controller.abort();
  const timer = setTimeout(stop, 90000);
  signal.addEventListener('abort', stop, { once: true });
  try {
    signal.throwIfAborted();
    const aborted = new Promise<never>((_, reject) => {
      controller.signal.addEventListener('abort', () => reject(new Error('Stopped')), { once: true });
    });
    const result = await Promise.race([aborted, bundle.runtime.generate({
      ...owner, prompt, history: offlineHistoryFor(owner, history).slice(-8).map(turn => ({ ...turn })), signal: controller.signal,
    })]);
    if (bundle !== installed || bundle.revision !== bundle.runtime.revision || controller.signal.aborted ||
        result.complete !== true || !result.text.trim()) throw new Error('Incomplete');
    const turn = Object.freeze({ prompt, answer: result.text.trim(), revision: bundle.revision });
    bundle.owners.set(turn, owner);
    return turn;
  } catch {
    throw new Error('Local Weaver couldn’t finish. Your draft is still here.');
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', stop);
  }
}
