import {
  GitHubConnector,
  deriveCheckOutcomes,
  extractExecutedCommand,
  extractExecutedTests,
  parseCommandsFromLogs,
  type WorkflowEvidence,
} from '@/lib/engineering-evidence/github-connector';

type Job = WorkflowEvidence['jobs'][number];
type Step = Job['steps'][number];
const step = (conclusion: string | null = 'success', status = 'completed'): Step => ({
  name: 'Run security tests', status, conclusion, number: 1,
});
const job = (jobId: string, steps: Step[] = [step()]): Job => ({
  jobId, jobName: 'Security tests', status: 'completed', conclusion: 'success', steps,
});
const evidence = (jobs: Job[]): WorkflowEvidence => ({
  repository: 'invidias-codem/ai-saas',
  runId: '1', runNumber: 1, commitSha: 'a'.repeat(40),
  workflowName: 'Security Tests', status: 'completed', conclusion: 'success',
  jobs, artifacts: [],
});
const connector = () => new GitHubConnector({
  repository: 'invidias-codem/ai-saas',
  auth: { token: 'synthetic-test-token' },
});

describe('engineering evidence observation boundary', () => {
  it('accepts a unique completed successful required step', () => {
    expect(deriveCheckOutcomes(evidence([job('1')]), ['Run security tests'])['Run security tests'].passed).toBe(true);
  });

  it.each(['skipped', 'cancelled', 'failure', null])('does not treat %s as passed', conclusion => {
    expect(deriveCheckOutcomes(evidence([job('1', [step(conclusion)])]), ['Run security tests'])['Run security tests'].passed).toBe(false);
  });

  it('rejects an unfinished step despite a success conclusion', () => {
    expect(deriveCheckOutcomes(evidence([job('1', [step('success', 'in_progress')])]), ['Run security tests'])['Run security tests'].passed).toBe(false);
  });

  it('rejects ambiguous same-named matrix steps, including a skipped duplicate', () => {
    expect(deriveCheckOutcomes(evidence([job('1'), job('2', [step('skipped')])]), ['Run security tests'])['Run security tests'].passed).toBe(false);
    expect(deriveCheckOutcomes(evidence([job('1'), job('2')]), ['Run security tests'])['Run security tests'].passed).toBe(false);
  });

  it('extracts explicit timestamped runner markers and ignores unrelated prose', () => {
    expect(parseCommandsFromLogs('2026-12-07T22:32:40.878Z ##[group]Run pnpm test\nordinary log message')).toEqual(['pnpm test']);
  });

  it('does not invent execution commands from a step name when logs are unavailable', async () => {
    const c = connector();
    jest.spyOn(c, 'fetchJobLogs').mockRejectedValue(new Error('logs unavailable'));
    await expect(extractExecutedCommand(c, evidence([job('1')]))).rejects.toThrow('logs unavailable');
  });

  it('does not convert a step label into a passing test when logs are unavailable', async () => {
    const c = connector();
    jest.spyOn(c, 'fetchJobLogs').mockRejectedValue(new Error('logs unavailable'));
    await expect(extractExecutedTests(c, evidence([job('1')]))).rejects.toThrow('logs unavailable');
  });

  it('preserves contradictory failed observations instead of first-pass deduplication', async () => {
    const c = connector();
    jest.spyOn(c, 'fetchJobLogs').mockImplementation(async id => id === '1'
      ? '2026-12-07T22:32:40.878Z test security_check ... ok'
      : '2026-12-07T22:32:40.878Z test security_check ... FAILED');
    expect(await extractExecutedTests(c, evidence([job('1'), job('2')]))).toEqual([{ name: 'security_check', passed: false }]);
  });

  it('does not claim test execution when all relevant steps were skipped', async () => {
    const c = connector();
    const logs = jest.spyOn(c, 'fetchJobLogs');
    expect(await extractExecutedTests(c, evidence([job('1', [step('skipped')])]))).toEqual([]);
    expect(logs).not.toHaveBeenCalled();
  });

  it('fails closed for both configured authority labels until signature verification exists', async () => {
    const c = connector();
    await expect(c.verifyVerifierIdentity('github-actions-test', '1', 'github-actions-oidc')).resolves.toMatchObject({ verified: false });
    await expect(c.verifyVerifierIdentity('lattice-verifier', '1', 'lattice-verifier-v1')).resolves.toMatchObject({ verified: false });
  });
});
