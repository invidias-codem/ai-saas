import { createDeadline, withAbort } from '@/lib/runtime/abort';
import type { StreamCompletionState } from '@/lib/llm/types';
import { encodeReprintFrame, type ReprintFrame } from './reprintProtocol';

export interface ReprintAttempt {
  stream?: ReadableStream;
  completion?: StreamCompletionState;
  failure?: string;
}

export function cleanReprintText(text: string): string {
  return text.replace(/__MODEL_SWITCH_EVENT__:[^\n]*\n?/g, '')
    .replace(/__PROVIDER_ERROR_EVENT__:[^\n]*\n?/g, '')
    .replace(/<thought_signature>[\s\S]*?<\/thought_signature>/gi, '');
}

/**
 * One logical retry, only after a cleanly drained, explicitly interrupted
 * prepared text attempt with visible output. The callback is server-created.
 * No retry after ambiguous EOF, read exceptions, cancellation or action events.
 * The outcome contains only the last attempt, never the discarded prefix.
 */
export function createReprintStream<T extends ReprintAttempt>(options: {
  first: T;
  retry: (signal: AbortSignal) => Promise<T>;
  signal: AbortSignal;
  retryBefore: number;
  retryTimeoutMs?: number;
}) {
  const lifetime = new AbortController();
  const forward = () => lifetime.abort(options.signal.reason);
  options.signal.addEventListener('abort', forward, { once: true });
  if (options.signal.aborted) forward();
  let result = options.first;
  let resolveOutcome!: (value: { result: T; text: string; completed: boolean; reprintRequested: boolean }) => void;
  const outcome = new Promise<{ result: T; text: string; completed: boolean; reprintRequested: boolean }>(resolve => { resolveOutcome = resolve; });

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const emit = (frame: ReprintFrame) => {
        lifetime.signal.throwIfAborted();
        controller.enqueue(encodeReprintFrame(frame));
      };
      const consume = async (attempt: T, signal: AbortSignal) => {
        if (!attempt.stream || attempt.failure || !attempt.completion) {
          void attempt.stream?.cancel().catch(() => {});
          return '';
        }
        const decoder = new TextDecoder();
        const reader = attempt.stream.getReader();
        let text = '';
        const add = (part: string) => {
          if (!part) return;
          text += part;
          emit({ kind: 'delta', text: part });
        };
        let drained = false;
        try {
          for (;;) {
            const { value, done } = await withAbort(reader.read(), signal);
            signal.throwIfAborted();
            if (done) break;
            add(decoder.decode(value, { stream: true }));
          }
          add(decoder.decode());
          drained = true;
          return text;
        } finally {
          if (!drained) void reader.cancel(signal.reason).catch(() => {});
          reader.releaseLock();
        }
      };
      void (async () => {
        let completed = false;
        let reprintRequested = false;
        let text = '';
        let retryDeadline: ReturnType<typeof createDeadline> | undefined;
        try {
          let raw = await consume(result, lifetime.signal);
          text = cleanReprintText(raw);
          if (result.completion?.status === 'interrupted' && text.trim()
            && !/__MEDIA_EVENT__|__APPROVAL_EVENT__/.test(raw)
            && !lifetime.signal.aborted && Date.now() < options.retryBefore) {
            emit({ kind: 'reset' });
            reprintRequested = true;
            text = '';
            retryDeadline = createDeadline(options.retryTimeoutMs ?? 75_000, lifetime.signal, 'reprint_deadline');
            const pending = options.retry(retryDeadline.signal);
            // Dispose a late stream from a dependency that ignored cancellation.
            const attemptSignal = retryDeadline.signal;
            void pending.then(late => {
              if (attemptSignal.aborted) void late.stream?.cancel(attemptSignal.reason).catch(() => {});
            }, () => {});
            result = await withAbort(pending, attemptSignal);
            raw = await consume(result, attemptSignal);
            text = cleanReprintText(raw);
            attemptSignal.throwIfAborted();
          }
          lifetime.signal.throwIfAborted();
          completed = !result.failure && result.completion?.status === 'completed' && Boolean(text.trim());
        } catch {
          completed = false;
        } finally {
          retryDeadline?.dispose();
          options.signal.removeEventListener('abort', forward);
          if (!lifetime.signal.aborted) {
            emit({ kind: 'terminal', status: completed ? 'completed' : 'interrupted' });
            controller.close();
          } else {
            completed = false;
            // Cancellation may have already closed the controller.
            try { controller.error(lifetime.signal.reason); } catch {}
          }
          resolveOutcome({ result, text: completed ? text : '', completed, reprintRequested });
        }
      })();
    },
    cancel(reason) { lifetime.abort(reason); },
  });
  return { stream, outcome };
}
