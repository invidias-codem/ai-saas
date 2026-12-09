// EI-5E.2b.1: offline runner plan and external-oracle test report contract.
// This module never invokes a container engine, runs candidate code, signs,
// or establishes independent custody. Host inputs must be independently pinned.
import { createHash } from 'node:crypto';
import { z } from 'zod';

const hash = z.string().regex(/^[a-f0-9]{64}$/);
const id = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._:/@-]{0,159}$/);
const numericId = z.string().regex(/^[1-9][0-9]{0,19}$/);
const epoch = z.number().int().min(1).max(253402300799);
const argvArg = z.string().max(1024).regex(/^[\x20-\x7e]*$/);
const identitySchema = z.object({
  repository: z.string().max(200).regex(/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/),
  repositoryId: numericId, candidateCommitSha: z.string().regex(/^[a-f0-9]{40}$/),
  workflowId: numericId, workflowRunId: numericId, jobId: numericId,
  runAttempt: z.number().int().min(1).max(1_000_000),
}).strict();
const probeSchema = z.object({
  commandId: id, testId: id, challenge: hash,
  argv: z.array(argvArg).max(32),
  expectedExitCode: z.literal(0), expectedStdoutSha256: hash, expectedStderrSha256: hash,
}).strict();
export const RunnerPolicySchema = z.object({
  schemaVersion: z.literal(1), identity: identitySchema, policyDigest: hash,
  challenge: hash, harnessDigest: hash, imageManifestDigest: hash,
  // Local image reference with immutable manifest digest; no implicit pull.
  imageRepository: z.string().max(200).regex(/^[a-z0-9][a-z0-9._-]*(?::[0-9]{1,5})?(?:\/[a-z0-9][a-z0-9._-]*)+$/),
  memoryMiB: z.number().int().min(64).max(1024),
  cpuMillis: z.number().int().min(250).max(2000),
  pids: z.number().int().min(8).max(128),
  tmpMiB: z.number().int().min(1).max(64),
  timeoutMs: z.number().int().min(100).max(30000),
  maxOutputBytes: z.number().int().min(1).max(65536),
  probes: z.array(probeSchema).min(1).max(64),
}).strict();
export type RunnerPolicy = z.infer<typeof RunnerPolicySchema>;
const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');
const key = (p: {commandId: string; testId: string}) => JSON.stringify([p.commandId, p.testId]);
function normalize(input: unknown): RunnerPolicy {
  const p = RunnerPolicySchema.parse(input);
  if (new Set(p.probes.map(key)).size !== p.probes.length ||
      new Set(p.probes.map(x => x.challenge)).size !== p.probes.length ||
      p.probes.some(x => x.challenge === p.challenge)) throw new Error('ambiguous probe identity');
  return p;
}
export function runnerPolicyDigest(input: unknown): string {
  // Zod reconstructs strict objects in schema order; arrays are intentionally ordered.
  return sha(Buffer.from(JSON.stringify(['lattice.evidence.runner-policy.v1', normalize(input)]), 'utf8'));
}

export interface RunnerPlan {
  readonly planDigest: string;
  readonly containerName: string;
  readonly createArgs: readonly string[];
  readonly requiredHostChecks: readonly string[];
  readonly isolationQualified: false;
  readonly authorizationGranted: false;
}
const HOST_CHECKS = [
  'independently-pinned-image-and-source', 'image-config-no-volumes-or-secrets',
  'isolated-rootless-engine-no-host-socket', 'verified-seccomp-and-kernel-policy',
  'verified-resource-enforcement', 'candidate-cannot-reach-observer-or-signer',
  'verified-network-denial', 'verified-process-tree-termination-and-teardown',
] as const;

/**
 * Construct an inert Docker create argument vector for ONE fresh probe.
 * No host mounts, host namespaces, privileged mode, shell, implicit pulls or
 * candidate-controlled engine flags. The image entrypoint and image config
 * MUST be independently reviewed; Docker flags do not prove isolation.
 */
export function planIsolatedProbe(input: unknown, pinnedDigest: string, commandId: string, testId: string): RunnerPlan {
  const p = normalize(input);
  const digest = runnerPolicyDigest(p);
  if (digest !== pinnedDigest) throw new Error('runner policy pin mismatch');
  const probe = p.probes.find(x => x.commandId === commandId && x.testId === testId);
  if (!probe) throw new Error('unknown probe');
  const name = 'lattice-evidence-' + probe.challenge;
  const args = [
    'create', '--name', name, '--pull', 'never', '--network', 'none', '--ipc', 'none',
    '--read-only', '--user', '65532:65532', '--cap-drop', 'ALL',
    '--security-opt', 'no-new-privileges=true', '--pids-limit', String(p.pids),
    '--memory', p.memoryMiB + 'm', '--memory-swap', p.memoryMiB + 'm',
    '--cpus', (p.cpuMillis / 1000).toFixed(3),
    '--tmpfs', '/tmp:rw,noexec,nosuid,nodev,size=' + p.tmpMiB + 'm',
    '--workdir', '/tmp', '--log-driver', 'none', '--no-healthcheck',
    // Fixed target protocol: no shell and no arbitrary entrypoint override.
    '--entrypoint', '/candidate/probe',
    p.imageRepository + '@sha256:' + p.imageManifestDigest, ...probe.argv,
  ];
  return { planDigest: digest, containerName: name, createArgs: args,
    requiredHostChecks: [...HOST_CHECKS], isolationQualified: false, authorizationGranted: false };
}

const observationSchema = z.object({
  commandId: id, testId: id, challenge: hash, planDigest: hash,
  instanceId: hash, imageManifestDigest: hash, harnessDigest: hash,
  startedAt: epoch, completedAt: epoch, durationMs: z.number().int().min(0).max(60000),
  exitCode: z.number().int().min(0).max(255).nullable(),
  signal: z.string().regex(/^SIG[A-Z0-9]{1,12}$/).nullable(),
  termination: z.enum(['EXITED', 'TIMEOUT', 'OUTPUT_LIMIT', 'ERROR']),
  outputComplete: z.boolean(),
}).strict();
export type SupervisorObservation = z.infer<typeof observationSchema>;
export interface ProbeCapture {
  readonly observation: SupervisorObservation;
  readonly stdout: Buffer;
  readonly stderr: Buffer;
}
export interface DraftOracleReport {
  readonly reportDigest: string;
  readonly tests: readonly {commandId: string; testId: string; outcome: 'PASSED' | 'FAILED' | 'TIMEOUT' | 'ERROR'}[];
  readonly source: 'external-oracle-draft';
  readonly provenanceQualified: false;
  readonly isolationQualified: false;
  readonly authorizationGranted: false;
}
type ReportResult = {readonly derived: true; readonly report: DraftOracleReport} |
  {readonly derived: false; readonly reason: string; readonly authorizationGranted: false};
const deny = (reason: string): ReportResult => ({ derived: false, reason, authorizationGranted: false });

/**
 * External black-box oracle: candidate output is DATA, not a test report.
 * Exit/signal/timing metadata must come from a protected supervisor. This
 * function cannot authenticate that supervisor or prove the container ran.
 * A draft report cannot enter the existing qualification receipt pathway.
 */
export function deriveExternalOracleReport(input: unknown, pinnedDigest: string,
  captures: readonly ProbeCapture[], now: number): ReportResult {
  try {
    const p = normalize(input);
    if (runnerPolicyDigest(p) !== pinnedDigest || !epoch.safeParse(now).success ||
        !Array.isArray(captures) || captures.length !== p.probes.length) return deny('policy or capture inventory mismatch');
    const observed = captures.map(c => ({ ...c, observation: observationSchema.parse(c.observation) }));
    if (new Set(observed.map(c => key(c.observation))).size !== observed.length ||
        new Set(observed.map(c => c.observation.instanceId)).size !== observed.length) {
      return deny('duplicate probe or reused runtime instance');
    }
    const records: Array<{commandId: string; testId: string; outcome: 'PASSED' | 'FAILED' | 'TIMEOUT' | 'ERROR';
      observation: SupervisorObservation; stdoutSha256: string; stderrSha256: string}> = [];
    for (const probe of p.probes) {
      const capture = observed.find(c => key(c.observation) === key(probe));
      if (!capture) return deny('missing probe');
      const o = capture.observation;
      if (o.challenge !== probe.challenge || o.planDigest !== pinnedDigest ||
          o.imageManifestDigest !== p.imageManifestDigest || o.harnessDigest !== p.harnessDigest ||
          o.completedAt < o.startedAt || o.completedAt > now ||
          Math.abs((o.completedAt - o.startedAt) * 1000 - o.durationMs) > 1000 ||
          !Buffer.isBuffer(capture.stdout) || !Buffer.isBuffer(capture.stderr) ||
          capture.stdout.length + capture.stderr.length > p.maxOutputBytes) return deny('invalid supervisor observation');
      const stdoutSha256 = sha(capture.stdout), stderrSha256 = sha(capture.stderr);
      let outcome: 'PASSED' | 'FAILED' | 'TIMEOUT' | 'ERROR';
      if (o.termination === 'TIMEOUT' || o.durationMs > p.timeoutMs) outcome = 'TIMEOUT';
      else if (o.termination !== 'EXITED' || o.signal !== null || o.exitCode === null || !o.outputComplete) outcome = 'ERROR';
      else outcome = o.exitCode === probe.expectedExitCode && stdoutSha256 === probe.expectedStdoutSha256 &&
        stderrSha256 === probe.expectedStderrSha256 ? 'PASSED' : 'FAILED';
      records.push({ commandId: probe.commandId, testId: probe.testId, outcome, observation: o, stdoutSha256, stderrSha256 });
    }
    const reportDigest = sha(Buffer.from(JSON.stringify(['lattice.evidence.external-oracle.v1', pinnedDigest, records]), 'utf8'));
    return { derived: true, report: { reportDigest, tests: records.map(({ commandId, testId, outcome }) =>
      ({ commandId, testId, outcome })), source: 'external-oracle-draft', provenanceQualified: false,
      isolationQualified: false, authorizationGranted: false } };
  } catch { return deny('invalid external oracle input'); }
}
