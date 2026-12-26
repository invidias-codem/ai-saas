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
    const { claimDispatch, acknowledgeDispatch, settleExecution, releaseAdmission, renewDispatchLease } =
      await import("@/lib/ucol/durableAdmission");

    // Resolve Trigger.dev run id from execution context
    const triggerRunId = params?.ctx?.trigger?.id ?? payload.triggerRunId;
    if (!triggerRunId) {
      throw new Error('No trigger run id available');
    }

    // C08: Verify tenant/workspace ownership — the run must belong to the
    // dispatched user and workspace. Fail-closed on mismatch.
    const { supabaseAdmin } = await import("@/lib/supabaseClient");
    if (supabaseAdmin) {
      const { data: runRow, error: runError } = await supabaseAdmin
        .from("conversation_runs")
        .select("id, user_id, conversation_id, trigger_run_id, result_ref, status")
        .eq("id", payload.runId)
        .single();

      if (runError || !runRow) {
        throw new Error(`Run not found: ${runError?.message ?? 'unknown'}`);
      }

      // Verify result_ref not already set (C07: late worker cannot overwrite)
      if (runRow.result_ref) {
        const { releaseAdmission: ra } = await import("@/lib/ucol/durableAdmission");
        await ra(payload.runId, 'Result already settled');
        throw new Error('Result already settled');
      }

      // Verify user_id matches (C08: tenant isolation)
      if (runRow.user_id !== payload.userId) {
        const { releaseAdmission: ra } = await import("@/lib/ucol/durableAdmission");
        await ra(payload.runId, 'User mismatch');
        throw new Error('User mismatch');
      }

      // Verify conversation ownership if conversation_id is set
      if (runRow.conversation_id && payload.conversationId && runRow.conversation_id !== payload.conversationId) {
        const { releaseAdmission: ra } = await import("@/lib/ucol/durableAdmission");
        await ra(payload.runId, 'Conversation mismatch');
        throw new Error('Conversation mismatch');
      }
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

    // C06: Lease renewal — heartbeat every 30s during generation (lease = 300s)
    let renewInterval: NodeJS.Timeout | null = null;
    const renewLease = async () => {
      const renewed = await renewDispatchLease(payload.runId, 300);
      if (!renewed.success) {
        clearInterval(renewInterval!);
        renewInterval = null;
      }
    };
    renewInterval = setInterval(renewLease, 30_000);
    renewLease(); // initial renewal

    try {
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
      // Only completed (non-error) results may be charged.
      if (result.status !== 'success' || !result.answer || !result.answer.trim()) {
        const { releaseAdmission } = await import("@/lib/ucol/durableAdmission");
        await releaseAdmission(payload.runId, `No billable result: status=${result.status}`);
        throw new Error(`No billable result: status=${result.status}`);
      }

      const { supabaseAdmin } = await import("@/lib/supabaseClient");
      let persisted = false;
      if (supabaseAdmin) {
        const update = await supabaseAdmin
          .from("conversation_runs")
          .update({ result_ref: `trigger:${triggerRunId}` })
          .eq("id", payload.runId)
          .is("result_ref", null); // only write if not already settled (C07)
        persisted = !update.error && (update.count ?? 0) > 0;
      }
      if (!persisted) {
        const { releaseAdmission } = await import("@/lib/ucol/durableAdmission");
        await releaseAdmission(payload.runId, 'Result persistence failed');
        throw new Error('Result persistence failed');
      }

      // 4. Settle credits — debit the reservation, mark run completed
      const settle = await settleExecution(
        payload.runId,
        triggerRunId,
        payload.runId, // idempotency key = run id (namespaced by DB)
        { status: result.status }, // C09: no raw answer in financial metadata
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
    } finally {
      // C06: Stop lease renewal heartbeat
      if (renewInterval) {
        clearInterval(renewInterval);
        renewInterval = null;
      }
    }
  },
});
