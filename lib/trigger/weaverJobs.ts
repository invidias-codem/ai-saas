// lib/trigger/weaverJobs.ts
import { createHash } from 'node:crypto';
import { Redis } from '@upstash/redis';
import { runs, tasks } from '@trigger.dev/sdk';
import { z } from 'zod';
import { env } from '@/lib/env';
import { findOwnedWeaverThread } from '@/lib/conversations/weaver';
import { requireCreationPlan } from '@/lib/security/creationPlan';
import { adaptiveRequest } from '@/lib/ucol/routing/adaptiveGeneration';
import { styles } from '@/lib/ucol/routing/weaverStyle';

/*
 * Admission contract semantics (CR-B03).
 *
 * Three distinct identities are tracked for every generation:
 *
 *   requestId  — Request correlation. Client-generated UUID used for
 *                idempotency (Redis nx key) and to correlate a user's
 *                submission with a worker result. NOT an admission receipt.
 *   buildId    — Build identity. Server-owned Redis nx key issued once per
 *                code-builder-orchestrator job. Bound to a Trigger.dev run
 *                via markBuildRunning. NOT an admission receipt.
 *   admission  — Durable execution admission. A server-authorized
 *                admit_execution → acknowledge_dispatch → settle_execution
 *                flow (WEK-01B.2/B.3/01C). NOT present in this codebase;
 *                durableAdmission.ts does not exist on remote main.
 *
 * Redis identifiers (requestId, buildId) are idempotency keys, not durable
 * admission receipts. They prevent duplicate submission but do not confer
 * execution authority, credit reservation, or settlement.
 *
 * The contract Phase C must extend:
 *   1. admit_execution(user, workspace, conversation, request, credits) → run
 *   2. acknowledge_dispatch(run, trigger_run_id) → running
 *   3. settle_execution(run, result_ref) → completed + settlement
 *
 * HTML dispatch stays closed until durable admission and settlement are integrated.
 */

export const scopeSchema = z.object({
  userId: z.string().min(1), workspaceId: z.string().min(1),
  conversationId: z.string().uuid(), requestId: z.string().uuid(),
});
export const agentJob = scopeSchema.extend({
  kind: z.literal('agent-loop'), userQuery: z.string().trim().min(1).max(50000),
  style: z.enum(styles),
}).strict();
export const analysisJob = agentJob.extend({ kind: z.literal('weaver-analysis') });
export const imageJob = scopeSchema.extend({
  kind: z.literal('weaver-image'), data: adaptiveRequest,
}).strict().refine(job => job.data.conversationId === job.conversationId &&
  job.data.requestId === job.requestId && job.data.task.format === 'image');
export const codeJob = scopeSchema.extend({
  kind: z.literal('code-builder-orchestrator'), prompt: z.string().trim().min(1).max(5000),
  mode: z.literal('full'), buildId: z.string().uuid(),
}).strict();
export type JobScope = z.infer<typeof scopeSchema>;
type Job = z.infer<typeof agentJob> | z.infer<typeof analysisJob> | z.infer<typeof imageJob> | z.infer<typeof codeJob>;
const ttl = 86400;
const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const keyFor = (j: JobScope) => 'weaver:job:' + digest([j.userId, j.workspaceId, j.conversationId, j.requestId]);
const unavailable = () => Response.json({ message: 'Background work unavailable. Check this conversation before resubmitting.' }, { status: 503 });
type Binding = { id: string; kind: Job['kind']; buildId?: string };

// Issue a server-owned build id once, even if the Trigger acknowledgment is lost.
// A client-provided request id must never act as a global build id.
export async function enqueueFullBuild(scope: JobScope, prompt: string): Promise<{ requestId: string; buildId: string } | null> {
  if (!env.TRIGGER_SECRET_KEY) return null;
  const redis = Redis.fromEnv();
  const key = keyFor(scope) + ':build';
  await redis.set(key, crypto.randomUUID(), { nx: true, ex: ttl });
  const buildId = await redis.get<string>(key);
  if (!buildId) return null;
  const requestId = await enqueueWeaverJob({ ...scope, kind: 'code-builder-orchestrator', mode: 'full', prompt, buildId });
  if (!requestId) return null;
  return { requestId, buildId };
}

export async function enqueueWeaverJob(input: Job) {
  if (!env.TRIGGER_SECRET_KEY) return null;
  const job = input.kind === 'agent-loop' ? agentJob.parse(input)
    : input.kind === 'weaver-analysis' ? analysisJob.parse(input)
    : input.kind === 'weaver-image' ? imageJob.parse(input) : codeJob.parse(input);
  const redis = Redis.fromEnv();
  const key = keyFor(job);
  const hash = digest(job);
  // Retrying an ambiguous acknowledgment may recover the same handle only.
  const accepted = await redis.set(key, hash, { nx: true, ex: ttl });
  if (!accepted && await redis.get(key) !== hash) return null;
  const binding = await redis.get<Binding>(key + ':run');
  if (!binding) {
    const buildId = job.kind === 'code-builder-orchestrator' ? job.buildId : undefined;
    if (job.kind === 'code-builder-orchestrator') {
      const { createBuild } = await import('@/lib/code-builder/buildStore');
      const row = await createBuild(job);
      if (row?.user_id !== job.userId || row.workspace_id !== job.workspaceId || row.request_id !== job.requestId) return null;
    }
    const handle = await tasks.trigger(job.kind, job, { idempotencyKey: key, idempotencyKeyTTL: '24h' });
    if (!handle.id) return null;
    if (buildId) {
      const { markBuildRunning } = await import('@/lib/code-builder/buildStore');
      await markBuildRunning(buildId, handle.id);
    }
    await redis.set(key + ':run', { id: handle.id, kind: job.kind, buildId }, { nx: true, ex: ttl });
  }
  return job.requestId;
}

export async function assertJobOwner(scope: JobScope) {
  await requireCreationPlan(scope.userId);
  const thread = await findOwnedWeaverThread(scope.userId, scope.conversationId);
  if (!thread || thread.workspace.id !== scope.workspaceId) throw new Error('Inactive job scope');
}

// No takeover after provider entry. A worker crash needs reconciliation, never
// an automatic rerun of tool effects or a second paid submission.
export async function claimWeaverJob(job: Job) {
  const redis = Redis.fromEnv();
  const key = keyFor(job);
  if (await redis.get(key) !== digest(job)) throw new Error('Missing admission');
  await assertJobOwner(job);
  if (!await redis.set(key + ':started', '1', { nx: true, ex: ttl })) throw new Error('Job already started');
  return key;
}

// Called only after fresh authentication, Premium and thread ownership checks.
// The browser cannot choose an arbitrary Trigger run or retrieve its raw payload.
export async function readWeaverJob(scope: JobScope, observation?: unknown) {
  const parsed = scopeSchema.safeParse(scope);
  if (!parsed.success) return Response.json({ message: 'Invalid request' }, { status: 400 });
  const binding = await Redis.fromEnv().get<Binding>(keyFor(parsed.data) + ':run');
  if (!binding?.id) return Response.json({ message: 'Job unavailable' }, { status: 404 });
  if (observation !== undefined) {
    const input = z.object({ buildId: z.string().uuid(), details: z.boolean() }).strict().safeParse(observation);
    const missing = () => Response.json({ message: 'Build unavailable' }, { status: 404 });
    if (!input.success || binding.kind !== 'code-builder-orchestrator' ||
        binding.buildId !== input.data.buildId) return missing();
    const { getBuild } = await import('@/lib/code-builder/buildStore');
    const row = await getBuild(binding.buildId, scope.userId);
    if (!row || row.user_id !== scope.userId || row.workspace_id !== scope.workspaceId ||
        row.request_id !== scope.requestId || row.trigger_run_id !== binding.id) return missing();
    const { hasBuildArtifacts } = await import('@/lib/code-builder/buildArtifacts');
    const available = row.status === 'completed' && hasBuildArtifacts(row.plan_json, row.files_json);
    return Response.json({
      status: row.status, phase: row.phase, progress: row.progress, available,
      ...(input.data.details ? { plan: row.plan_json ?? null, files: row.files_json ?? [] } : {}),
    }, { headers: { 'Cache-Control': 'private, no-store' } });
  }
  const run = await runs.retrieve(binding.id);
  const headers = { 'Cache-Control': 'private, no-store' };
  if (run.taskIdentifier !== binding.kind) return unavailable();
  if (!run.isCompleted) return Response.json({ requestId: scope.requestId }, { status: 202, headers });
  if (!run.isSuccess) return unavailable();
  const result = run.output;
  if (binding.kind === 'code-builder-orchestrator') {
    if (!binding.buildId || result?.buildId !== binding.buildId || result.status !== 'success') return unavailable();
    const { getBuild } = await import('@/lib/code-builder/buildStore');
    const { hasBuildArtifacts } = await import('@/lib/code-builder/buildArtifacts');
    const row = await getBuild(binding.buildId, scope.userId);
    if (row?.user_id !== scope.userId || row.workspace_id !== scope.workspaceId || row.request_id !== scope.requestId ||
        row.trigger_run_id !== binding.id || row.status !== 'completed' || !Array.isArray(row.files_json) ||
        !hasBuildArtifacts(row.plan_json, row.files_json)) return unavailable();
    // Reuse the bounded SSE reader and its archive path validation.
    const events = row.files_json.map(({ path, content }) =>
      'event: file-generated\ndata: ' + JSON.stringify({ path, content }) + '\n\n');
    events.push('event: done\ndata: {}\n\n');
    return new Response(new Blob(events).stream(), { headers: { ...headers, 'Content-Type': 'text/event-stream' } });
  }
  if (!result || result.requestId !== scope.requestId || result.conversationId !== scope.conversationId ||
    result.userId !== scope.userId || result.workspaceId !== scope.workspaceId) return unavailable();
  if (binding.kind === 'weaver-image') {
    if (![200, 402, 409, 502, 503].includes(result.status)) return unavailable();
    return Response.json(result.body, { status: result.status, headers });
  }
  if (typeof result.text !== 'string' || !result.text.trim()) return unavailable();
  return new Response(result.text, { headers: { ...headers, 'Content-Type': 'text/plain; charset=utf-8' } });
}
