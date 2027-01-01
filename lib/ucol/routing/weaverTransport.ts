export const conversationEndpoint = '/api/weaver/conversation';
export type Operation = 'chat' | 'attach' | 'sign' | 'approval' | 'generate' | 'suggest' | 'status';

export function operationHeaders(operation: Operation) {
  return { 'X-Weaver-Operation': operation };
}

// Poll only the authenticated application boundary. Never follow a provider URL,
// resubmit a paid operation or put a prompt in a query string.
export async function awaitWeaverResult(response: Response, conversationId: string, signal?: AbortSignal, attempts = 160) {
  if (response.status !== 202) return response;
  const { requestId } = await response.json();
  if (typeof requestId !== 'string') throw new Error('Missing job receipt.');
  for (let i = 0; i < attempts; i++) {
    await new Promise(resolve => setTimeout(resolve, i < 4 ? 2000 : 6000));
    signal?.throwIfAborted();
    if (navigator.onLine === false) throw new Error('Offline. Reopen this conversation after reconnecting to check the result.');
    const result = await fetch(conversationEndpoint, {
      method: 'POST', headers: { ...operationHeaders('status'), 'Content-Type': 'application/json' },
      body: JSON.stringify({ conversationId, requestId }), signal, cache: 'no-store',
    });
    if (result.status !== 202) return result;
  }
  throw new Error('Still waiting for the worker. Check this conversation before trying again.');
}
