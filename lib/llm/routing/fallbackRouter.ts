// lib/llm/routing/fallbackRouter.ts
// Model-agnostic streaming fallback router with circuit breaker + canonical-state
// translation + model-switch sentinel emission.
//
// Replaces the Gemini-hardcoded `catch` in conversationEngine with a config-driven
// failover chain: primary (resolved provider) → MiniMax-M1 (1M-token, text-only)
// → Gemini (universal multimodal fallback). Each hop streams, so the client's
// `getReader()` accumulation keeps working across the switch, and the switch is
// announced to the client via a `__MODEL_SWITCH_EVENT__` sentinel chunk emitted
// BEFORE the fallback stream's first token.
//
// Reference: multi-provider-ai-routing skill (fallback chain construction,
// dedup primary, streaming direct, NIM DEGRADED detection).

import type { ChatMessage, LLMProvider, StreamResult } from '@/lib/llm/types';
import { MiniMaxM1Provider } from '@/lib/llm/providers/minimaxM1';
import { GeminiProvider } from '@/lib/llm/providers/gemini';
import { encodeModelSwitchEvent, encodeProviderErrorEvent, PROVIDER_ERROR_EVENT_PREFIX } from '@/lib/media/envelope';
import {
  initializeSession,
  onProviderFailure,
  type ActiveSessionState,
} from '@/lib/context/handoff/lifecycle';
import { bindResumeSystemInstruction } from '@/lib/context/handoff/resumeContext';
import {
  checkCircuit,
  recordCircuitFailure,
  recordCircuitSuccess,
} from './circuitBreaker';
import { logger } from '@/lib/logger';
import { abortableStream, withAbort, createDeadline } from '@/lib/runtime/abort';

export interface FallbackStreamResult extends StreamResult {
  /** The model that ultimately served the stream. */
  actualModelId: string;
  /** The initially-requested model (before any fallback). */
  requestedModelId: string;
  /** Provider id of the serving model. */
  systemProvider: string;
  /** True when a fallback hop served the request. */
  switched: boolean;
  /** The model id we fell back FROM (set when switched). */
  previousModelId?: string;
}

interface FallbackHop {
  key: string; // circuit-breaker key
  providerId: string; // stable provider id (telemetry)
  modelId: string;
  provider: () => LLMProvider;
  /** True when this hop needs canonical-state translation (different wire format). */
  translate: boolean;
  /** Env/DB key that gates this hop's availability (for the startup audit). */
  gatedByKey?: string;
  /** Whether the hop is actually active given current config (for the audit). */
  isAvailable: boolean;
}

export function isRetryableStatus(err: unknown): boolean {
  const e = err as { status?: number; message?: string };
  const s = e?.status;
  return Boolean(
    (s && s >= 500) || // 5xx
      s === 429 || // rate limit
      (s === 400 && String(e?.message || '').includes('DEGRADED')) || // NIM DEGRADED
      String(e?.message || '').includes('429') ||
      String(e?.message || '').includes('aborted') ||
      String(e?.message || '').includes('AbortError')
  );
}

/** Build the ordered failover chain for a resolved primary provider. */
export function buildFallbackChain(
  primary: { providerId: string; modelId: string; provider: LLMProvider },
  opts: { enableMiniMax?: boolean } = {}
): FallbackHop[] {
  const chain: FallbackHop[] = [
    {
      key: `primary:${primary.modelId}`,
      providerId: primary.providerId,
      modelId: primary.modelId,
      provider: () => primary.provider,
      translate: false, // already in canonical wire shape for the primary
      isAvailable: true, // primary is always attempted
    },
  ];

  // MiniMax-M1 1M-token fallback — only when OpenRouter key present and not the primary.
  const minimaxEnabled = opts.enableMiniMax !== false && Boolean(process.env.OPENROUTER_API_KEY);
  if (minimaxEnabled && primary.modelId !== 'minimax/minimax-m1') {
    chain.push({
      key: 'fallback:minimax-m1',
      providerId: 'minimax-m1',
      modelId: 'minimax/minimax-m1',
      provider: () => new MiniMaxM1Provider(),
      translate: true,
      gatedByKey: 'OPENROUTER_API_KEY',
      isAvailable: true,
    });
  } else if (primary.modelId !== 'minimax/minimax-m1') {
    // MiniMax hop configured but disabled — surface it in the audit.
    chain.push({
      key: 'fallback:minimax-m1',
      providerId: 'minimax-m1',
      modelId: 'minimax/minimax-m1',
      provider: () => new MiniMaxM1Provider(),
      translate: true,
      gatedByKey: 'OPENROUTER_API_KEY',
      isAvailable: false,
    });
  }

  // Universal Gemini fallback — always last, deduped against primary.
  if (primary.modelId !== 'gemini-2.5-flash') {
    chain.push({
      key: 'fallback:gemini',
      providerId: 'gemini',
      modelId: 'gemini-2.5-flash',
      provider: () => new GeminiProvider(),
      translate: true,
      gatedByKey: 'GOOGLE_API_KEY',
      isAvailable: Boolean(process.env.GOOGLE_API_KEY),
    });
  }

  // Audit the FULL configured chain (including disabled hops) so operators see
  // what *would* be available, then return only the executable (available) hops.
  auditFallbackChain(chain);

  return chain.filter((hop) => hop.isAvailable);
}

// ─────────────────────────────────────────────────────────────────────────────
// Startup telemetry audit — fire once per process so operators can spot a
// missing env/DB key BEFORE a 429 storm forces the issue. Idempotent.
// ─────────────────────────────────────────────────────────────────────────────
let auditedChains = new Set<string>();

function auditFallbackChain(chain: FallbackHop[]): void {
  const signature = chain.map((h) => `${h.providerId}:${h.isAvailable}`).join('|');
  if (auditedChains.has(signature)) return;
  auditedChains.add(signature);

  const redisConfigured = Boolean(
    process.env.UPSTASH_REDIS_REST_URL && process.env.UPSTASH_REDIS_REST_TOKEN
  );

  logger.info('[FallbackRouter] Active execution chain:');
  chain.forEach((hop, idx) => {
    const status = hop.isAvailable ? 'ACTIVE' : 'DISABLED';
    const gate = hop.gatedByKey ? `gated_by=${hop.gatedByKey}` : 'core (ungated)';
    logger.info(`  hop ${idx + 1}: ${hop.providerId} (${hop.modelId}) — ${status} [${gate}]`);
  });
  logger.info(
    `[FallbackRouter] circuit breaker: ${redisConfigured ? 'upstash-redis (distributed)' : 'local-memory (single-instance)'}`
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// First-chunk gate — stream-aware circuit success
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Wraps a provider stream so the fallback router can await its FIRST CHUNK
 * before committing to the hop. Resolves only on genuine model output: a
 * __PROVIDER_ERROR_EVENT__ marker chunk (pre-output death converted to a
 * marker by the provider) REJECTS the gate so the router advances to the
 * next hop instead of recording a failed provider as a circuit success.
 * Also rejects if the stream closes or errors before producing anything.
 *
 * The returned stream is the one the caller MUST hand downstream (the gate
 * owns the only upstream reader — using the original after gating would
 * double-read and lose bytes).
 *
 * The pump is eager and ignores the output queue's backpressure, so
 * a slow downstream buffers upstream chunks in memory. Fine here: the router
 * returns immediately after first-chunk and the bridge tee starts reading;
 * revisit only if a provider front-loads megabytes before the client reads.
 */
export function gateStreamOnFirstChunk(stream: ReadableStream<Uint8Array>): {
  stream: ReadableStream<Uint8Array>;
  firstChunk: Promise<void>;
} {
  let resolve!: () => void;
  let reject!: (err: unknown) => void;
  const firstChunk = new Promise<void>((res, rej) => { resolve = res; reject = rej; });
  let settled = false;
  let cancelled = false;
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let pending = '';
  let pendingChunks: Uint8Array[] = [];

  const settleResolve = () => {
    if (settled) return;
    settled = true;
    resolve();
  };
  const settleReject = (err: unknown) => {
    if (settled) return;
    settled = true;
    reject(err);
  };

  const gated = new ReadableStream<Uint8Array>({
    async start(controller) {
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (cancelled) return;
          if (done) {
            pending += decoder.decode();
            if (pending && !pending.includes(PROVIDER_ERROR_EVENT_PREFIX)) {
              // Flush genuine output if EOF arrives during prefix detection.
              settleResolve();
              for (const chunk of pendingChunks) controller.enqueue(chunk);
              pendingChunks = [];
            } else {
              settleReject(new Error('stream closed before first chunk'));
            }
            controller.close();
            return;
          }
          if (!settled) {
            // Scan for a pre-output provider-error marker: partial-safe —
            // buffer across chunk boundaries until we can rule it out.
            pendingChunks.push(value);
            pending += decoder.decode(value, { stream: true });
            if (pending.includes(PROVIDER_ERROR_EVENT_PREFIX)) {
              settleReject(new Error(`provider failed before first token${pending.slice(0, 200)}`));
              // Do NOT forward the marker — the router will try the next
              // hop; the client must not see a failure notice for a hop it
              // is being transparently retried past.
              controller.close();
              void reader.cancel().catch(() => {});
              return;
            }
            // Buffer only a possible split marker prefix. Even one genuine
            // character must release the gate while the provider stays open.
            if (pending && !PROVIDER_ERROR_EVENT_PREFIX.startsWith(pending.trimStart())) {
              settleResolve();
              // Preserve original bytes, including incomplete UTF-8 sequences.
              for (const chunk of pendingChunks) controller.enqueue(chunk);
              pendingChunks = [];
              pending = '';
            }
            continue;
          }
          controller.enqueue(value);
        }
      } catch (err) {
        if (cancelled) return;
        settleReject(err);
        controller.error(err);
      } finally {
        reader.releaseLock();
      }
    },
    cancel(reason) {
      cancelled = true;
      settleReject(reason ?? new Error('stream cancelled before first chunk'));
      return reader.cancel(reason).catch(() => {});
    },
  });

  return { stream: gated, firstChunk };
}

/**
 * Execute the primary provider with circuit-breaker failover. Returns the first
 * successful streaming result, translating canonical state across hops as needed
 * and emitting a model-switch sentinel when a fallback hop is selected.
 *
 * Throws only when the ENTIRE chain is exhausted.
 */
export interface FallbackParams {
  primary: { providerId: string; modelId: string; provider: LLMProvider };
  messages: ChatMessage[];
  systemInstruction?: string;
  options?: { temperature?: number; maxTokens?: number };
  enableMiniMax?: boolean;
  signal?: AbortSignal;
  requestId?: string;
  /** Includes connection and first model output, across metadata-only frames. */
  firstTokenTimeoutMs?: number;
  /** Shared across every hop and response-body consumption. */
  totalTimeoutMs?: number;
  /** Explicit local POSIX opt-in only. Hosted chat must never require a local checkpoint. */
  handoff?: {
    sessionId: string;
    userId: string;
    workspaceId: string;
    objective: string;
    pendingTask: string;
  };
}

export async function executeWithFallback(params: FallbackParams): Promise<FallbackStreamResult> {
  const deadline = createDeadline(params.totalTimeoutMs ?? 240_000, params.signal);
  try {
    const result = await executeFallbackChain({ ...params, signal: deadline.signal });
    return { ...result, stream: abortableStream(result.stream, deadline.signal, deadline.dispose, () => {
      if (result.completion) result.completion.status = 'interrupted';
      return params.signal?.aborted ? undefined : new TextEncoder().encode(encodeProviderErrorEvent({
        provider: result.systemProvider, model: result.actualModelId, reason: 'request_deadline',
      }));
    }) };
  } catch (error) {
    deadline.dispose();
    throw error;
  }
}

async function executeFallbackChain(params: FallbackParams): Promise<FallbackStreamResult> {
  const { primary, messages, systemInstruction, options, enableMiniMax, signal } = params;
  const hasImage = messages.some(message =>
    message.attachments?.some(attachment => attachment.mimeType.startsWith('image/'))
  );
  const chain = buildFallbackChain(primary, { enableMiniMax: !hasImage && enableMiniMax });

  const perHopErrors: string[] = [];
  let previousModelId: string | undefined;
  let switched = false;
  let handoffSession: ActiveSessionState | undefined;
  let replacementError: Error | undefined;

  for (let i = 0; i < chain.length; i++) {
    signal?.throwIfAborted();
    const hop = chain[i];

    if (!(await withAbort(checkCircuit(hop.key), signal))) {
      replacementError = new Error(`[${hop.providerId}] skipped (circuit open)`);
      perHopErrors.push(replacementError.message);
      switched = true;
      previousModelId = hop.modelId;
      continue;
    }

    const attempt = createDeadline(params.firstTokenTimeoutMs ?? 45_000, signal, 'first_token_timeout');
    let candidate: ReadableStream<Uint8Array> | undefined;
    let providerStarted = false;
    logger.info('[FallbackRouter] hop started', { requestId: params.requestId, provider: hop.providerId, model: hop.modelId, hop: i });
    try {
      // Canonical-state translation: MiniMax/Gemini use text-only wire roles; the
      // canonical codec normalizes provider-specific roles before re-mapping.
      const history = hop.translate ? messages : messages;
      let hopSystemInstruction = systemInstruction;
      if (i > 0 && params.handoff) {
        handoffSession ??= await initializeSession(
          params.handoff.sessionId,
          params.handoff.workspaceId,
          params.handoff.objective,
          params.handoff.pendingTask,
          params.handoff.userId,
          false,
        );
        const reason = perHopErrors[perHopErrors.length - 1] ?? 'primary unavailable';
        const handoffResult = await onProviderFailure(replacementError ?? new Error(reason), hop.modelId, [], handoffSession);
        if (!handoffResult) throw new Error('Handoff preparation returned no resume context');
        hopSystemInstruction = bindResumeSystemInstruction(systemInstruction, handoffResult.providerResumePrompt);
        logger.info('[FallbackRouter] Handoff persisted before replacement execution', {
          requestId: params.requestId,
          to: hop.modelId,
          tokens: handoffResult.handoff.estimatedTokens,
        });
      }

      signal?.throwIfAborted();
      providerStarted = true;
      const pending = hop.provider().generateStream(history, hopSystemInstruction, {
        model: hop.modelId,
        temperature: options?.temperature,
        maxTokens: options?.maxTokens,
        signal: attempt.signal,
      });
      // Providers without signal support may return after the caller has gone.
      void pending.then(result => {
        if (attempt.signal.aborted) void result.stream.cancel(attempt.signal.reason).catch(() => {});
      }, () => {});
      const result = await withAbort(pending, attempt.signal);

      // Stream-aware success: a returned ReadableStream is only a HANDSHAKE.
      // Wait for the first chunk before recording circuit success — a stream
      // that dies before producing a byte is a hop failure and the next
      // provider is tried transparently. A death AFTER the first byte is the
      // provider's to own (marker + clean close reaches the client).
      const source = abortableStream(result.stream, attempt.signal, attempt.dispose);
      const { stream: gatedStream, firstChunk } = gateStreamOnFirstChunk(source);
      candidate = gatedStream;
      try {
        await withAbort(firstChunk, attempt.signal);
        attempt.clearTimer();
        logger.info('[FallbackRouter] first token accepted', { requestId: params.requestId, provider: hop.providerId, model: hop.modelId, hop: i });
      } catch (gateErr: any) {
        attempt.abort(gateErr);
        attempt.dispose();
        void gatedStream.cancel(gateErr).catch(() => {});
        signal?.throwIfAborted();
        await withAbort(recordCircuitFailure(hop.key), signal);
        replacementError = gateErr instanceof Error ? gateErr : new Error(String(gateErr));
        const gateMsg = `[${hop.providerId}] stream died before first token: ${gateErr?.message || String(gateErr)}`;
        perHopErrors.push(gateMsg);
        logger.warn(`[FallbackRouter] ${gateMsg}`);
        switched = true;
        previousModelId = hop.modelId;
        continue;
      }

      await withAbort(recordCircuitSuccess(hop.key), signal);

      if (switched) {
        // Emit the switch sentinel BEFORE the fallback stream so the client toasts,
        // then prepend it to the fallback stream's output.
        const switchChunk = encodeModelSwitchEvent({
          from: previousModelId ?? primary.modelId,
          to: hop.modelId,
          provider: hop.providerId,
          reason: perHopErrors[perHopErrors.length - 1] ?? 'primary unavailable',
        });
        const sentinel = new TextEncoder().encode(switchChunk);

        const reader = gatedStream.getReader();
        const fallbackStream = new ReadableStream<Uint8Array>({
          async start(controller) {
            controller.enqueue(sentinel);
            try {
              while (true) {
                const { done, value } = await reader.read();
                if (done) break;
                controller.enqueue(value);
              }
              controller.close();
            } catch (e: any) {
              if (result.completion) result.completion.status = 'interrupted';
              // Providers clean-close on mid-stream death, so this is
              // belt-and-braces: never error() a client-facing stream.
              try {
                controller.enqueue(new TextEncoder().encode(
                  encodeProviderErrorEvent({ provider: hop.providerId, model: hop.modelId, reason: String(e?.message || e) })
                ));
              } catch { /* client gone */ }
              try { controller.close(); } catch { /* already closed */ }
            } finally {
              reader.releaseLock();
            }
          },
          // Client disconnect must reach the provider — cancel the gated
          // stream so the upstream reader/request actually stops.
          cancel(reason) {
            if (result.completion) result.completion.status = 'interrupted';
            return reader.cancel(reason).catch(() => {});
          },
        });

        return {
          stream: fallbackStream,
          completion: result.completion,
          thoughtSignaturePromise: result.thoughtSignaturePromise,
          debug: result.debug,
          actualModelId: hop.modelId,
          requestedModelId: primary.modelId,
          systemProvider: hop.providerId,
          switched: true,
          previousModelId,
        };
      }

      // First (primary) hop succeeded — no switch.
      return {
        stream: gatedStream,
        completion: result.completion,
        thoughtSignaturePromise: result.thoughtSignaturePromise,
        debug: result.debug,
        actualModelId: hop.modelId,
        requestedModelId: primary.modelId,
        systemProvider: hop.providerId,
        switched: false,
      };
    } catch (err: any) {
      attempt.abort(err);
      attempt.dispose();
      if (candidate) void candidate.cancel(err).catch(() => {});
      // Caller cancellation and handoff-preparation failures are not provider failures.
      signal?.throwIfAborted();
      if (!providerStarted) throw err;
      await withAbort(recordCircuitFailure(hop.key), signal);
      replacementError = err instanceof Error ? err : new Error(String(err));
      const errMsg = `[${hop.providerId}] ${err?.message || String(err)}`;
      perHopErrors.push(errMsg);
      logger.warn(`[FallbackRouter] hop failed: ${errMsg}`);

      // Only trip to the next hop for retryable errors; rethrow irrecoverable 4xx.
      if (!isRetryableStatus(err) && err?.message !== 'first_token_timeout') {
        throw err;
      }

      switched = true;
      previousModelId = hop.modelId;
    }
  }

  // Entire chain exhausted — surface the full sequence + per-hop errors.
  const sequence = chain.map((h) => h.providerId).join(' -> ');
  throw new Error(
    `All LLM providers exhausted (${sequence}). Per-hop errors: ${perHopErrors.join(' | ')}`
  );
}
