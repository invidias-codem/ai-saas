// lib/llm/providers/minimaxM1.ts
// MiniMax-M1 1M-token context fallback provider, served through OpenRouter.
//
// MiniMax-M1 is text-only with a ~1M-token context window — the "zero-loss"
// fallback tier that can absorb a full conversation when lower-context primary
// models rate-limit or degrade. Routed via OpenRouter (self-hosted AIML is not
// configured in this repo; OPENROUTER_API_KEY is a first-class provider).
//
// Streaming contract matches LLMProvider.generateStream(): returns a
// ReadableStream<Uint8Array> (OpenAI-compatible SSE parsed into plain text), so
// it pipes cleanly through conversationEngine's TransformStream.

import { ChatMessage, CompletionOptions, LLMProvider, StreamResult } from '../types';
import { logger } from '@/lib/logger';
import { withAbort } from '@/lib/runtime/abort';
import { replyProtocol } from './replyProtocol';

const MINIMAX_M1_MODEL = 'minimax/minimax-m1';

// 1M-token context: generous max_tokens (OpenRouter caps per-model; fall back gracefully).
const DEFAULT_MAX_TOKENS = 64_000;

function apiKey(): string {
  return process.env.OPENROUTER_API_KEY || '';
}

export class MiniMaxM1Provider implements LLMProvider {
  id = 'minimax-m1';
  name = 'MiniMax-M1 (1M context)';

  private assertConfigured(): void {
    if (!apiKey()) {
      throw new Error(
        '[MiniMaxM1Provider] OPENROUTER_API_KEY is not set. MiniMax-M1 fallback is unavailable.'
      );
    }
  }

  async generateStream(
    messages: ChatMessage[],
    systemInstruction?: string,
    options: CompletionOptions = {}
  ): Promise<StreamResult> {
    this.assertConfigured();

    const modelId = options.model || MINIMAX_M1_MODEL;

    // Canonical wire format: text-only roles. 'model'/'bot' collapse to 'assistant'.
    const formattedMessages = messages.map((msg) => ({
      role: msg.role === 'model' || msg.role === 'bot' ? 'assistant' : msg.role,
      content: msg.text,
    }));

    if (systemInstruction) {
      formattedMessages.unshift({ role: 'system', content: systemInstruction });
    }

    // Split lifecycle: connect timeout cleared the moment headers arrive; the
    // budget signal persists through streaming so a stuck stream dies at the
    // total budget. Mid-stream death closes cleanly (marker + close), never
    // error() — that faults the client HTTP response (Vercel 500s).
    const CONNECT_TIMEOUT_MS = Number(process.env.NIM_CONNECT_TIMEOUT_MS ?? 30_000);
    const IDLE_TIMEOUT_MS = Number(process.env.NIM_IDLE_TIMEOUT_MS ?? 60_000);
    const TOTAL_BUDGET_MS = Number(process.env.NIM_TOTAL_STREAM_BUDGET_MS ?? 240_000);
    const connectController = new AbortController();
    const budgetController = new AbortController();
    const streamSignal = AbortSignal.any([budgetController.signal, ...(options.signal ? [options.signal] : [])]);
    const connectTimer = setTimeout(() => connectController.abort(new Error('connect_timeout')), CONNECT_TIMEOUT_MS);
    const budgetTimer = setTimeout(() => budgetController.abort(new Error('total_budget')), TOTAL_BUDGET_MS);
    const started = Date.now();

    let response: Response;
    try {
      response = await fetch('https://openrouter.ai/api/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey()}`,
        },
        body: JSON.stringify({
          model: modelId,
          messages: formattedMessages,
          max_tokens: options.maxTokens ?? DEFAULT_MAX_TOKENS,
          temperature: options.temperature ?? 0.7,
          top_p: options.topP ?? 0.95,
          stream: true,
        }),
        signal: AbortSignal.any([connectController.signal, streamSignal]),
      });
      clearTimeout(connectTimer); // headers arrived — body runs on budget only
    } catch (err: any) {
      clearTimeout(connectTimer);
      clearTimeout(budgetTimer);
      const isTimeout = err?.name === 'AbortError' || err?.name === 'TimeoutError' || String(err?.message || err).includes('aborted');
      logger.error('[MiniMaxM1Provider] request failed', { model: modelId, isTimeout, error: err?.message || String(err) });
      throw new Error(`MiniMax-M1 request failed${isTimeout ? ' (timeout)' : ''}: ${err?.message ?? String(err)}`);
    }

    const upstreamLatencyMs = Date.now() - started;

    if (!response.ok) {
      const errText = await withAbort(response.text(), streamSignal).catch(() => '');
      clearTimeout(budgetTimer);
      const trimmed = errText.slice(0, 500);
      logger.error(`[MiniMaxM1Provider] HTTP ${response.status}: ${trimmed}`, { model: modelId, upstreamLatencyMs });
      // Preserve status so the router can classify 429/5xx vs 4xx.
      const e = new Error(`MiniMax-M1 error (${response.status}): ${trimmed}`) as Error & { status?: number };
      e.status = response.status;
      throw e;
    }

    if (!response.body) {
      clearTimeout(budgetTimer);
      throw new Error('[MiniMaxM1Provider] Empty response body.');
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder('utf-8', { fatal: true });
    let buffer = '';
    let terminal = false;
    const reply = replyProtocol(this.id, modelId, started, options.maxTokens ?? DEFAULT_MAX_TOKENS);
    const { completion } = reply;
    let idleTimer: ReturnType<typeof setTimeout> | undefined;
    const clearIdle = () => clearTimeout(idleTimer);
    const finish = (reason?: unknown) => {
      if (terminal) return;
      terminal = true;
      clearIdle();
      clearTimeout(budgetTimer);
      budgetController.abort(reason ?? new Error('stream_complete'));
      // Never await cancellation: a broken upstream must not block fallback.
      void reader.cancel(reason).catch(() => {}).finally(() => reader.releaseLock());
    };
    const parseLine = (line: string, controller: ReadableStreamDefaultController<Uint8Array>): number => {
      line = line.trim();
      if (!line.startsWith('data:')) return 0;
      const payload = line.slice(5).trim();
      if (payload === '[DONE]') {
        finish();
        reply.end(controller);
        return 0;
      }
      const json = JSON.parse(payload);
      if (json?.error) throw new Error('MiniMax stream error');
      const choices = json?.choices;
      if (json?.usage && (choices == null || (Array.isArray(choices) && !choices.length))) return 0;
      const choice = Array.isArray(choices) && choices.length === 1 ? choices[0] : undefined;
      if (!choice || typeof choice !== 'object' || Array.isArray(choice) ||
          (choice.index != null && choice.index !== 0) ||
          (choice.delta != null && (typeof choice.delta !== 'object' || Array.isArray(choice.delta))) ||
          choice.delta?.tool_calls?.length || choice.delta?.function_call) {
        reply.reject('invalid_frame');
        return 0;
      }
      // A transport sentinel alone cannot authorize payment. Only visible text
      // followed by an explicit stop and [DONE] can complete this text-only reply.
      const emitted = reply.text(choice.delta?.content, controller);
      reply.stop(choice.finish_reason, 'stop');
      return emitted ? 1 : 0;
    };
    const stream = new ReadableStream<Uint8Array>({
      async pull(controller) {
        // Metadata, heartbeats and split frames produce no downstream bytes.
        // Keep reading within this pull until output or a terminal condition.
        try {
          let emitted = 0;
          while (!terminal && emitted === 0) {
            idleTimer = setTimeout(() => budgetController.abort(new Error('idle_timeout')), IDLE_TIMEOUT_MS);
            const { done, value } = await withAbort(reader.read(), streamSignal);
            clearIdle();
            if (terminal) return;
            streamSignal.throwIfAborted();
            buffer += done ? decoder.decode() : decoder.decode(value, { stream: true });
            let idx: number;
            while (!terminal && (idx = buffer.indexOf('\n')) >= 0) {
              const line = buffer.slice(0, idx);
              buffer = buffer.slice(idx + 1);
              emitted += parseLine(line, controller);
            }
            if (done && !terminal) {
              if (buffer.trim()) parseLine(buffer, controller);
              if (!terminal) { finish(); reply.end(controller, 'missing_done'); }
            }
          }
        } catch (err: unknown) {
          if (terminal) return;
          finish(err);
          reply.end(controller, err instanceof SyntaxError ? 'invalid_frame' : 'stream_interrupted');
        }
      },
      cancel(reason) { finish(reason); reply.end(undefined, 'cancelled'); },
    });

    return {
      stream,
      completion,
      debug: { model: modelId, provider: this.id, upstreamLatencyMs },
    };
  }
}
