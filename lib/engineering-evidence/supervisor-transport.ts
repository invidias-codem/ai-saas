// EI-5E.2b.2a: normalized pre-start inspection and authenticated supervisor
// observation envelope. No engine, network listener, key custody, or live gate.
// All expected inputs MUST be loaded by an independently protected controller.
import { createHash, createPublicKey, verify } from 'node:crypto';
import { z } from 'zod';
import { RunnerPolicySchema, runnerPolicyDigest, planIsolatedProbe, deriveExternalOracleReport,
  type ProbeCapture, type DraftOracleReport } from './isolated-runner';
import { verifierKeyFingerprint } from './signed-attestation';

const hex = z.string().regex(/^[a-f0-9]{64}$/);
const id = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._:/@-]{0,159}$/);
const time = z.number().int().min(1).max(253402300799);
const count = z.number().int().min(0).max(1000000);
const arg = z.string().max(1024).regex(/^[\x20-\x7e]*$/);
const observation = z.object({
  commandId: id, testId: id, challenge: hex, planDigest: hex, instanceId: hex,
  imageManifestDigest: hex, harnessDigest: hex, startedAt: time, completedAt: time,
  durationMs: z.number().int().min(0).max(60000),
  exitCode: z.number().int().min(0).max(255).nullable(),
  signal: z.string().regex(/^SIG[A-Z0-9]{1,12}$/).nullable(),
  termination: z.enum(['EXITED','TIMEOUT','OUTPUT_LIMIT','ERROR']), outputComplete: z.boolean(),
}).strict();

// Normalization from authenticated engine/host observations is a future adapter,
// never an assertion supplied by candidate code. Exact strict schema v1.
export const RuntimeInspectionSchema = z.object({
  instanceId: hex, containerName: z.string().max(128),
  imageManifestDigest: hex, imageConfigDigest: hex, environmentDigest: hex,
  rawInspectionDigest: hex, inspectedAt: time,
  state: z.literal('created'), rootless: z.boolean(), cgroupVersion: z.literal(2),
  cgroupDriver: z.literal('systemd'), networkMode: z.literal('none'),
  ipcMode: z.literal('none'), pidNamespace: z.literal('private'),
  privileged: z.boolean(), readOnlyRoot: z.boolean(), noNewPrivileges: z.boolean(),
  seccompEnforcing: z.boolean(), uid: count, gid: count,
  capDrop: z.array(id).max(64), capAdd: z.array(id).max(64),
  hostMountCount: count, volumeCount: count, deviceCount: count,
  publishedPortCount: count, healthcheckDisabled: z.boolean(),
  restartPolicy: z.literal('no'), tty: z.boolean(),
  entrypoint: z.literal('/candidate/probe'), argv: z.array(arg).max(32),
  memoryMiB: count, memorySwapMiB: count, cpuMillis: count, pids: count,
  tmpMiB: count, tmpNoexec: z.boolean(), tmpNosuid: z.boolean(), tmpNodev: z.boolean(),
}).strict();

const cleanup = z.object({
  instanceId: hex, observedAt: time, rawCleanupDigest: hex,
  containerAbsent: z.boolean(), remainingProcesses: count,
  remainingMounts: count, remainingVolumes: count,
}).strict();
const record = z.object({
  inspection: RuntimeInspectionSchema, observation, cleanup,
  stdoutSha256: hex, stderrSha256: hex,
  stdoutBytes: z.number().int().min(0).max(65536),
  stderrBytes: z.number().int().min(0).max(65536),
}).strict();

export const SupervisorPayloadSchema = z.object({
  schemaVersion: z.literal(1), audience: z.literal('lattice-evidence-supervisor'),
  supervisorId: id, supervisorKeyId: hex, runnerPolicyDigest: hex,
  sessionChallenge: hex, issuedAt: time, expiresAt: time,
  records: z.array(record).min(1).max(64),
}).strict();
const envelopeSchema = z.object({
  payload: SupervisorPayloadSchema, algorithm: z.literal('Ed25519'),
  signature: z.string().regex(/^[A-Za-z0-9_-]{86}$/),
}).strict();
const anchorSchema = z.object({
  supervisorId: id, supervisorKeyId: hex, publicKeyPem: z.string().min(1).max(1024),
  ownerId: id, ownerKeyId: hex, verifierId: id, verifierKeyId: hex,
  implementerIds: z.array(id).min(1).max(64),
  expectedImageConfigDigest: hex, expectedEnvironmentDigest: hex,
  sessionNotBefore: time, now: time,
}).strict();
export type RuntimeInspection = z.infer<typeof RuntimeInspectionSchema>;
export type SupervisorPayload = z.infer<typeof SupervisorPayloadSchema>;
export type SupervisorTrust = z.infer<typeof anchorSchema>;
const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');
const key = (p: {commandId: string; testId: string}) => JSON.stringify([p.commandId,p.testId]);

export function supervisorSigningBytes(input: unknown): Buffer {
  // Strict Zod object reconstruction defines property order in v1.
  return Buffer.from(JSON.stringify(['lattice.evidence.supervisor-envelope.v1',
    SupervisorPayloadSchema.parse(input)]), 'utf8');
}

type Result = {readonly authenticated: false; readonly reason: string; readonly authorizationGranted: false} |
  {readonly authenticated: true; readonly envelopeDigest: string; readonly report: DraftOracleReport;
    readonly configurationMatched: true; readonly liveIsolationQualified: false;
    readonly provenanceQualified: false; readonly replayConsumed: false; readonly authorizationGranted: false};
const deny = (reason: string): Result => ({ authenticated: false, reason, authorizationGranted: false });

/**
 * Compare independently normalized engine inspection before START. The
 * protected adapter must call this before launching and must prevent config
 * mutation between inspection and start. A match alone grants no authority.
 */
export function validatePreStartInspection(policyInput: unknown, pinnedDigest: string,
  commandId: string, testId: string, inspectionInput: unknown,
  expectedInstanceId: string, trustInput: SupervisorTrust):
  {readonly matched: boolean; readonly authorizationGranted: false} {
  try {
    const policy = RunnerPolicySchema.parse(policyInput);
    const trust = anchorSchema.parse(trustInput);
    const i = RuntimeInspectionSchema.parse(inspectionInput);
    const plan = planIsolatedProbe(policy,pinnedDigest,commandId,testId);
    const probe = policy.probes.find(p => p.commandId === commandId && p.testId === testId);
    if (!probe || !hex.safeParse(expectedInstanceId).success ||
        i.instanceId !== expectedInstanceId || i.containerName !== plan.containerName ||
        i.imageManifestDigest !== policy.imageManifestDigest ||
        i.imageConfigDigest !== trust.expectedImageConfigDigest ||
        i.environmentDigest !== trust.expectedEnvironmentDigest ||
        i.inspectedAt < trust.sessionNotBefore || i.inspectedAt > trust.now ||
        trust.sessionNotBefore > trust.now) return {matched:false,authorizationGranted:false};
    if (!i.rootless || i.privileged || !i.readOnlyRoot || !i.noNewPrivileges || !i.seccompEnforcing ||
          i.uid !== 65532 || i.gid !== 65532 || i.capDrop.length !== 1 || i.capDrop[0] !== 'ALL' ||
          i.capAdd.length !== 0 || i.hostMountCount !== 0 || i.volumeCount !== 0 || i.deviceCount !== 0 ||
          i.publishedPortCount !== 0 || !i.healthcheckDisabled || i.tty ||
          JSON.stringify(i.argv) !== JSON.stringify(probe.argv) ||
          i.memoryMiB !== policy.memoryMiB || i.memorySwapMiB !== policy.memoryMiB ||
          i.cpuMillis !== policy.cpuMillis || i.pids !== policy.pids || i.tmpMiB !== policy.tmpMiB ||
          !i.tmpNoexec || !i.tmpNosuid || !i.tmpNodev) return {matched:false,authorizationGranted:false};
    return {matched:true,authorizationGranted:false};
  } catch { return {matched:false,authorizationGranted:false}; }
}

/**
 * Verify signed supervisor records, actual captured bytes, normalized config and
 * cleanup claims. No I/O. Signature authenticates the claim, not the underlying
 * engine or kernel state. Raw inspection/cleanup bytes must be separately
 * retained and validated by the protected collector before operational use.
 */
export function authenticateSupervisorReport(envelope: unknown, policyInput: unknown, pinnedDigest: string,
  captures: readonly ProbeCapture[], trustInput: SupervisorTrust): Result {
  try {
    const policy = RunnerPolicySchema.parse(policyInput);
    const trust = anchorSchema.parse(trustInput);
    const {payload: p, signature} = envelopeSchema.parse(envelope);
    if (runnerPolicyDigest(policy) !== pinnedDigest || p.runnerPolicyDigest !== pinnedDigest ||
        p.sessionChallenge !== policy.challenge || p.supervisorId !== trust.supervisorId ||
        p.supervisorKeyId !== trust.supervisorKeyId) return deny('supervisor context mismatch');
    if (new Set([trust.supervisorId,trust.ownerId,trust.verifierId,...trust.implementerIds]).size !==
        3 + trust.implementerIds.length ||
        new Set([trust.supervisorKeyId,trust.ownerKeyId,trust.verifierKeyId]).size !== 3 ||
        verifierKeyFingerprint(trust.publicKeyPem) !== trust.supervisorKeyId) return deny('supervisor authority mismatch');
    if (trust.sessionNotBefore > trust.now || p.issuedAt < trust.sessionNotBefore ||
        p.issuedAt > trust.now || p.expiresAt <= trust.now || p.expiresAt <= p.issuedAt ||
        p.expiresAt - p.issuedAt > 300) return deny('supervisor validity window');
    const sig = Buffer.from(signature,'base64url');
    const message = supervisorSigningBytes(p);
    if (sig.length !== 64 || sig.toString('base64url') !== signature ||
        !verify(null,message,createPublicKey(trust.publicKeyPem),sig)) return deny('invalid supervisor signature');
    if (!Array.isArray(captures) || captures.length !== policy.probes.length ||
        p.records.length !== policy.probes.length ||
        new Set(p.records.map(r => key(r.observation))).size !== p.records.length ||
        new Set(p.records.map(r => r.observation.instanceId)).size !== p.records.length ||
        new Set(captures.map(c => key(c.observation))).size !== captures.length) return deny('incomplete or duplicate inventory');

    for (const probe of policy.probes) {
      const r = p.records.find(v => key(v.observation) === key(probe));
      const c = captures.find(v => key(v.observation) === key(probe));
      if (!r || !c) return deny('missing required capture');
      const o = r.observation, i = r.inspection, t = r.cleanup;
      const plan = planIsolatedProbe(policy,pinnedDigest,probe.commandId,probe.testId);
      if (JSON.stringify(observation.parse(c.observation)) !== JSON.stringify(o) ||
          !Buffer.isBuffer(c.stdout) || !Buffer.isBuffer(c.stderr) ||
          c.stdout.length !== r.stdoutBytes || c.stderr.length !== r.stderrBytes ||
          c.stdout.length + c.stderr.length > policy.maxOutputBytes ||
          sha(c.stdout) !== r.stdoutSha256 || sha(c.stderr) !== r.stderrSha256) return deny('capture content mismatch');
      if (o.instanceId !== i.instanceId || o.instanceId !== t.instanceId ||
          i.containerName !== plan.containerName || i.imageManifestDigest !== policy.imageManifestDigest ||
          i.imageConfigDigest !== trust.expectedImageConfigDigest || i.environmentDigest !== trust.expectedEnvironmentDigest ||
          i.inspectedAt < trust.sessionNotBefore || i.inspectedAt > o.startedAt ||
          o.completedAt < o.startedAt || t.observedAt < o.completedAt || t.observedAt > p.issuedAt) {
        return deny('runtime identity or chronology mismatch');
      }
      if (!validatePreStartInspection(policy,pinnedDigest,probe.commandId,probe.testId,i,o.instanceId,trust).matched) {
        return deny('runtime configuration mismatch');
      }
      if (!t.containerAbsent || t.remainingProcesses !== 0 || t.remainingMounts !== 0 || t.remainingVolumes !== 0) {
        return deny('runtime cleanup incomplete');
      }
    }
    const derived = deriveExternalOracleReport(policy,pinnedDigest,captures,trust.now);
    if (!derived.derived) return deny(derived.reason);
    return { authenticated: true, envelopeDigest: sha(Buffer.concat([message,sig])), report: derived.report,
      configurationMatched: true, liveIsolationQualified: false, provenanceQualified: false,
      replayConsumed: false, authorizationGranted: false };
  } catch { return deny('invalid supervisor report'); }
}
