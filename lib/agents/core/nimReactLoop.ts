import { logger } from '@/lib/logger';
import { AgentContext, ToolResult, TrajectoryStep } from './types';
import { ToolRegistry } from './registry';
import { withPromotionGate, NeedsApprovalError } from '@/lib/cli/promotionPrompt';
import type { QuarantineArtifact } from '@/lib/execution/sandboxManager';
import { NvidiaNimProvider, NIM_MODEL_CODE } from '@/lib/llm/providers/nvidiaNim';
import { buildToolChoice } from './openaiTools';
import type { NimToolCall, NimToolSpec } from '@/lib/llm/toolCallTypes';

const MAX_LOOPS = 7;
const CIRCUIT_BREAKER_THRESHOLD = 3;

export interface ReActResult {
  answer: string;
  trajectory: TrajectoryStep[];
  status: 'success' | 'max_loops' | 'error' | 'halted_for_approval';
  approvalRequest?: { approvalId: string; toolName: string; params: any };
  promotionState?: {
    sessionId: string;
    artifacts: QuarantineArtifact[];
    rejectionCount: number;
    circuitBreakerTripped: boolean;
  };
}

function stripThinkingBlocks(text: string): string {
  return text.replace(/<(think|thinking)>[\s\S]*?(?:<\/\1>|$)/gi, '').trim();
}

// Screen the whole proposed turn before the first sibling can run. This is
// structural validation only. The registry still authorizes every invocation.
function validateCalls(calls: NimToolCall[], registry: ToolRegistry, specs: NimToolSpec[], seen: Set<string>) {
  return calls.map(call => {
    const name = call.function.name;
    const tool = registry.getTool(name);
    if (!tool || !specs.some(spec => spec.function.name === name) || seen.has(call.id)) {
      throw new Error('Invalid tool proposal');
    }
    const args: unknown = JSON.parse(call.function.arguments);
    if (!args || typeof args !== 'object' || Array.isArray(args) || !tool.schema.safeParse(args).success) {
      throw new Error('Invalid tool input');
    }
    seen.add(call.id);
    return { call, args };
  });
}

/**
 * NIM-backed ReAct loop (OpenAI-compatible tool-calling).
 *
 * Provider-agnostic replacement for the Gemini-Vertex-coupled `runReActLoop`.
 * Walks the same DAG: model proposes tool_calls → execute via ToolRegistry →
 * feed results back as `role:"tool"` messages → repeat until final answer.
 *
 * Preserves the exact approval gate, durable-approval, quarantine-promotion,
 * and circuit-breaker semantics of `reactLoop.ts`, but transports tool traffic
 * as OpenAI `tool_calls` / `role:"tool"` rather than Gemini `functionCall` /
 * `functionResponse` Parts.
 */
export async function runNimReactLoop(
  userQuery: string,
  context: AgentContext,
  registry: ToolRegistry,
  modelName: string = NIM_MODEL_CODE,
  systemInstruction?: string,
): Promise<ReActResult> {
  const provider = new NvidiaNimProvider();
  const toolSpecs: NimToolSpec[] = registry.getToolsForOpenAI();

  const trajectory: TrajectoryStep[] = [];
  const seen = new Set<string>();
  let loopCount = 0;
  let consecutiveFailures = 0;

  // OpenAI-compatible message history (role/content/tool_calls/tool_call_id).
  const messages: Array<Record<string, unknown>> = [
    ...(context.history ?? []).flatMap(turn =>
      (turn?.role === 'user' || turn?.role === 'assistant') && typeof turn.content === 'string'
        ? [{ role: turn.role, content: turn.content }] : []),
    { role: 'user', content: userQuery },
  ];

  let pendingApproval: ReActResult['approvalRequest'] | undefined;

  while (loopCount < MAX_LOOPS) {
    loopCount++;

    if (consecutiveFailures >= CIRCUIT_BREAKER_THRESHOLD) {
      logger.warn(`[NimReActLoop] Circuit breaker triggered after ${consecutiveFailures} failures.`);
      const metaPrompt = `CRITICAL: The previous approach failed ${consecutiveFailures} times. Pivot your strategy. Do NOT repeat the same tool/arguments. Verify your assumptions.`;
      const lastMsg = messages[messages.length - 1];
      if (lastMsg?.role === 'user' && typeof lastMsg.content === 'string') {
        lastMsg.content += `\n\n${metaPrompt}`;
      } else {
        messages.push({ role: 'user', content: metaPrompt });
      }
    }

    let content: string;
    let toolCalls: NimToolCall[];
    let proposals: ReturnType<typeof validateCalls>;

    try {
      const res = await provider.chatWithTools(
        messages,
        {
          systemInstruction,
          model: modelName,
          tools: toolSpecs,
          tool_choice: buildToolChoice(),
          maxTokens: 4096,
        },
      );
      content = stripThinkingBlocks(res.content);
      toolCalls = res.toolCalls;
      if (!toolCalls.length && !content) throw new Error('No visible answer');
      proposals = validateCalls(toolCalls, registry, toolSpecs, seen);
    } catch {
      // A JSON parser exception may contain sensitive argument values.
      logger.error('[NimReActLoop] Agent response failed or did not pass validation');
      return { answer: 'An internal error occurred during the agent loop.', trajectory, status: 'error' };
    }

    const hasToolCalls = toolCalls.length > 0;
    const thought = content || 'Calling tools…';

    trajectory.push({
      stepNumber: loopCount,
      timestamp: new Date().toISOString(),
      thought,
      action: { type: hasToolCalls ? 'tool_use' : 'final_answer' },
    });
    if (context.onStep) context.onStep(trajectory[trajectory.length - 1]);
    if (thought && context.onReasoning) context.onReasoning(thought);

    // No tool calls → final answer reached.
    if (!hasToolCalls) {
      return { answer: content, trajectory, status: 'success' };
    }

    // Append the assistant's tool_calls to history so the API round-trips correctly.
    messages.push({
      role: 'assistant',
      content: content || null,
      tool_calls: toolCalls.map((tc) => ({
        id: tc.id,
        type: 'function',
        function: { name: tc.function.name, arguments: tc.function.arguments },
      })),
    });

    // Execute each tool call, appending a `role:"tool"` result per call.
    let anyApproval = false;
    for (const { call: tc, args: toolArgs } of proposals) {
      const toolName = tc.function.name;

      let childSpan = context.rootSpan ? context.rootSpan.startChild({ name: `tool:${toolName}` }) : undefined;
      const toolStart = Date.now();

      let execResult: ToolResult;
      try {
        execResult = await registry.executeTool(toolName, toolArgs, context);
      } catch (error: any) {
        childSpan?.fail(error.message ?? String(error), { toolName });
        childSpan?.end({ metadata: { status: 'error', latencyMs: Date.now() - toolStart } });
        logger.warn(`[NimReActLoop] Tool Error: ${error.message}`);
        consecutiveFailures++;
        messages.push({ role: 'tool', tool_call_id: tc.id, content: JSON.stringify({ error: error.message }) });
        continue;
      }

      trajectory[trajectory.length - 1].action.toolName = toolName;
      trajectory[trajectory.length - 1].action.toolInput = toolArgs;

      if (execResult.userApprovalNeeded) {
        anyApproval = true;
        trajectory[trajectory.length - 1].observation = { status: 'pending_approval', summary: 'Halted for user approval' };
        if (context.onStep) context.onStep(trajectory[trajectory.length - 1]);

        const { registerDurableApproval } = await import('@/lib/execution/durableApprovalStore');
        const approvalId = await registerDurableApproval({
          userId: context.userId,
          toolName,
          workspaceId: context.workspaceId ?? null,
          input: toolArgs,
          context: {
            userId: context.userId,
            sessionId: context.sessionId,
            workspaceId: context.workspaceId ?? null,
            userRole: context.userRole,
            orgContext: context.orgContext,
            history: context.history,
            enableTelemetry: context.enableTelemetry,
          },
        });
        pendingApproval = { approvalId, toolName, params: toolArgs };
        // Suspend the entire turn. Sibling calls cannot run after a consent boundary.
        break;
      }

      if (execResult.success) {
        consecutiveFailures = 0;
        let outputString = JSON.stringify(execResult.data);
        if (outputString.length > 20000) {
          // Structural-safe truncation: keep 20k chars so data-heavy research
          // tools (CSV/JSON/table sources) don't starve the model of rows it
          // needs to render a full chart/table.
          outputString = outputString.substring(0, 20000) + `... [Truncated ${outputString.length - 20000} chars]`;
        }
        trajectory[trajectory.length - 1].observation = { status: 'success', data: execResult.data };
        if (context.onStep) context.onStep(trajectory[trajectory.length - 1]);
        messages.push({ role: 'tool', tool_call_id: tc.id, content: outputString });
      } else {
        logger.warn(`[NimReActLoop] Tool Error: ${execResult.error}`);
        consecutiveFailures++;
        trajectory[trajectory.length - 1].observation = { status: 'error', error: execResult.error };
        if (context.onStep) context.onStep(trajectory[trajectory.length - 1]);
        messages.push({ role: 'tool', tool_call_id: tc.id, content: JSON.stringify({ error: execResult.error }) });
      }
    }

    // If any tool halted for approval, surface the approval request and stop.
    if (anyApproval && pendingApproval) {
      return {
        answer: 'I need your approval to proceed with this action.',
        trajectory,
        status: 'halted_for_approval',
        approvalRequest: pendingApproval,
      };
    }
  }

  return { answer: 'Agent reached maximum loop limit without a final answer.', trajectory, status: 'max_loops' };
}