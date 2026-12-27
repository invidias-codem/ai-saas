import { task } from "@trigger.dev/sdk";
import { z } from "zod";

/**
 * Durable agent-loop task.
 *
 * Wraps the existing `runReActLoop` (lib/agents/core/reactLoop.ts) so the
 * multi-step ReAct loop runs OUTSIDE the Next.js serverless timeout in
 * Trigger.dev's cloud runtime.
 *
 * The worker owns exclusive dispatch execution: it claims the dispatch lease
 * (receiving a monotonically increasing attempt generation), acknowledges its
 * Trigger.dev run id, runs the loop, persists the verified answer before
 * settlement, then settles credits — all fail-closed. On any failure it
 * atomically marks the run failed AND releases reservation credits — but only
 * if it still owns the current attempt. Stale workers have zero write effects.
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

    // Attempt generation — monotonically increasing, returned by a successful claim.
    // All worker writes bind to this generation; stale workers have zero effect.
    let attemptGeneration: number;

    // Re-read the durable record to verify we still own this attempt before any write.
    const assertStillOwner = async (): Promise<boolean> => {
      if (!supabaseAdmin) return true;
      const { data: row } = await supabaseAdmin
        .from("conversation_runs")
        .select("id, dispatch_attempts, leased_until, status")
        .eq("id", payload.runId)
        .single();
      if (!row) return false;
      return row.dispatch_attempts === attemptGeneration
        && row.status === 'running'
        && row.leased_until != null
        && new Date(row.leased_until) > new Date();
    };

    // C08 + C10: Verify tenant/workspace ownership and check if already terminal.
    // If already completed (duplicate delivery), return idempotent success —
    // never override a completed execution with failed.
    // Scope mismatches throw WITHOUT releasing — the caller is not the owner.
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
          resultRef: runRow.result_ref ?? null,
        };
      }

      // C07: Result already set — if settled, return success; otherwise stale.
      if (runRow.result_ref) {
        if (runRow.status === 'completed') {
          return { status: 'completed', answer: null, trajectory: [], approvalRequest: null, promotionState: null, settled: true, resultRef: runRow.result_ref };
        }
        throw new Error('Result already settled');
      }

      // C08: Verify user_id matches — caller is not owner, don't release their credits
      if (runRow.user_id !== payload.userId) {
        throw new Error('User mismatch');
      }

      // C08: Verify workspace_id matches
      if (runRow.workspace_id !== payload.workspaceId) {
        throw new Error('Workspace mismatch');
      }

      // Validate conversation ownership when either side has a value
      const conversationMatches = runRow.conversation_id == null
        ? payload.conversationId == null
        : runRow.conversation_id === payload.conversationId;
      if (!conversationMatches) {
        throw new Error('Conversation mismatch');
      }
    }

    // 1. Claim exclusive dispatch rights — returns monotonically increasing attempt generation
    const claim = await claimDispatch(payload.runId, 300);
    if (!claim.success || !claim.dispatchAuthorized) {
      throw new Error(`Dispatch claim failed: ${claim.error ?? 'not authorized'}`);
    }
    attemptGeneration = claim.dispatchAttempts ?? 0;

    // 2. Acknowledge the Trigger.dev worker run id on this admission
    const ack = await acknowledgeDispatch(payload.runId, triggerRunId);
    if (!ack.success) {
      if (await assertStillOwner()) {
        await failExecutionAndRelease(payload.runId, 'Dispatch acknowledgement failed', attemptGeneration);
      }
      throw new Error(`Dispatch acknowledgement failed: ${ack.error ?? 'unknown'}`);
    }

    // C06: Lease renewal — await initial renewal before any provider work.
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
    await renewLease(); // await initial renewal
    if (!leaseHealthy) {
      clearInterval(renewInterval!);
      renewInterval = null;
      throw new Error('Lease renewal failed — worker may be stale');
    }

    try {
      // Confirm ownership before starting provider work
      if (!(await assertStillOwner())) {
        throw new Error('Lost ownership before provider work');
      }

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
        if (await assertStillOwner()) {
          await failExecutionAndRelease(payload.runId, 'Lease renewal failed', attemptGeneration);
        }
        throw new Error('Lease renewal failed — worker may be stale');
      }

      // C04: Only completed (non-error) results may be charged.
      if (result.status !== 'success' || !result.answer || !result.answer.trim()) {
        if (await assertStillOwner()) {
          await failExecutionAndRelease(payload.runId, `No billable result: status=${result.status}`, attemptGeneration);
        }
        throw new Error(`No billable result: status=${result.status}`);
      }

      // Persist answer reference before settlement for free reprint / replay recovery.
      // Bind to current attempt generation + unexpired lease: stale workers get zero rows.
      // Idempotent: if result_ref already equals our value (retry after settlement
      // failure), treat as already persisted.
      let answerPersisted = false;
      if (supabaseAdmin) {
        const { data: updatedRow, error: updateError } = await supabaseAdmin
          .from("conversation_runs")
          .update({ result_ref: `trigger:${triggerRunId}` })
          .eq("id", payload.runId)
          .eq("dispatch_attempts", attemptGeneration) // bind to current attempt
          .gt("leased_until", new Date().toISOString()) // unexpired lease
          .is("result_ref", null) // only write if not already settled (C07)
          .select("result_ref")
          .single();

        if (!updateError) {
          answerPersisted = true; // We wrote it
        } else {
          // Check if result_ref already set to our value (retry after settlement failure)
          const { data: currentRow } = await supabaseAdmin
            .from("conversation_runs")
            .select("result_ref")
            .eq("id", payload.runId)
            .single();
          answerPersisted = currentRow?.result_ref === `trigger:${triggerRunId}`;
        }
      }
      if (!answerPersisted) {
        if (await assertStillOwner()) {
          await failExecutionAndRelease(payload.runId, 'Result persistence failed or stale worker', attemptGeneration);
        }
        throw new Error('Result persistence failed or stale worker');
      }

      // 4. Settle credits — debit the reservation, mark run completed
      const settle = await settleExecution(
        payload.runId,
        triggerRunId,
        payload.runId, // idempotency key = run id (namespaced by DB)
        { status: result.status }, // C09: no raw answer in financial metadata
      );

      if (!settle.success) {
        // Settlement failure is retryable: do NOT release credits (reservation
        // still active). Throw so the caller can retry on the same run.
        throw new Error(`Settlement failed: ${settle.error ?? 'unknown'}`);
      }

      return {
        status: result.status,
        answer: result.answer,
        trajectory: result.trajectory,
        approvalRequest: result.approvalRequest ?? null,
        promotionState: result.promotionState ?? null,
        settled: settle.success,
        resultRef: `trigger:${triggerRunId}`,
      };
    } catch (err) {
      // C06: Stop heartbeat on any failure
      if (renewInterval) {
        clearInterval(renewInterval);
        renewInterval = null;
      }
      // Only release if we still own the attempt — stale workers have zero write effects
      if (await assertStillOwner()) {
        await failExecutionAndRelease(payload.runId, `Execution failed: ${err instanceof Error ? err.message : String(err)}`, attemptGeneration);
      }
      throw err;
    } finally {
      // C06: Stop lease renewal heartbeat
      if (renewInterval) {
        clearInterval(renewInterval);
        renewInterval = null;
      }
    }
  },
});
