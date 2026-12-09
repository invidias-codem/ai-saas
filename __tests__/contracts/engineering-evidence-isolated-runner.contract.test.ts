import { createHash } from 'node:crypto';
import {
  planIsolatedProbe, runnerPolicyDigest, deriveExternalOracleReport,
  type RunnerPolicy, type ProbeCapture, type SupervisorObservation,
} from '@/lib/engineering-evidence/isolated-runner';
import { observeFixture } from '@/lib/engineering-evidence/execution-collector';

const sha = (b: Buffer | string) => createHash('sha256').update(b).digest('hex');
const now = 1796688000;
const stdout = Buffer.from('expected fixture response');
const stderr = Buffer.alloc(0);
const policy: RunnerPolicy = {
  schemaVersion: 1,
  identity: { repository: 'invidias-codem/ai-saas', repositoryId: '11',
    candidateCommitSha: 'a'.repeat(40), workflowId: '22', workflowRunId: '33', jobId: '44', runAttempt: 2 },
  policyDigest: 'b'.repeat(64), challenge: 'c'.repeat(64), harnessDigest: 'd'.repeat(64),
  imageManifestDigest: 'e'.repeat(64), imageRepository: 'local/lattice-candidate',
  memoryMiB: 128, cpuMillis: 500, pids: 16, tmpMiB: 8, timeoutMs: 1000, maxOutputBytes: 1024,
  probes: [
    { commandId: 'probe-one', testId: 'expected-response', challenge: '1'.repeat(64),
      argv: ['--case', 'one'], expectedExitCode: 0, expectedStdoutSha256: sha(stdout), expectedStderrSha256: sha(stderr) },
    { commandId: 'probe-two', testId: 'expected-response', challenge: '2'.repeat(64),
      argv: ['--case', 'two'], expectedExitCode: 0, expectedStdoutSha256: sha(stdout), expectedStderrSha256: sha(stderr) },
  ],
};
const pin = runnerPolicyDigest(policy);
const captures: ProbeCapture[] = policy.probes.map((p, i) => ({
  observation: { commandId: p.commandId, testId: p.testId, challenge: p.challenge, planDigest: pin,
    instanceId: String(i + 3).repeat(64), imageManifestDigest: policy.imageManifestDigest,
    harnessDigest: policy.harnessDigest, startedAt: now - 2, completedAt: now - 2,
    durationMs: 200, exitCode: 0, signal: null, termination: 'EXITED', outputComplete: true },
  stdout, stderr,
}));
const derive = (c = captures, p: unknown = policy, digest = pin, clock = now) =>
  deriveExternalOracleReport(p, digest, c, clock);
function changed(o: Partial<SupervisorObservation> = {}, output = stdout, err = stderr) {
  return [{ observation: { ...captures[0].observation, ...o }, stdout: output, stderr: err }, captures[1]];
}

describe('EI-5E.2b.1 inert isolated runner plan', () => {
  it('constructs pinned, bounded Docker create argv without executing it', () => {
    const plan = planIsolatedProbe(policy, pin, 'probe-one', 'expected-response');
    expect(plan.createArgs).toEqual([
      'create', '--name', 'lattice-evidence-' + '1'.repeat(64), '--pull', 'never',
      '--network', 'none', '--ipc', 'none', '--read-only', '--user', '65532:65532',
      '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges=true', '--pids-limit', '16',
      '--memory', '128m', '--memory-swap', '128m', '--cpus', '0.500',
      '--tmpfs', '/tmp:rw,noexec,nosuid,nodev,size=8m', '--workdir', '/tmp', '--log-driver', 'none', '--no-healthcheck',
      '--entrypoint', '/candidate/probe', 'local/lattice-candidate@sha256:' + 'e'.repeat(64), '--case', 'one',
    ]);
    expect(plan).toMatchObject({ isolationQualified: false, authorizationGranted: false });
    expect(plan.requiredHostChecks).toContain('candidate-cannot-reach-observer-or-signer');
  });
  it('rejects an unpinned policy or unknown probe', () => {
    expect(() => planIsolatedProbe(policy, 'f'.repeat(64), 'probe-one', 'expected-response')).toThrow();
    expect(() => planIsolatedProbe(policy, pin, 'missing', 'expected-response')).toThrow();
  });
  it('rejects extra engine options and out-of-bounds resource policy', () => {
    for (const p of [{ ...policy, privileged: true }, { ...policy, memoryMiB: 4096 },
      { ...policy, pids: 0 }, { ...policy, timeoutMs: 0 }, { ...policy, imageRepository: '--privileged' }]) {
      expect(() => runnerPolicyDigest(p)).toThrow();
    }
  });
  it('rejects duplicate probe identities and reused challenges', () => {
    for (const probes of [[policy.probes[0], policy.probes[0]],
      [policy.probes[0], { ...policy.probes[1], challenge: policy.probes[0].challenge }],
      [{ ...policy.probes[0], challenge: policy.challenge }]]) {
      expect(() => runnerPolicyDigest({ ...policy, probes })).toThrow();
    }
  });
  it('binds probe arguments, expected outputs, image and harness to the policy pin', () => {
    for (const p of [{ ...policy, harnessDigest: 'f'.repeat(64) }, { ...policy, imageManifestDigest: 'f'.repeat(64) },
      { ...policy, probes: [{ ...policy.probes[0], argv: ['--other'] }, policy.probes[1]] },
      { ...policy, probes: [{ ...policy.probes[0], expectedStdoutSha256: 'f'.repeat(64) }, policy.probes[1]] }]) {
      expect(runnerPolicyDigest(p)).not.toBe(pin);
      expect(() => planIsolatedProbe(p, pin, 'probe-one', 'expected-response')).toThrow();
    }
  });
  it('keeps even flag-like probe arguments after the immutable image argument', () => {
    const p = { ...policy, probes: [{ ...policy.probes[0], argv: ['--privileged', '--network=host'] }] };
    const plan = planIsolatedProbe(p, runnerPolicyDigest(p), 'probe-one', 'expected-response');
    const image = plan.createArgs.indexOf('local/lattice-candidate@sha256:' + policy.imageManifestDigest);
    expect(plan.createArgs.slice(image + 1)).toEqual(['--privileged', '--network=host']);
    expect(plan.createArgs.slice(0, image)).not.toContain('--privileged');
  });
});

describe('external oracle draft report', () => {
  it('derives independently specified expected outcomes from observed bytes, not candidate claims', () => {
    expect(derive()).toMatchObject({ derived: true, report: {
      tests: policy.probes.map(({commandId, testId}) => ({commandId, testId, outcome: 'PASSED'})),
      source: 'external-oracle-draft', provenanceQualified: false, isolationQualified: false, authorizationGranted: false,
    } });
  });
  it('rejects candidate-generated PASS strings that do not match the oracle', () => {
    expect(derive(changed({}, Buffer.from('PASS all tests')))).toMatchObject({
      derived: true, report: { tests: [{ outcome: 'FAILED' }, { outcome: 'PASSED' }] },
    });
  });
  it('does not accept candidate-supplied report fields as supervisor records', () => {
    const fake = { ...captures[0], observation: { ...captures[0].observation, outcome: 'PASSED' } };
    expect(derive([fake, captures[1]]).derived).toBe(false);
  });
  it('denies missing, extra, duplicate and reused-instance captures', () => {
    for (const c of [[], captures.slice(0, 1), [...captures, captures[0]], [captures[0], captures[0]],
      changed({ instanceId: captures[1].observation.instanceId })]) expect(derive(c).derived).toBe(false);
  });
  it.each(['challenge', 'planDigest', 'imageManifestDigest', 'harnessDigest'] as const)
    ('rejects substituted %s', field => {
      expect(derive(changed({ [field]: 'f'.repeat(64) })).derived).toBe(false);
    });
  it('rejects wrong test identity and invalid trusted policy pin', () => {
    expect(derive(changed({ testId: 'other-test' })).derived).toBe(false);
    expect(derive(captures, policy, 'f'.repeat(64)).derived).toBe(false);
  });
  it('rejects reversed, future or inconsistent time observations', () => {
    for (const o of [{ completedAt: now - 3 }, { completedAt: now + 1 }, { durationMs: 5000 }]) {
      expect(derive(changed(o)).derived).toBe(false);
    }
  });
  it('derives failure for nonzero exit or wrong stderr despite matching stdout', () => {
    for (const c of [changed({ exitCode: 7 }), changed({}, stdout, Buffer.from('unexpected stderr'))]) {
      expect(derive(c)).toMatchObject({ derived: true, report: { tests: [{ outcome: 'FAILED' }, { outcome: 'PASSED' }] } });
    }
  });
  it('preserves timeouts even if captured bytes match the oracle', () => {
    expect(derive(changed({ termination: 'TIMEOUT', exitCode: null, outputComplete: false })))
      .toMatchObject({ derived: true, report: { tests: [{ outcome: 'TIMEOUT' }, { outcome: 'PASSED' }] } });
    expect(derive(changed({ startedAt: now - 4, durationMs: 2000 })))
      .toMatchObject({ derived: true, report: { tests: [{ outcome: 'TIMEOUT' }, { outcome: 'PASSED' }] } });
  });
  it('preserves signal, overflow and incomplete output as errors', () => {
    for (const o of [{ signal: 'SIGTERM' }, { termination: 'OUTPUT_LIMIT' as const }, { outputComplete: false }, { exitCode: null }]) {
      expect(derive(changed(o))).toMatchObject({ derived: true, report: { tests: [{ outcome: 'ERROR' }, { outcome: 'PASSED' }] } });
    }
  });
  it('rejects capture beyond the frozen output budget', () => {
    expect(derive(changed({}, Buffer.alloc(policy.maxOutputBytes + 1))).derived).toBe(false);
  });
  it('binds observed bytes in the report digest without granting authority', () => {
    const a = derive(), b = derive(changed({}, Buffer.from('different')));
    if (!a.derived || !b.derived) throw new Error('unexpected denial');
    expect(a.report.reportDigest).not.toBe(b.report.reportDigest);
    expect(a.report).not.toHaveProperty('receiptId');
    expect(a.report.provenanceQualified).toBe(false);
  });
});

const describePosix = ['linux', 'darwin'].includes(process.platform) ? describe : describe.skip;
describePosix('real fixed subprocess to external oracle (NOT a container isolation test)', () => {
  it('derives a passing draft from actual fixture stdout and exit status', async () => {
    const observed = await observeFixture('pass');
    if (!observed.artifact || !observed.outputComplete || observed.stderrSize !== 0) {
      throw new Error('fixture did not produce complete stdout with empty stderr');
    }
    const p = { ...policy, probes: [{ ...policy.probes[0], expectedStdoutSha256: sha('lattice-fixture-v1') }] };
    const digest = runnerPolicyDigest(p);
    const c: ProbeCapture = {
      observation: { ...captures[0].observation, planDigest: digest, startedAt: observed.command.startedAt,
        completedAt: observed.command.completedAt, durationMs: observed.durationMs,
        exitCode: observed.command.exitCode, signal: observed.signal, outputComplete: observed.outputComplete,
        termination: 'EXITED' },
      stdout: observed.artifact.bytes, stderr: Buffer.alloc(0),
    };
    expect(deriveExternalOracleReport(p, digest, [c], Math.floor(Date.now() / 1000))).toMatchObject({
      derived: true, report: { tests: [{ outcome: 'PASSED' }], isolationQualified: false, provenanceQualified: false },
    });
  });
});
