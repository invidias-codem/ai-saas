import { task } from "@trigger.dev/sdk";
import { z } from "zod";

/**
 * Durable agent-loop task.
 *
 * Wraps the existing `runReActLoop` (lib/agents/core/reactLoop.ts) so the
 * multi-step ReAct loop runs OUTSIDE the Next.js serverless timeout in
 * Trigger.dev's cloud runtime.
 *
 * The worker owns exclusive dispatch execution: it claims the dispatch lease,
 * acknowledges its Trigger.dev run id, runs the loop, persists the verified
 * result reference, then settles credits — all fail-closed. On any failure it
 * atomically marks the run failed AND releases reservation credits so nothing
 * is stranded.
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
    const { claimDispatch, acknowledgeDispatch, settleExecution, failExecutionAndRelease, renewDispatchLease } =
      await import("@/lib/ucol/durableAdmission");
    const { supabaseAdmin } = await import("@/lib/supabaseClient");

    // C02: Trigger.dev SDK 4.5.16 identity is ctx.run.id — no payload fallback.
    const triggerRunId = params?.ctx?.run?.id;
    if (!triggerRunId) {
      throw new Error('No trigger run id available');
    }

    // C08 + C10: Verify tenant/workspace ownership and check if already terminal.
    // If already completed (duplicate delivery), return idempotent success —
    // never override a completed execution with failed.
    if (supabaseAdmin) {
      const { data: runRow, error: runError } = await supabaseAdmin
        .from("conversation_runs")
        .select("id, user_id, workspace_id, conversation_id, trigger_run_id, result_ref, status")
        .eq("id", payload.runId)
        .single();

      if (runError || !runRow) {
        throw new Error(`Run not found: ${runError?.message ?? 'unknown'}`);
      }

      // C10: Duplicate delivery — already completed, return idempotent success.
      if (runRow.status === 'completed') {
        return {
          status: 'completed',
          answer: null,
          trajectory: [],
          approvalRequest: null,
          promotionState: null,
          settled: true,
        };
      }

      // Verify result_ref not already set by a different worker (C07)
      if (runRow.result_ref) {
        await failExecutionAndRelease(payload.runId, 'Result already settled');
        throw new Error('Result already settled');
      }

      // Verify user_id matches (C08: tenant isolation)
      if (runRow.user_id !== payload.userId) {
        await failExecutionAndRelease(payload.runId, 'User mismatch');
        throw new Error('User mismatch');
      }

      // Verify workspace_id matches (C08: tenant isolation)
      if (runRow.workspace_id !== payload.workspaceId) {
        await failExecutionAndRelease(payload.runId, 'Workspace mismatch');
        throw new Error('Workspace mismatch');
      }

      // Verify conversation ownership if conversation_id is set
      if (runRow.conversation_id && payload.conversationId && runRow.conversation_id !== payload.conversationId) {
        await failExecutionAndRelease(payload.runId, 'Conversation mismatch');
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
      await failExecutionAndRelease(payload.runId, 'Dispatch acknowledgement failed');
      throw new Error(`Dispatch acknowledgement failed: ${ack.error ?? 'unknown'}`);
    }

    // C06: Lease renewal — heartbeat every 30s during generation (lease = 300s)
    // If renewal fails, abort — lease expiry means worker is gone.
    let renewInterval: NodeJS.Timeout | null = null;
    let leaseHealthy = true;
    const renewLease = async () => {
      const renewed = await renewDispatchLease(payload.runId, 300);
      if (!renewed.success) {
        leaseHealthy = false;
        clearInterval(renewInterval!);
        renewInterval = null;
      }
    };
    renewInterval = setInterval(renewLease, 30_000);
    renewLease(); // initial renewal

    try {
      // Rebuild the authorized runtime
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

      // C06: If lease renewal failed during execution, abort
      if (!leaseHealthy) {
        await failExecutionAndRelease(payload.runId, 'Lease renewal failed');
        throw new Error('Lease renewal failed — worker may be stale');
      }

      // C04: Only completed (non-error) results may be charged.
      if (result.status !== 'success' || !result.answer || !result.answer.trim()) {
        await failExecutionAndRelease(payload.runId, `No billable result: status=${result.status}`);
        throw new Error(`No billable result: status=${result.status}`);
      }

      // 3b. Persist result_ref atomically, verify WE wrote it (C07)
      let weWroteIt = false;
      if (supabaseAdmin) {
        const { data: updatedRow, error: updateError } = await supabaseAdmin
          .from("conversation_runs")
          .update({ result_ref: `trigger:${triggerRunId}` })
          .eq("id", payload.runId)
          .is("result_ref", null) // only write if not already settled (C07)
          .select("result_ref")
          .single();

        weWroteIt = !updateError && updatedRow?.result_ref === `trigger:${triggerRunId}`;
      }
      if (!weWroteIt) {
        await failExecutionAndRelease(payload.runId, 'Result persistence failed or stale worker');
        throw new Error('Result persistence failed or stale worker');
      }

      // 4. Settle credits — debit the reservation, mark run completed
      // C11: settlement success marks run completed; never mark failed after settlement.
      const settle = await settleExecution(
        payload.runId,
        triggerRunId,
        payload.runId, // idempotency key = run id (namespaced by DB)
        { status: result.status }, // C09: no raw answer in financial metadata
      );

      if (!settle.success) {
        await failExecutionAndRelease(payload.runId, `Settlement failed: ${settle.error ?? 'unknown'}`);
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
