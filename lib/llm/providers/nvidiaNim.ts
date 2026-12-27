import { ChatMessage, CompletionOptions, LLMProvider, StreamResult, StreamCompletionState } from "../types";
import { foldToolCallDeltas, type NimToolCall } from "../toolCallTypes";
import { logger } from "@/lib/logger";
import { nvidiaNimConfig } from "@/lib/env";
import { withAbort } from "@/lib/runtime/abort";
import { encodeProviderErrorEvent } from "@/lib/media/envelope";

import { NIM_MODEL_CODE, NIM_MODEL_NEMOTRON_ULTRA, NIM_MODEL_SUPER_VL, NIM_MODEL_OMNI, supportsNimImage } from '../weaverModels';
export { NIM_MODEL_CODE, NIM_MODEL_NEMOTRON_ULTRA } from '../weaverModels';
// Retain the old import for external code clients only.
export const NIM_MODEL_DEEPSEEK_V4_PRO = NIM_MODEL_NEMOTRON_ULTRA;

function formatMessage(msg: ChatMessage, modelId: string) {
  const role = msg.role === 'model' || msg.role === 'bot' ? 'assistant' : msg.role;
  if (!msg.attachments?.length) return { role, content: msg.text };
  if (role !== 'user' || (modelId !== NIM_MODEL_SUPER_VL && modelId !== NIM_MODEL_OMNI)) {
    throw new Error('This model cannot process the attached media');
  }
  const parts = msg.attachments.map(({ base64Data, mimeType }) => {
    // The conversation boundary resolves and bounds owned objects before this point.
    if (!base64Data || !supportsNimImage(mimeType)) throw new Error('Unsupported image payload');
    return { type: 'image_url', image_url: { url: `data:${mimeType};base64,${base64Data}` } };
  });
  return { role, content: [{ type: 'text', text: msg.text }, ...parts] };
}

export interface NvidiaNimCallOptions extends CompletionOptions {
  /** Legacy request for internal reasoning. Private deltas are discarded. */
  includeReasoning?: boolean;
  /** Reasoning effort passthrough for models that support it. */
  reasoningEffort?: 'low' | 'medium' | 'high' | 'max';
  /** Per-request timeout override (ms). Falls back to NIM_REQUEST_TIMEOUT_MS env or 120s. */
  timeoutMs?: number;
}

export class NvidiaNimProvider implements LLMProvider {
  id = "nvidia-nim";
  name = "NVIDIA NIM";

  private readonly apiKey: string;
  private readonly baseUrl: string;

  constructor(apiKey?: string, baseUrl?: string) {
    const cfg = nvidiaNimConfig();
    this.apiKey = apiKey ?? cfg?.apiKey ?? "";
    this.baseUrl = baseUrl ?? cfg?.baseUrl ?? "https://integrate.api.nvidia.com/v1";
    if (!this.apiKey) {
      logger.warn("[NvidiaNimProvider] NVIDIA_API_KEY is not set — requests will fail at call time.");
    }
  }

  private assertConfigured(): void {
    if (!this.apiKey) {
      throw Object.assign(new Error('NVIDIA is not configured'), { status: 503 });
    }
  }

  /**
   * Non-streaming tool-calling completion (OpenAI-compatible).
   *
   * Used by the agentic ReAct loop, which walks a DAG of tool calls and needs
   * the complete tool_calls set up-front (streaming accumulation can't satisfy
   * this cleanly). Hits /chat/completions with stream:false, tools, tool_choice.
   */
  async chatWithTools(
    messages: Array<Record<string, unknown>>,
    params: {
      systemInstruction?: string;
      model?: string;
      tools?: import('../toolCallTypes').NimToolSpec[];
      tool_choice?: import('../toolCallTypes').NimToolChoice;
      maxTokens?: number;
      temperature?: number;
    } = {}
  ): Promise<{ content: string; toolCalls: NimToolCall[]; model: string }> {
    this.assertConfigured();
    const modelId = params.model || NIM_MODEL_CODE;

    // Pass messages through as-is (they already follow the OpenAI shape:
    // role/content/tool_calls/tool_call_id). Normalize a `text` field if present.
    const formattedMessages = messages.map((msg) => {
      if (msg.role === 'model') msg.role = 'assistant';
      if (typeof msg.text === 'string' && msg.content === undefined) {
        msg.content = msg.text;
        delete msg.text;
      }
      return msg;
    });
    if (params.systemInstruction) {
      formattedMessages.unshift({ role: 'system', content: params.systemInstruction });
    }

    const body: Record<string, unknown> = {
      model: modelId,
      messages: formattedMessages,
      max_tokens: params.maxTokens ?? 4096,
      temperature: params.temperature ?? 0.7,
      top_p: 0.95,
      stream: false,
      ...(params.tools?.length ? { tools: params.tools, tool_choice: params.tool_choice ?? "auto" } : {}),
    };

    const controller = new AbortController();
    const timeoutMs = Number(process.env.NIM_REQUEST_TIMEOUT_MS ?? 50_000);
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    const json = await (async () => {
      try {
        const response = await fetch(`${this.baseUrl.replace(/\/$/, '')}/chat/completions`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${this.apiKey}` },
          body: JSON.stringify(body),
          signal: controller.signal,
        });
        if (!response.ok) {
          await response.body?.cancel();
          throw new Error(`NVIDIA NIM tool-call error (${response.status})`);
        }
        return await response.json();
      } finally {
        clearTimeout(timer);
      }
    })();
    const message = json?.choices?.[0]?.message ?? {};
    const content: string = message.content ?? '';
    const toolCalls: NimToolCall[] = Array.isArray(message.tool_calls)
      ? message.tool_calls.map((tc: any) => ({
          id: tc.id ?? '',
          type: 'function',
          function: { name: tc.function?.name ?? '', arguments: tc.function?.arguments ?? '{}' },
        }))
      : [];

    const reason = json?.choices?.[0]?.finish_reason;
    if (toolCalls.length
      ? reason !== 'tool_calls' || toolCalls.some(call => !call.id || !call.function.name)
      : reason !== 'stop' || typeof content !== 'string' || !content.trim()) {
      throw new Error('NVIDIA NIM returned an incomplete agent response');
    }
    return { content, toolCalls, model: modelId };
  }

  async generateStream(
    messages: ChatMessage[],
    systemInstruction?: string,
    options: NvidiaNimCallOptions = {}
  ): Promise<StreamResult> {
    this.assertConfigured();

    const modelId = options.model || NIM_MODEL_NEMOTRON_ULTRA;
    const formattedMessages = messages.map(msg => formatMessage(msg, modelId));

    if (systemInstruction) {
      formattedMessages.unshift({ role: 'system', content: systemInstruction });
    }

    const body: Record<string, unknown> = {
      model: modelId,
      messages: formattedMessages,
      max_tokens: options.maxTokens ?? 4096,
      temperature: options.temperature ?? 0.7,
      top_p: options.topP ?? 0.95,
      stream: true,
    };

    // Tool-calling (OpenAI-compatible): pass tools + tool_choice when requested.
    if (options.tools && options.tools.length > 0) {
      body.tools = options.tools;
      body.tool_choice = options.tool_choice ?? "auto";
    }

    // Nemotron uses enable_thinking in chat_template_kwargs.
    // In quick mode the fallback must stay fast too. A different
    // provider never receives NIM-specific settings.
    body.chat_template_kwargs = {
      enable_thinking: options.includeReasoning === true || (options.enableThinking === true &&
        (modelId === NIM_MODEL_NEMOTRON_ULTRA || modelId === NIM_MODEL_SUPER_VL)),
    };
    if (options.reasoningEffort) {
      body.reasoning_effort = options.reasoningEffort;
    }

    // ── Stream lifecycle: split timeouts, never error() the client stream ──
    // A single wall-clock abort timer killed healthy streams mid-flight, and
    // streamController.error() faulted the HTTP response itself (Vercel
    // FUNCTION_INVOCATION_FAILED 500s). Split into: connection timeout
    // (cleared once headers arrive), idle-between-chunks timeout (reset on
    // every chunk), total stream budget (default 240s, fits Fluid's 300s).
    // Mid-stream death: log + structured __PROVIDER_ERROR_EVENT__ marker +
    // clean close. Pre-first-token death still throws so the fallback router
    // can hop.
    const CONNECT_TIMEOUT_MS = Number(process.env.NIM_CONNECT_TIMEOUT_MS ?? 30_000);
    const IDLE_TIMEOUT_MS = Number(process.env.NIM_IDLE_TIMEOUT_MS ?? 60_000);
    const TOTAL_BUDGET_MS = Number(process.env.NIM_TOTAL_STREAM_BUDGET_MS ?? 240_000);
    const perRequestTimeoutMs = options.timeoutMs; // legacy per-request override caps the TOTAL budget
    const totalBudgetMs = perRequestTimeoutMs ?? TOTAL_BUDGET_MS;

    let response: Response;
    const started = Date.now();
    // Connect timeout: a cancelable controller whose timer is cleared the
    // moment headers arrive — the signal must NOT stay attached to the body
    // (a 30s signal would kill healthy long streams).
    const connectController = new AbortController();
    const budgetController = new AbortController();
    const connectTimer = setTimeout(() => connectController.abort(new Error('connect_timeout')), CONNECT_TIMEOUT_MS);
    const budgetTimer = setTimeout(() => budgetController.abort(new Error('total_budget')), totalBudgetMs);
    const streamSignal = AbortSignal.any([connectController.signal, budgetController.signal, ...(options.signal ? [options.signal] : [])]);
    try {
      response = await fetch(`${this.baseUrl.replace(/\/$/, '')}/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${this.apiKey}`,
        },
        body: JSON.stringify(body),
        signal: streamSignal,
      });
      clearTimeout(connectTimer); // headers arrived — body runs on budget only
    } catch (err: any) {
      clearTimeout(connectTimer);
      clearTimeout(budgetTimer);
      const elapsed = Date.now() - started;
      const isTimeout = err?.name === 'AbortError' || err?.name === 'TimeoutError' || String(err?.message || err).includes('aborted');
      logger.error(`[NvidiaNimProvider] request failed after ${elapsed}ms`, {
        model: modelId,
        elapsed,
        isTimeout,
        error: err?.message || String(err),
      });
      options.signal?.throwIfAborted();
      throw Object.assign(new Error('NVIDIA NIM request failed'), { status: 503 });
    }

    const upstreamLatencyMs = Date.now() - started;
    logger.info(`[NvidiaNimProvider] upstream response ${response.status}`, {
      model: modelId,
      upstreamLatencyMs,
      status: response.status,
    });

    if (!response.ok) {
      let errText = '';
      try {
        errText = await withAbort(response.text(), streamSignal);
      } finally {
        clearTimeout(budgetTimer);
        budgetController.abort(new Error('http_error'));
      }
      const trimmed = errText.slice(0, 500);
      const isDegraded = response.status === 400 && trimmed.includes('DEGRADED');
      const error = new Error(`NVIDIA NIM error (${response.status})${isDegraded ? ' [DEGRADED]' : ''}`);
      Object.assign(error, { status: response.status, retryAfter: response.headers.get('retry-after') });
      throw error;
    }

    if (!response.body) {
      clearTimeout(budgetTimer);
      budgetController.abort(new Error('empty_body'));
      throw new Error('[NvidiaNimProvider] Empty response body.');
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    const encoder = new TextEncoder();
    let buffer = '';
    let firstChunk = true;
    let terminal = false;
    const completion: StreamCompletionState = { status: 'pending' };
    let doneReceived = false;
    const toolCalls: NimToolCall[] = [];
    let idleTimer: ReturnType<typeof setTimeout> | undefined;
    const clearIdle = () => clearTimeout(idleTimer);
    const finish = (reason?: unknown) => {
      if (terminal) return;
      terminal = true;
      if (completion.status === 'pending') {
        // Only [DONE] with actual output produced establishes verified completion.
        // An empty stream ending with [DONE] is interrupted — no billable output.
        completion.status = doneReceived && reason === undefined && !firstChunk ? 'completed' : 'interrupted';
      }
      clearIdle();
      clearTimeout(budgetTimer);
      logger.info('[NvidiaNimProvider] stream finished', {
        model: modelId, elapsedMs: Date.now() - started, producedOutput: !firstChunk,
        reason: reason instanceof Error ? reason.message : reason === undefined ? 'complete' : String(reason),
      });
      budgetController.abort(reason ?? new Error('stream_complete'));
      // Never await cancellation: a broken upstream must not block fallback.
      void reader.cancel(reason).catch(() => {}).finally(() => reader.releaseLock());
    };
    const parseLine = (line: string, controller: ReadableStreamDefaultController<Uint8Array>): number => {
      line = line.trim();
      if (!line.startsWith('data:')) return 0;
      const payload = line.slice(5).trim();
      if (payload === '[DONE]') {
        doneReceived = true;
        finish();
        controller.close();
        return 0;
      }
      let json;
      try { json = JSON.parse(payload); } catch { completion.status = 'interrupted'; return 0; }
      if (json.error) throw new Error('NIM stream error');
      const delta = json.choices?.[0]?.delta ?? {};
      // NVIDIA places finish_reason at the choice level alongside delta,
      // not inside delta. Token-limit truncation is interrupted, never
      // verified completion — even if [DONE] follows.
      const reason = json.choices?.[0]?.finish_reason;
      if (reason != null && reason !== 'stop') {
        completion.status = 'interrupted';
      }
      if (firstChunk && typeof delta.content === 'string' && delta.content.trim()) {
        firstChunk = false;
        logger.info(`[NvidiaNimProvider] TTFT ${Date.now() - started}ms`, {
          model: modelId, ttft: Date.now() - started, upstreamLatencyMs,
        });
      }
      let emitted = 0;
      // Private reasoning and empty deltas cannot commit a fallback hop.
      if (typeof delta.content === 'string' && delta.content && !firstChunk) {
        controller.enqueue(encoder.encode(delta.content));
        emitted++;
      }
      if (delta.tool_calls) {
        const folded = foldToolCallDeltas(toolCalls, delta.tool_calls);
        toolCalls.splice(0, toolCalls.length, ...folded);
      }
      return emitted;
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
            buffer += done ? decoder.decode() : decoder.decode(value, { stream: true });
            let idx: number;
            while (!terminal && (idx = buffer.indexOf('\n')) >= 0) {
              const line = buffer.slice(0, idx);
              buffer = buffer.slice(idx + 1);
              emitted += parseLine(line, controller);
            }
            if (done && !terminal) {
              if (buffer.trim()) parseLine(buffer, controller);
              if (!terminal) { finish(); controller.close(); }
            }
          }
        } catch (err: unknown) {
          if (terminal) return;
          finish(err);
          const reason = streamSignal.aborted ? 'stream_aborted' : 'stream_interrupted';
          logger.error(`[NvidiaNimProvider] stream ended early: ${reason}`);
          controller.enqueue(encoder.encode(encodeProviderErrorEvent({ provider: 'nvidia-nim', model: modelId, reason })));
          controller.close();
        }
      },
      cancel(reason) { completion.status = 'interrupted'; finish(reason); },
    });

    return {
      stream,
      completion,
      debug: { model: modelId, provider: this.id, upstreamLatencyMs },
      ...(toolCalls.length > 0 ? { toolCalls } : {}),
    };
  }
}
