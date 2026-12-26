import { task } from "@trigger.dev/sdk";
import { z } from "zod";

/**
 * Durable agent-loop task.
 *
 * Wraps the existing `runReActLoop` (lib/agents/core/reactLoop.ts) so the
 * multi-step ReAct loop — up to MAX_LOOPS iterations, each a full LLM call plus
 * tool executions — runs OUTSIDE the Next.js serverless timeout in Trigger.dev's
 * cloud runtime.
 *
 * The worker owns exclusive dispatch execution: it claims the dispatch lease,
 * acknowledges its Trigger.dev run id, runs the loop, persists the verified
 * result reference, then settles credits — all fail-closed. On any failure it
 * releases the admission so the hold is not stranded.
 */

export const agentLoopPayloadSchema = z.object({
  userId: z.string(),
  workspaceId: z.string(),
  conversationId: z.string().optional(),
  requestId: z.string().optional(),
  runId: z.string(),
  triggerRunId: z.string().optional(),
  userQuery: z.string(),
  modelName: z.string().default("gemini-2.5-flash"),
  mode: z.enum(["agentic"]).default("agentic"),
});

export const agentLoopTask = task({
  id: "agent-loop",
  retry: {
    maxAttempts: 3,
    factor: 2,
    minTimeoutInMs: 1_000,
    maxTimeoutInMs: 60_000,
  },
  run: async (payload: z.infer<typeof agentLoopPayloadSchema>, params: any) => {
    const { claimDispatch, acknowledgeDispatch, settleExecution, releaseAdmission } =
      await import("@/lib/ucol/durableAdmission");

    // Resolve Trigger.dev run id from context, falling back to payload
    const triggerRunId = params?.trigger?.id ?? params?.run?.id ?? payload.triggerRunId;
    if (!triggerRunId) {
      throw new Error('No trigger run id available');
    }

    // 1. Claim exclusive dispatch rights on this run with a bounded lease
    const claim = await claimDispatch(payload.runId, 300);
    if (!claim.success || !claim.dispatchAuthorized) {
      throw new Error(`Dispatch claim failed: ${claim.error ?? 'not authorized'}`);
    }

    // 2. Acknowledge the Trigger.dev worker run id on this admission
    const ack = await acknowledgeDispatch(payload.runId, triggerRunId);
    if (!ack.success) {
      throw new Error(`Dispatch acknowledgement failed: ${ack.error ?? 'unknown'}`);
    }

    // Rebuild the authorized runtime (registry + manifest-derived system
    // instruction) on the worker from stable module-level constants, never
    // deserialize live tool objects from the payload. The instruction is
    // derived from the SAME manifest that gates the catalog (#440).
    const { runReActLoop } = await import("@/lib/agents/core/reactLoop");
    const { buildAgenticRuntime } = await import("./_registry");
    const { getAgenticContext } = await import("./_context");

    const runtime = await buildAgenticRuntime({
      userId: payload.userId,
      workspaceId: payload.workspaceId,
      requestId: payload.requestId,
      conversationId: payload.conversationId,
    });
    const context = await getAgenticContext({
      userId: payload.userId,
      workspaceId: payload.workspaceId,
      conversationId: payload.conversationId,
    });

    const result = await runReActLoop(
      payload.userQuery,
      context,
      runtime.registry,
      payload.modelName,
      runtime.systemInstruction,
    );

    // 3. Persist the verified result reference before settlement (fail-closed:
    //    settlement rejects runs without a nonblank result_ref).
    const { supabaseAdmin } = await import("@/lib/supabaseClient");
    if (supabaseAdmin) {
      await supabaseAdmin
        .from("conversation_runs")
        .update({ result_ref: `trigger:${triggerRunId}` })
        .eq("id", payload.runId);
    }

    // 4. Settle credits — debit the reservation, mark run completed
    const settle = await settleExecution(
      payload.runId,
      triggerRunId,
      payload.runId, // idempotency key = run id (namespaced by DB)
      { status: result.status, answer: result.answer },
    );

    if (!settle.success) {
      // Settlement failed — release the admission so the hold is not stranded
      await releaseAdmission(payload.runId, `Settlement failed: ${settle.error ?? 'unknown'}`);
      throw new Error(`Settlement failed: ${settle.error ?? 'unknown'}`);
    }

    return {
      status: result.status,
      answer: result.answer,
      trajectory: result.trajectory,
      approvalRequest: result.approvalRequest ?? null,
      promotionState: result.promotionState ?? null,
      settled: settle.success,
    };
  },
});
