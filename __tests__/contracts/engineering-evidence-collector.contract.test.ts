import childProcess from 'node:child_process';
import { createHash } from 'node:crypto';
import { collectGitHubJob, type ProviderTarget } from '@/lib/engineering-evidence/provider-collector';
import { observeFixture, collectArtifactBytes } from '@/lib/engineering-evidence/execution-collector';

const target: ProviderTarget = {
  repository: 'example/repo', repositoryId: '11', candidateCommitSha: 'a'.repeat(40),
  workflowId: '22', workflowRunId: '33', jobId: '44', runAttempt: 2,
};
const run = {
  id: 33, workflow_id: 22, run_attempt: 2, head_sha: target.candidateCommitSha,
  repository: { id: 11, full_name: target.repository }, status: 'completed', conclusion: 'success',
};
const job = {
  id: 44, run_id: 33, run_attempt: 2, head_sha: target.candidateCommitSha,
  status: 'completed', conclusion: 'success', started_at: '2026-12-08T10:00:00Z',
  completed_at: '2026-12-08T10:01:00Z', labels: ['ubuntu-latest'],
  steps: [{ number: 1, status: 'completed', conclusion: 'success' },
    { number: 2, status: 'completed', conclusion: 'skipped' }],
};
const list = { total_count: 1, jobs: [job] };
const response = (data: unknown) => new Response(JSON.stringify(data), { status: 200 });
function providerMock(a: unknown = run, b: unknown = list) {
  return jest.spyOn(global, 'fetch').mockResolvedValueOnce(response(a)).mockResolvedValueOnce(response(b));
}
afterEach(() => jest.restoreAllMocks());

describe('exact provider metadata collector (mocked HTTP)', () => {
  it('uses the exact attempt endpoint and attempt-scoped job listing', async () => {
    const fetcher = providerMock();
    const result = await collectGitHubJob(target, 'fixture-token');
    expect(fetcher.mock.calls.map(c => c[0])).toEqual([
      'https://api.github.com/repos/example/repo/actions/runs/33/attempts/2',
      'https://api.github.com/repos/example/repo/actions/runs/33/attempts/2/jobs?per_page=100',
    ]);
    expect(fetcher.mock.calls[0][1]).toMatchObject({ method: 'GET', redirect: 'error', cache: 'no-store' });
    expect(result).toMatchObject({ repositoryId: '11', runOutcome: 'PASSED', jobOutcome: 'PASSED',
      environmentVerified: false, authorizationGranted: false,
      steps: [{ stepNumber: 1, outcome: 'PASSED' }, { stepNumber: 2, outcome: 'SKIPPED' }] });
  });
  it('rejects mismatched provider run, workflow, attempt, repository or commit', async () => {
    for (const change of [{ id: 99 }, { workflow_id: 99 }, { run_attempt: 3 },
      { repository: { id: 99, full_name: target.repository } }, { head_sha: 'b'.repeat(40) }]) {
      providerMock({ ...run, ...change });
      await expect(collectGitHubJob(target, 'fixture-token')).rejects.toThrow('identity mismatch');
      jest.restoreAllMocks();
    }
  });
  it('rejects incomplete, duplicate and missing attempt jobs', async () => {
    for (const invalid of [{ ...list, total_count: 2 }, { total_count: 2, jobs: [job, job] },
      { total_count: 1, jobs: [{ ...job, id: 99 }] }]) {
      providerMock(run, invalid);
      await expect(collectGitHubJob(target, 'fixture-token')).rejects.toThrow();
      jest.restoreAllMocks();
    }
  });
  it('rejects mismatched job attempt or commit, duplicate steps and reversed time', async () => {
    for (const change of [{ run_attempt: 3 }, { head_sha: 'b'.repeat(40) },
      { steps: [job.steps[0], job.steps[0]] }, { completed_at: '2026-12-08T09:59:00Z' }]) {
      providerMock(run, { total_count: 1, jobs: [{ ...job, ...change }] });
      await expect(collectGitHubJob(target, 'fixture-token')).rejects.toThrow();
      jest.restoreAllMocks();
    }
  });
  it('preserves failed provider outcomes and never grants authorization', async () => {
    providerMock({ ...run, conclusion: 'failure' }, { total_count: 1, jobs: [{ ...job, conclusion: 'failure' }] });
    expect(await collectGitHubJob(target, 'fixture-token')).toMatchObject({
      runOutcome: 'FAILED', jobOutcome: 'FAILED', authorizationGranted: false,
    });
  });
  it('rejects a non-completed run or unsupported outcome', async () => {
    providerMock({ ...run, status: 'in_progress' });
    await expect(collectGitHubJob(target, 'fixture-token')).rejects.toThrow();
    jest.restoreAllMocks();
    providerMock({ ...run, conclusion: 'neutral' });
    await expect(collectGitHubJob(target, 'fixture-token')).rejects.toThrow();
  });
  it('rejects oversized provider bodies even without a content-length header', async () => {
    jest.spyOn(global, 'fetch').mockResolvedValue(new Response('x'.repeat(2 * 1024 * 1024 + 1)));
    await expect(collectGitHubJob(target, 'fixture-token')).rejects.toThrow();
  });
  it('rejects a path traversal target before invoking fetch', async () => {
    const fetcher = providerMock();
    await expect(collectGitHubJob({ ...target, repository: '../repo' }, 'fixture-token')).rejects.toThrow();
    expect(fetcher).not.toHaveBeenCalled();
  });
});

const describePosix = ['linux', 'darwin'].includes(process.platform) ? describe : describe.skip;
describePosix('real fixed-fixture subprocess observation', () => {
  it('captures real exit zero and actual artifact bytes', async () => {
    const result = await observeFixture('pass');
    expect(result.command).toMatchObject({ exitCode: 0, outcome: 'PASSED' });
    expect(result.artifact?.bytes.toString()).toBe('lattice-fixture-v1');
    expect(result.stdoutDigest).toBe(createHash('sha256').update('lattice-fixture-v1').digest('hex'));
    expect(result).toMatchObject({ provenance: 'fixed-trusted-fixture-only', authorizationGranted: false });
  });
  it('preserves the actual nonzero process exit', async () => {
    const result = await observeFixture('fail');
    expect(result.command).toMatchObject({ exitCode: 7, outcome: 'FAILED' });
    expect(result.artifact).toBeNull();
  });
  it('kills the fixed timeout fixture and does not claim success', async () => {
    const result = await observeFixture('timeout', 100);
    expect(result.command.outcome).toBe('TIMEOUT');
    expect(result).toMatchObject({ outputComplete: false, stdoutDigest: null });
    expect(result.artifact).toBeNull();
  });
  it('rejects output overflow even if the child exits zero', async () => {
    const result = await observeFixture('overflow');
    expect(result.command.outcome).toBe('ERROR');
    expect(result).toMatchObject({ outputComplete: false, stdoutDigest: null });
    expect(result.artifact).toBeNull();
  });
  it('records signal termination as an error', async () => {
    const result = await observeFixture('signal');
    expect(result.command.outcome).toBe('ERROR');
    expect(result.signal).toBe('SIGTERM');
  });
  it('does not inherit the parent environment', async () => {
    // Darwin can initialize environment entries even with an empty envp.
    // Measure a clean Node child independently. Never print names or values.
    const cleanCount = process.platform === 'darwin'
      ? childProcess.execFileSync(process.execPath, [
          '-e', 'process.stdout.write(String(Object.keys(process.env).length));',
        ], { env: {} as NodeJS.ProcessEnv, encoding: 'utf8', timeout: 3000 })
      : '0';
    expect(cleanCount).toMatch(/^\d+$/);

    const spawn = jest.spyOn(childProcess, 'spawn');
    const result = await observeFixture('environment');
    expect(spawn).toHaveBeenCalledTimes(1);
    const supplied = spawn.mock.calls[0][2]?.env;
    expect(supplied).toBeDefined();
    expect(Object.keys(supplied!)).toHaveLength(0);
    expect(result.command.outcome).toBe('PASSED');
    expect(result.artifact?.bytes.toString()).toBe(cleanCount);
  });
});

describe('bounded artifact byte acquisition', () => {
  const bytes = Buffer.from('actual fixture bytes');
  const digest = createHash('sha256').update(bytes).digest('hex');
  async function* stream(data = bytes) { yield data.subarray(0, 5); yield data.subarray(5); }
  const item = () => ({ artifactId: 'fixture', expectedSize: bytes.length, expectedSha256: digest, stream: stream() });
  it('recomputes the manifest from actual streamed bytes', async () => {
    const result = await collectArtifactBytes([item()]);
    expect(result.manifest.artifacts).toEqual([{ artifactId: 'fixture', sha256: digest, sizeBytes: bytes.length }]);
    expect(result.artifacts[0].bytes).toEqual(bytes);
    expect(result.authorizationGranted).toBe(false);
  });
  it('rejects same-size substituted bytes', async () => {
    await expect(collectArtifactBytes([{ ...item(), stream: stream(Buffer.alloc(bytes.length)) }])).rejects.toThrow();
  });
  it('rejects oversized, truncated and duplicate streams', async () => {
    for (const input of [[{ ...item(), expectedSize: 1 }], [{ ...item(), expectedSize: bytes.length + 1 }], [item(), item()]]) {
      await expect(collectArtifactBytes(input)).rejects.toThrow();
    }
  });
  it('rejects oversized declarations before reading the stream', async () => {
    let read = false;
    async function* untouched() { read = true; yield bytes; }
    await expect(collectArtifactBytes([{ ...item(), expectedSize: 32 * 1024 * 1024 + 1, stream: untouched() }])).rejects.toThrow();
    expect(read).toBe(false);
  });
});
