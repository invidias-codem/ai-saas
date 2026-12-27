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
    let attemptGeneration = 0;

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
    // Scope checks come BEFORE any replay return so a mismatched caller can never
    // receive the owner's result reference (C33, C45).
    if (supabaseAdmin) {
      const { data: runRow, error: runError } = await supabaseAdmin
        .from("conversation_runs")
        .select("id, user_id, workspace_id, conversation_id, trigger_run_id, result_ref, status, dispatch_attempts")
        .eq("id", payload.runId)
        .single();

      if (runError || !runRow) {
        throw new Error(`Run not found: ${runError?.message ?? 'unknown'}`);
      }

      // Verify user_id matches — caller is not owner, don't release their credits
      if (runRow.user_id !== payload.userId) {
        throw new Error('User mismatch');
      }

      // Verify workspace_id matches (symmetric null comparison)
      if (runRow.workspace_id != payload.workspaceId) {
        throw new Error('Workspace mismatch');
      }

      // Validate conversation ownership when either side has a value
      const conversationMatches = runRow.conversation_id == null
        ? payload.conversationId == null
        : runRow.conversation_id === payload.conversationId;
      if (!conversationMatches) {
        throw new Error('Conversation mismatch');
      }

      // C10: Duplicate delivery — already completed, return idempotent success.
      // Validate trusted worker identity and nonblank result before returning.
      if (runRow.status === 'completed') {
        if (runRow.trigger_run_id !== triggerRunId || !runRow.result_ref?.trim()) {
          throw new Error('Completed run identity or result mismatch');
        }
        return {
          status: 'completed',
          answer: null,
          trajectory: [],
          approvalRequest: null,
          promotionState: null,
          settled: true,
          resultRef: runRow.result_ref,
        };
      }

      // C07: Result already set — if settled, return success.
      // If result_ref is set but status is still 'running', settlement was
      // interrupted — recover by retrying settlement without regenerating (C30).
      // If status is 'queued' after reconciliation, fall through to claim path.
      // A different worker must be rejected before claiming a saved result (C55).
      if (runRow.result_ref) {
        if (runRow.status === 'completed') {
          return { status: 'completed', answer: null, trajectory: [], approvalRequest: null, promotionState: null, settled: true, resultRef: runRow.result_ref };
        }
        if (runRow.status === 'running') {
          // Only the trusted worker (matching trigger_run_id) may recover.
          const recoveredTriggerId = runRow.result_ref.replace(/^trigger:/, '');
          if (recoveredTriggerId !== triggerRunId) {
            throw new Error('Pending result identity mismatch');
          }
          // Settlement recovery: proceed directly to settlement with existing reference.
          // Use the stored dispatch_attempts as the generation (not the local
          // attemptGeneration which is 0 before a successful claim).
          const settle = await settleExecution(
            payload.runId,
            recoveredTriggerId,
            payload.runId,
            { status: 'success' },
            runRow.dispatch_attempts,
          );
          if (!settle.success) {
            // Settlement recovery failure is retryable — do not release.
            return {
              status: 'running',
              answer: null,
              trajectory: [],
              approvalRequest: null,
              promotionState: null,
              settled: false,
              error: `Settlement recovery failed: ${settle.error ?? 'unknown'}`,
            };
          }
          return {
            status: 'completed',
            answer: null,
            trajectory: [],
            approvalRequest: null,
            promotionState: null,
            settled: settle.success,
            resultRef: runRow.result_ref,
          };
        }
        if (runRow.status === 'queued') {
          // After reconciliation, a saved result exists. Only the original
          // trusted worker may recover it — reject a different worker before
          // any claim (C55, C62).
          const recoveredTriggerId = runRow.result_ref.replace(/^trigger:/, '');
          if (recoveredTriggerId !== triggerRunId) {
            throw new Error('Pending result identity mismatch');
          }
          // Same worker — fall through to claim to re-acknowledge and settle.
        } else {
          throw new Error('Result already settled');
        }
      }
    }

    // 1. Claim exclusive dispatch rights — returns monotonically increasing attempt generation
    const claim = await claimDispatch(payload.runId, 300);
    if (!claim.success || !claim.dispatchAuthorized) {
      // If the run already has a persisted result but is still 'running',
      // settlement was interrupted — recover by retrying settlement directly.
      if (supabaseAdmin) {
        const { data: runRow } = await supabaseAdmin
          .from("conversation_runs")
          .select("status, result_ref, dispatch_attempts, trigger_run_id")
          .eq("id", payload.runId)
          .single();
        if (runRow?.result_ref && runRow.status === 'running') {
          // Only the trusted worker may recover a pending result.
          const recoveredTriggerId = runRow.result_ref.replace(/^trigger:/, '');
          if (recoveredTriggerId !== triggerRunId) {
            throw new Error('Pending result identity mismatch');
          }
          // Use the stored dispatch_attempts as the generation.
          const settle = await settleExecution(
            payload.runId,
            recoveredTriggerId,
            payload.runId,
            { status: 'success' },
            runRow.dispatch_attempts,
          );
          if (!settle.success) {
            return {
              status: 'running',
              answer: null,
              trajectory: [],
              approvalRequest: null,
              promotionState: null,
              settled: false,
              error: `Settlement recovery failed: ${settle.error ?? 'unknown'}`,
            };
          }
          return {
            status: 'completed',
            answer: null,
            trajectory: [],
            approvalRequest: null,
            promotionState: null,
            settled: settle.success,
            resultRef: runRow.result_ref,
          };
        }
      }
      throw new Error(`Dispatch claim failed: ${claim.error ?? 'not authorized'}`);
    }
    attemptGeneration = claim.dispatchAttempts ?? 0;

    // 2. Acknowledge the Trigger.dev worker run id on this admission
    const ack = await acknowledgeDispatch(payload.runId, triggerRunId, attemptGeneration);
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
      const renewed = await renewDispatchLease(payload.runId, 300, attemptGeneration);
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
      // Initial renewal failure: mark run failed and release credits so a retry
      // can reclaim. Do not leave credits stranded.
      if (supabaseAdmin) {
        await failExecutionAndRelease(payload.runId, 'Lease renewal failed — worker may be stale', attemptGeneration);
      }
      throw new Error('Lease renewal failed — worker may be stale');
    }

    try {
      // Confirm ownership before starting provider work
      if (!(await assertStillOwner())) {
        throw new Error('Lost ownership before provider work');
      }

      // If a result was already persisted (e.g. after reconciliation reset
      // status to 'queued'), skip provider work and settle directly. Avoids
      // calling the provider a second time for a saved result (C49).
      if (supabaseAdmin) {
        const { data: settledRow, error: readError } = await supabaseAdmin
          .from("conversation_runs")
          .select("result_ref")
          .eq("id", payload.runId)
          .single();
        if (readError) {
          // Reference read failed — do not regenerate. Fail closed.
          throw new Error(`Saved result lookup failed: ${readError.message ?? 'unknown'}`);
        }
        if (settledRow?.result_ref) {
          const recoveredTriggerId = settledRow.result_ref.replace(/^trigger:/, '');
          // Only the trusted worker may settle its own saved result (C55, C62).
          if (recoveredTriggerId !== triggerRunId) {
            throw new Error('Pending result identity mismatch');
          }
          const settle = await settleExecution(
            payload.runId,
            recoveredTriggerId,
            payload.runId,
            { status: 'success' },
            attemptGeneration,
            true, // recoverSaved — reconciliation cleared the lease
          );
          return {
            status: settle.success ? 'completed' : 'running',
            answer: null,
            trajectory: [],
            approvalRequest: null,
            promotionState: null,
            settled: settle.success,
            ...(settle.success ? { resultRef: settledRow.result_ref } : {}),
            ...(!settle.success && { error: `Settlement recovery failed: ${settle.error ?? 'unknown'}` }),
          };
        }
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

      // Re-confirm ownership after context setup — a replacement worker may
      // have taken over while we were loading context. Zero write effects
      // for stale workers (C54).
      if (!(await assertStillOwner())) {
        throw new Error('Lost ownership during provider setup');
      }

      const result = await runReActLoop(
        payload.userQuery,
        context,
        runtime.registry,
        payload.modelName,
        runtime.systemInstruction,
      );

      // Confirm ownership after generation — a replacement worker may have
      // taken over while we were generating. Zero write effects for stale workers.
      if (!(await assertStillOwner())) {
        throw new Error('Lost ownership during generation');
      }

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
        attemptGeneration,
      );

      if (!settle.success) {
        // Settlement failure is retryable: do NOT release credits (reservation
        // still active). Return pending so the caller can retry settlement
        // recovery without regenerating (C30).
        return {
          status: result.status,
          answer: result.answer,
          trajectory: result.trajectory,
          approvalRequest: result.approvalRequest ?? null,
          promotionState: result.promotionState ?? null,
          settled: false,
          resultRef: `trigger:${triggerRunId}`,
          error: `Settlement failed: ${settle.error ?? 'unknown'}`,
        };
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
