// EI-5E.2b.0: exact GitHub Actions attempt/job collection.
// Read-only, fixed provider origin, bounded response bodies. No signing,
// credential forwarding, candidate commands or qualification decisions.
import { z } from 'zod';
import type { ProviderJob } from './structured-execution';
const MAX_JSON = 2 * 1024 * 1024;
const repoName = z.string().max(200).regex(/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/);
const sha = z.string().regex(/^[a-f0-9]{40}$/);
const apiId = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const stringId = z.string().regex(/^[1-9][0-9]{0,19}$/);
const attempt = z.number().int().positive().max(1000000);
const targetSchema = z.object({
  repository: repoName, repositoryId: stringId, candidateCommitSha: sha,
  workflowId: stringId, workflowRunId: stringId, jobId: stringId, runAttempt: attempt,
}).strict();
export type ProviderTarget = z.infer<typeof targetSchema>;
const runSchema = z.object({
  id: apiId, workflow_id: apiId, run_attempt: attempt, head_sha: sha,
  repository: z.object({ id: apiId, full_name: repoName }),
  status: z.literal('completed'), conclusion: z.string().min(1).max(32),
});
const stepsSchema = z.array(z.object({
  number: z.number().int().min(1).max(10000),
  status: z.literal('completed'), conclusion: z.string().min(1).max(32),
})).min(1).max(128);
const jobSchema = z.object({
  id: apiId, run_id: apiId, run_attempt: attempt.optional(), head_sha: sha,
  status: z.literal('completed'), conclusion: z.string().min(1).max(32),
  started_at: z.string().datetime({ offset: true }),
  completed_at: z.string().datetime({ offset: true }),
  steps: stepsSchema, labels: z.array(z.string().min(1).max(128)).max(64),
});
const jobsSchema = z.object({ total_count: z.number().int().min(0).max(100), jobs: z.array(jobSchema).max(100) });
const outcomes = {
  success: 'PASSED', failure: 'FAILED', skipped: 'SKIPPED',
  cancelled: 'CANCELLED', timed_out: 'TIMEOUT',
} as const;
function outcome(value: string): ProviderJob['jobOutcome'] {
  if (!Object.prototype.hasOwnProperty.call(outcomes, value)) throw new Error('unsupported provider outcome');
  return outcomes[value as keyof typeof outcomes];
}
function seconds(value: string): number {
  const ms = Date.parse(value);
  if (!Number.isFinite(ms) || ms <= 0 || ms % 1000 !== 0) throw new Error('unsupported provider timestamp');
  return ms / 1000;
}
export interface CollectedProviderJob {
  readonly identity: ProviderJob['identity'];
  readonly repositoryId: string;
  readonly runStatus: 'completed';
  readonly runOutcome: ProviderJob['runOutcome'];
  readonly jobStatus: 'completed';
  readonly jobOutcome: ProviderJob['jobOutcome'];
  readonly startedAt: number;
  readonly completedAt: number;
  readonly steps: ProviderJob['steps'];
  readonly runnerLabels: readonly string[];
  readonly environmentVerified: false;
  readonly authorizationGranted: false;
}

/** Limit decoded bytes, not just Content-Length, before parsing JSON. */
async function readJson(response: Response): Promise<unknown> {
  if (!response.ok || !response.body) throw new Error('provider response unavailable');
  const length = response.headers.get('content-length');
  if (length !== null && (!/^[0-9]+$/.test(length) || Number(length) > MAX_JSON)) {
    await response.body.cancel(); throw new Error('provider response exceeds limit');
  }
  const reader = response.body.getReader();
  const chunks: Buffer[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_JSON) throw new Error('provider response exceeds limit');
      chunks.push(Buffer.from(value));
    }
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)));
  } catch {
    await reader.cancel().catch(() => undefined);
    throw new Error('invalid or oversized provider response');
  } finally { reader.releaseLock(); }
}

/**
 * Token and target are protected-host configuration, not candidate inputs.
 * Exact attempt endpoint + attempt-scoped job listing; never select first run
 * matching a SHA. Reject pagination rather than silently truncate evidence.
 * Runner labels are not proof of runtime environment or enabled features.
 */
export async function collectGitHubJob(targetInput: ProviderTarget, token: string): Promise<CollectedProviderJob> {
  const target = targetSchema.parse(targetInput);
  if (!token || token.length > 4096 || /[\r\n]/.test(token)) throw new Error('invalid provider credential');
  const [owner, repo] = target.repository.split('/');
  if ([owner, repo].some(s => s === '.' || s === '..')) throw new Error('invalid repository path');
  const base = 'https://api.github.com/repos/' + encodeURIComponent(owner) + '/' + encodeURIComponent(repo);
  const prefix = '/actions/runs/' + target.workflowRunId + '/attempts/' + target.runAttempt;
  async function get(path: string) {
    const response = await fetch(base + path, {
      method: 'GET', redirect: 'error', cache: 'no-store',
      signal: AbortSignal.timeout(15000),
      headers: { Authorization: 'Bearer ' + token, Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28' },
    });
    return readJson(response);
  }
  const run = runSchema.parse(await get(prefix));
  if (String(run.id) !== target.workflowRunId || String(run.workflow_id) !== target.workflowId ||
      run.run_attempt !== target.runAttempt || run.head_sha !== target.candidateCommitSha ||
      String(run.repository.id) !== target.repositoryId || run.repository.full_name !== target.repository) {
    throw new Error('provider attempt identity mismatch');
  }
  const list = jobsSchema.parse(await get(prefix + '/jobs?per_page=100'));
  if (list.total_count !== list.jobs.length || new Set(list.jobs.map(j => j.id)).size !== list.jobs.length) {
    throw new Error('incomplete or ambiguous attempt jobs');
  }
  const job = list.jobs.find(j => String(j.id) === target.jobId);
  if (!job || String(job.run_id) !== target.workflowRunId || job.head_sha !== target.candidateCommitSha ||
      (job.run_attempt !== undefined && job.run_attempt !== target.runAttempt)) throw new Error('provider job identity mismatch');
  if (new Set(job.steps.map(s => s.number)).size !== job.steps.length) throw new Error('duplicate provider steps');
  const startedAt = seconds(job.started_at), completedAt = seconds(job.completed_at);
  if (completedAt < startedAt) throw new Error('invalid provider chronology');
  const { repositoryId, ...identity } = target;
  return { identity, repositoryId, runStatus: run.status, runOutcome: outcome(run.conclusion),
    jobStatus: job.status, jobOutcome: outcome(job.conclusion), startedAt, completedAt,
    steps: job.steps.map(s => ({ stepNumber: s.number, outcome: outcome(s.conclusion) })),
    runnerLabels: [...job.labels], environmentVerified: false, authorizationGranted: false };
}
