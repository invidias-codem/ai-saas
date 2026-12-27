/**
 * Phase 0 (#440 review finding 1) — worker wiring contract.
 *
 * The Trigger.dev agent-loop task must derive its tool registry AND its
 * system instruction from the same manifest runtime, pass the instruction
 * into runReActLoop, and thread requestId/conversationId through for
 * attribution. The @trigger.dev task wrapper is mocked as an identity so the
 * task body runs directly.
 */
jest.mock('@trigger.dev/sdk', () => ({ task: (cfg: unknown) => cfg }));
jest.mock('@/lib/agents/core/reactLoop', () => ({
  runReActLoop: jest.fn().mockResolvedValue({ status: 'success', answer: 'ok', trajectory: [] }),
}));
jest.mock('@/src/trigger/_registry', () => ({
  buildAgenticRuntime: jest
    .fn()
    .mockResolvedValue({ registry: 'FAKE-REGISTRY', manifest: { identity: 'weaver' }, systemInstruction: 'WORKER-SYSTEM-INSTRUCTION' }),
}));
jest.mock('@/src/trigger/_context', () => ({
  getAgenticContext: jest.fn().mockResolvedValue({ sessionId: 'ctx' }),
}));
jest.mock('@/lib/ucol/durableAdmission', () => ({
  claimDispatch: jest.fn().mockResolvedValue({ success: true, dispatchAuthorized: true, runId: 'run-9', leasedUntil: null, dispatchAttempts: 1 }),
  acknowledgeDispatch: jest.fn().mockResolvedValue({ success: true, duplicate: false, runId: 'run-9', remainingSpendable: 0 }),
  settleExecution: jest.fn().mockResolvedValue({ success: true, duplicate: false, runId: 'run-9', remainingSpendable: 0 }),
  failExecutionAndRelease: jest.fn().mockResolvedValue({ success: true, runId: 'run-9', remainingSpendable: 0 }),
  releaseAdmission: jest.fn().mockResolvedValue({ success: true, runId: 'run-9', remainingSpendable: 0 }),
  renewDispatchLease: jest.fn().mockResolvedValue({ success: true, runId: 'run-9', leasedUntil: null }),
}));
jest.mock('@/lib/supabaseClient', () => ({
  supabaseAdmin: {
    from: jest.fn().mockImplementation((table) => {
      if (table === 'conversation_runs') {
        return {
          select: jest.fn().mockReturnThis(),
          eq: jest.fn().mockReturnThis(),
          single: jest.fn().mockResolvedValue({
            data: {
              id: 'run-9',
              user_id: 'u1',
              workspace_id: 'ws1',
              conversation_id: 'conv-9',
              trigger_run_id: null,
              result_ref: null,
              status: 'running',
              dispatch_attempts: 1,
              leased_until: new Date(Date.now() + 300_000).toISOString(),
            },
            error: null,
          }),
          update: jest.fn().mockImplementation(() => {
            const chain = {
              eq: jest.fn().mockReturnThis(),
              gt: jest.fn().mockReturnThis(),
              is: jest.fn().mockImplementation(() => ({
                select: jest.fn().mockImplementation(() => ({
                  single: jest.fn().mockResolvedValue({
                    data: { result_ref: 'trigger:tr-9' },
                    error: null,
                  }),
                })),
              })),
            };
            return chain;
          }),
        };
      }
      return {
        select: jest.fn().mockReturnThis(),
        eq: jest.fn().mockReturnThis(),
        single: jest.fn().mockResolvedValue({ data: null, error: null }),
        update: jest.fn().mockImplementation(() => {
          const chain = {
            eq: jest.fn().mockReturnThis(),
            gt: jest.fn().mockReturnThis(),
            is: jest.fn().mockImplementation(() => ({
              select: jest.fn().mockImplementation(() => ({
                single: jest.fn().mockResolvedValue({
                  data: null,
                  error: null,
                }),
              })),
            })),
          };
          return chain;
        }),
      };
    }),
  },
}));

import { agentLoopTask } from '@/src/trigger/agentLoopTask';
import { runReActLoop } from '@/lib/agents/core/reactLoop';
import { buildAgenticRuntime } from '@/src/trigger/_registry';

describe('worker agent-loop wiring (#440)', () => {
  it('builds the authorized runtime with correlation ids and passes its instruction to the loop', async () => {
    await (agentLoopTask as any).run(
      {
        userId: 'u1',
        workspaceId: 'ws1',
        conversationId: 'conv-9',
        requestId: 'req-9',
        runId: 'run-9',
        triggerRunId: 'tr-9',
        userQuery: 'do it',
        modelName: 'gemini-2.5-flash',
        mode: 'agentic',
      },
      { ctx: { run: { id: 'tr-9' } } }
    );

    expect(buildAgenticRuntime).toHaveBeenCalledWith({
      userId: 'u1',
      workspaceId: 'ws1',
      requestId: 'req-9',
      conversationId: 'conv-9',
    });
    expect(runReActLoop).toHaveBeenCalledWith(
      'do it',
      expect.anything(),
      'FAKE-REGISTRY',
      'gemini-2.5-flash',
      'WORKER-SYSTEM-INSTRUCTION',
    );
  });

  it('returns the loop result status to the caller', async () => {
    const result = await (agentLoopTask as any).run(
      {
        userId: 'u1',
        workspaceId: 'ws1',
        conversationId: 'conv-9',
        requestId: 'req-9',
        runId: 'run-9',
        triggerRunId: 'tr-9',
        userQuery: 'q',
        modelName: 'm',
        mode: 'agentic',
      },
      { ctx: { run: { id: 'tr-9' } } }
    );
    expect(result.status).toBe('success');
    expect(result.answer).toBe('ok');
  });
});
