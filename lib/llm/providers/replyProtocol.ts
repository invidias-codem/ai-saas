import { logger } from '@/lib/logger';
import { encodeProviderErrorEvent } from '@/lib/media/envelope';
import type { StreamCompletionState } from '../types';

type Failure = 'token_limit' | 'unexpected_finish' | 'invalid_frame' | 'missing_stop' |
  'empty_output' | 'missing_done' | 'stream_interrupted' | 'cancelled';

// The provider adapter supplies only public text and normalized stop signals.
// A normal transport close alone cannot authorize persistence or settlement.
export function replyProtocol(provider: string, model: string, started: number, maxTokens?: number) {
  const completion: StreamCompletionState = { status: 'pending' };
  let failure: Failure | undefined;
  let stopped = false;
  let firstVisibleMs: number | undefined;
  let ended = false;
  const encoder = new TextEncoder();

  function reject(reason: Failure) {
    failure ??= reason;
    completion.status = 'interrupted';
  }

  function text(value: unknown, controller: ReadableStreamDefaultController<Uint8Array>) {
    if (value == null || value === '' || ended || failure) return false;
    if (typeof value !== 'string' || stopped) {
      reject('invalid_frame');
      return false;
    }
    if (firstVisibleMs === undefined) {
      if (!value.trim()) return false;
      firstVisibleMs = Date.now() - started;
    }
    controller.enqueue(encoder.encode(value));
    return true;
  }

  function stop(reason: unknown, expected: 'stop' | 'STOP') {
    if (reason == null) return;
    if (reason === expected) stopped = true;
    else reject(reason === 'length' || reason === 'MAX_TOKENS' ? 'token_limit' : 'unexpected_finish');
  }

  function end(controller?: ReadableStreamDefaultController<Uint8Array>, problem?: Failure) {
    if (ended) return;
    ended = true;
    if (problem) reject(problem);
    else if (!stopped) reject('missing_stop');
    else if (firstVisibleMs === undefined) reject('empty_output');
    if (!failure && completion.status === 'pending') completion.status = 'completed';
    // One record per served stream. No prompts, model text or provider error bodies.
    logger.info('[LLM] reply outcome', {
      provider, model, maxTokens, firstVisibleMs: firstVisibleMs ?? null,
      elapsedMs: Date.now() - started, outcome: failure ?? completion.status,
    });
    if (!controller) return;
    if (failure && (firstVisibleMs !== undefined || failure === 'stream_interrupted')) {
      controller.enqueue(encoder.encode(encodeProviderErrorEvent({ provider, model, reason: failure })));
    }
    controller.close();
  }

  return { completion, text, stop, end, reject };
}
