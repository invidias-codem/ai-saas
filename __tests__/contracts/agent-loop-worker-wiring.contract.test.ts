import { agentLoopTask } from '@/src/trigger/agentLoopTask';
import { buildAgenticRuntime } from '@/src/trigger/_registry';
import { runNimReactLoop } from '@/lib/agents/core/nimReactLoop';
import { enqueueWeaverJob, readWeaverJob } from '@/lib/trigger/weaverJobs';
import { NIM_MODEL_CODE } from '@/lib/llm/weaverModels';
import { spendCreditsAtomic } from '@/lib/credits';
import { requireCreationPlan } from '@/lib/security/creationPlan';
import { tasks, runs } from '@trigger.dev/sdk';

const mockStore = new Map<string, unknown>();
const mockSave = jest.fn();
jest.mock('@trigger.dev/sdk', () => ({
  task: (cfg: unknown) => cfg, tasks: { trigger: jest.fn() }, runs: { retrieve: jest.fn() },
}));
jest.mock('@upstash/redis', () => ({ Redis: { fromEnv: () => ({
  get: async (key: string) => mockStore.get(key),
  set: async (key: string, value: unknown, options: { nx: boolean }) => {
    if (options.nx && mockStore.has(key)) return null;
    mockStore.set(key, value);
    return 'OK';
  },
}) } }));
jest.mock('@/lib/env', () => ({ env: { TRIGGER_SECRET_KEY: 'fixture' } }));
jest.mock('@/lib/conversations/weaver', () => ({
  findOwnedWeaverThread: jest.fn(async () => ({ workspace: { id: 'ws1' } })),
}));
jest.mock('@/lib/ucol/runtimeContextResolver', () => ({
  resolveRuntimeContext: jest.fn(async () => ({ mode: 'agentic', workspaceId: 'ws1' })),
}));
jest.mock('@/lib/security/creationPlan', () => ({ requireCreationPlan: jest.fn() }));
jest.mock('@/lib/subscription/credits', () => ({ calculateInteractionCost: () => 5, getUserCredits: async () => 10 }));
jest.mock('@/lib/credits', () => ({
  hasUnlimitedUsageAccess: async () => false, spendCreditsAtomic: jest.fn(async () => ({ success: true })),
}));
jest.mock('@/lib/budget/redisKillSwitch', () => ({ budgetKillSwitch: { checkBudget: async () => ({ allowed: true }) } }));
jest.mock('@/lib/supabaseClient', () => ({ supabaseAdmin: { from: () => ({ insert: mockSave }) } }));
jest.mock('@/lib/agents/core/nimReactLoop', () => ({ runNimReactLoop: jest.fn() }));
jest.mock('@/src/trigger/_registry', () => ({
  buildAgenticRuntime: jest.fn(async () => ({ registry: 'registry', systemInstruction: 'worker instructions' })),
}));
jest.mock('@/src/trigger/_context', () => ({ getAgenticContext: jest.fn(async () => ({ sessionId: 'ctx' })) }));

const scope = { userId: 'u1', workspaceId: 'ws1', conversationId: '997825a6-9a11-4ad2-92b7-7ec75ea4fca0',
  requestId: '356f8941-3306-489d-80ad-8bf352fa6f4b' };
const job = { ...scope, kind: 'agent-loop', userQuery: 'plan it', style: 'Tasks' } as const;
const worker = (agentLoopTask as unknown as { run(input: unknown): Promise<typeof scope & { text: string }> }).run;
const mockNim = runNimReactLoop as jest.Mock;
beforeEach(() => {
  jest.clearAllMocks();
  mockStore.clear();
  (tasks.trigger as jest.Mock).mockResolvedValue({ id: 'run_1' });
  mockSave.mockResolvedValue({ error: null });
  mockNim.mockResolvedValue({ answer: 'ok', trajectory: [], status: 'success' });
});

it('binds one run, one manifest and one completed answer to a workspace request', async () => {
  expect(await enqueueWeaverJob(job)).toBe(scope.requestId);
  expect(await enqueueWeaverJob(job)).toBe(scope.requestId);
  expect(await enqueueWeaverJob({ ...job, userQuery: 'another' })).toBeNull();
  expect(tasks.trigger).toHaveBeenCalledTimes(1);
  expect(tasks.trigger).toHaveBeenCalledWith('agent-loop', job,
    { idempotencyKey: expect.stringMatching(/^weaver:job:/), idempotencyKeyTTL: '24h' });
  expect(await worker(job)).toEqual({ ...scope, text: 'ok' });
  expect(buildAgenticRuntime).toHaveBeenCalledWith(scope);
  expect(mockNim).toHaveBeenCalledWith('plan it', { sessionId: 'ctx' }, 'registry', NIM_MODEL_CODE,
    expect.stringMatching(/^worker instructions[\s\S]*Response preference/));
  await expect(worker(job)).rejects.toThrow('already started');
  expect(mockNim).toHaveBeenCalledTimes(1);
  expect(mockSave).toHaveBeenCalledTimes(1);
  expect(spendCreditsAtomic).toHaveBeenCalledTimes(1);
});

it('rejects edited payloads, lost access and arbitrary worker invocations before inference', async () => {
  await expect(worker(job)).rejects.toThrow('Missing admission');
  await enqueueWeaverJob(job);
  await expect(worker({ ...job, userQuery: 'new query' })).rejects.toThrow('Missing admission');
  await expect(worker({ ...job, modelName: 'untrusted' })).rejects.toThrow();
  (requireCreationPlan as jest.Mock).mockRejectedValueOnce(new Error('expired'));
  await expect(worker(job)).rejects.toThrow('expired');
  const moved = { ...job, workspaceId: 'ws2' };
  await enqueueWeaverJob(moved);
  await expect(worker(moved)).rejects.toThrow('Inactive job scope');
  expect(mockNim).not.toHaveBeenCalled();
  expect(spendCreditsAtomic).not.toHaveBeenCalled();
});

it('returns only the matching completion, with no payload or tool trajectory', async () => {
  await enqueueWeaverJob(job);
  expect((await readWeaverJob({ ...scope, userId: 'other' })).status).toBe(404);
  expect((await readWeaverJob({ ...scope, workspaceId: 'other' })).status).toBe(404);
  expect((await readWeaverJob({ ...scope, requestId: 'run_1' })).status).toBe(400);
  expect(runs.retrieve).not.toHaveBeenCalled();
  const run = { taskIdentifier: 'agent-loop', isCompleted: true, isSuccess: true };
  (runs.retrieve as jest.Mock).mockResolvedValueOnce({ ...run, isCompleted: false })
    .mockResolvedValueOnce({ ...run, output: { ...scope, userId: 'other', text: 'private' } })
    .mockResolvedValueOnce({ ...run, payload: job, output: { ...scope, text: 'safe' } });
  expect((await readWeaverJob(scope)).status).toBe(202);
  expect((await readWeaverJob(scope)).status).toBe(503);
  expect(await (await readWeaverJob(scope)).text()).toBe('safe');
});

it('pauses for explicit approval without saving a completion or debiting', async () => {
  await enqueueWeaverJob(job);
  mockNim.mockResolvedValueOnce({ status: 'halted_for_approval', answer: 'Review this change',
    approvalRequest: { approvalId: 'decision', toolName: 'change', params: {} } });
  expect((await worker(job)).text).toContain('Review this change');
  expect(mockSave).not.toHaveBeenCalled();
  expect(spendCreditsAtomic).not.toHaveBeenCalled();
});

it.each(['error', 'max_loops', 'success'])('does not settle interrupted or blank answers (%s)', async status => {
  await enqueueWeaverJob(job);
  mockNim.mockResolvedValueOnce({ status, answer: status === 'success' ? ' ' : 'partial', trajectory: [] });
  await expect(worker(job)).rejects.toThrow('did not finish');
  expect(spendCreditsAtomic).not.toHaveBeenCalled();
});

jest.mock('@/lib/code-builder/buildStore', () => ({
  createBuild: jest.fn(), getBuild: jest.fn(), markBuildRunning: jest.fn(),
}));

it('reuses the durable build store and limits the completed archive to its submitting workspace', async () => {
  const { enqueueFullBuild } = await import('@/lib/trigger/weaverJobs');
  const { createBuild, getBuild, markBuildRunning } = await import('@/lib/code-builder/buildStore');
  const { readBuild } = await import('@/components/weaver-genesis/buildStream');
  const row = { user_id: scope.userId, request_id: scope.requestId, workspace_id: scope.workspaceId };
  (createBuild as jest.Mock).mockResolvedValue(row);
  expect(await enqueueFullBuild(scope, 'app')).toEqual({ requestId: scope.requestId, buildId: expect.any(String) });
  const { buildId } = (createBuild as jest.Mock).mock.calls[0][0];
  expect(buildId).not.toBe(scope.requestId);
  expect(markBuildRunning).toHaveBeenCalledWith(buildId, 'run_1');
  expect(await enqueueFullBuild(scope, 'app')).toEqual({ requestId: scope.requestId, buildId: expect.any(String) });
  expect(tasks.trigger).toHaveBeenCalledTimes(1);
  (runs.retrieve as jest.Mock).mockResolvedValue({ isCompleted: true, isSuccess: true, taskIdentifier: 'code-builder-orchestrator',
    output: { status: 'success', buildId } });
  const complete = { ...row, trigger_run_id: 'run_1', status: 'completed', plan_json: { appName: 'demo' },
    files_json: [{ path: 'index.ts', content: 'export {}' }] };
  (getBuild as jest.Mock).mockResolvedValueOnce({ ...complete, workspace_id: 'other' }).mockResolvedValueOnce(complete);
  expect((await readWeaverJob(scope)).status).toBe(503);
  expect(await readBuild(await readWeaverJob(scope))).toEqual(new Map([['index.ts', 'export {}']]));
});

jest.mock('@/src/trigger/_analysis', () => ({ analyzeTurn: jest.fn() }));

it('long analysis is a distinct scoped job with no agent tools or extra worker entry', async () => {
  const { weaverAnalysisTask } = await import('@/src/trigger/agentLoopTask');
  const { analyzeTurn } = await import('@/src/trigger/_analysis');
  const input = { ...job, kind: 'weaver-analysis' } as const;
  const analyze = (weaverAnalysisTask as unknown as { run: typeof worker }).run;
  (analyzeTurn as jest.Mock).mockResolvedValue({ model: NIM_MODEL_CODE, answer: 'analysis' });
  expect(await enqueueWeaverJob(input)).toBe(scope.requestId);
  await expect(worker(job)).rejects.toThrow('Missing admission');
  expect(await analyze(input)).toEqual({ ...scope, text: 'analysis' });
  await expect(analyze(input)).rejects.toThrow('already started');
  expect(buildAgenticRuntime).not.toHaveBeenCalled();
  expect(mockNim).not.toHaveBeenCalled();
  expect(mockSave).toHaveBeenCalledTimes(1);
  expect(spendCreditsAtomic).toHaveBeenCalledTimes(1);
});

it('never persists or debits an interrupted background analysis', async () => {
  const { weaverAnalysisTask } = await import('@/src/trigger/agentLoopTask');
  const { analyzeTurn } = await import('@/src/trigger/_analysis');
  const input = { ...job, kind: 'weaver-analysis' } as const;
  const analyze = (weaverAnalysisTask as unknown as { run: typeof worker }).run;
  (analyzeTurn as jest.Mock).mockRejectedValueOnce(new Error('interrupted'));
  await enqueueWeaverJob(input);
  await expect(analyze(input)).rejects.toThrow('interrupted');
  expect(mockSave).not.toHaveBeenCalled();
  expect(spendCreditsAtomic).not.toHaveBeenCalled();
});

it('rechecks revoked tool access on the worker before any model or tool call', async () => {
  const { resolveRuntimeContext } = await import('@/lib/ucol/runtimeContextResolver');
  await enqueueWeaverJob(job);
  (resolveRuntimeContext as jest.Mock).mockResolvedValueOnce({ mode: 'quality', workspaceId: 'ws1' });
  await expect(worker(job)).rejects.toThrow('permission changed');
  expect(buildAgenticRuntime).not.toHaveBeenCalled();
  expect(mockNim).not.toHaveBeenCalled();
  expect(spendCreditsAtomic).not.toHaveBeenCalled();
});

it('authorizes every progress read by thread, owner, workspace, request, build and run', async () => {
  const { enqueueFullBuild } = await import('@/lib/trigger/weaverJobs');
  const { createBuild, getBuild } = await import('@/lib/code-builder/buildStore');
  const row = { user_id: scope.userId, workspace_id: scope.workspaceId, request_id: scope.requestId,
    trigger_run_id: 'run_1', status: 'running', phase: 'generating', progress: 33,
    files_json: [{ path: 'main.ts', content: 'const a = 1;' }], plan_json: { appName: 'test' } };
  (createBuild as jest.Mock).mockResolvedValue(row);
  const receipt = await enqueueFullBuild(scope, 'test');
  if (!receipt) throw new Error('missing build');
  const observe = { buildId: receipt.buildId, details: true };
  for (const field of ['user_id', 'workspace_id', 'request_id', 'trigger_run_id']) {
    (getBuild as jest.Mock).mockResolvedValueOnce({ ...row, [field]: 'different' });
    expect((await readWeaverJob(scope, observe)).status).toBe(404);
  }
  expect((await readWeaverJob({ ...scope, conversationId: scope.requestId }, observe)).status).toBe(404);
  expect((await readWeaverJob(scope, { ...observe, buildId: scope.requestId })).status).toBe(404);
  (getBuild as jest.Mock).mockResolvedValue(row);
  const brief = await readWeaverJob(scope, { ...observe, details: false });
  expect(brief.headers.get('Cache-Control')).toBe('private, no-store');
  expect(await brief.json()).toEqual({ status: 'running', phase: 'generating', progress: 33, available: false });
  expect(await (await readWeaverJob(scope, observe)).json()).toMatchObject({ plan: row.plan_json, files: row.files_json });
  expect(getBuild).toHaveBeenCalledWith(receipt.buildId, scope.userId);
  expect(tasks.trigger).toHaveBeenCalledTimes(1);
  expect(runs.retrieve).not.toHaveBeenCalled();
});
