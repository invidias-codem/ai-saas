// EI-5E.2a: structured, independently observed single-job execution evidence.
// No log inference, execution, artifact download, signer, persistence or authority.
// All trusted inputs must be supplied by an independently governed collector.
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { ExecutionOutcomeSchema } from './receipts';
import { SignedAttestationSchema, type EvidenceBindings } from './signed-attestation';
import { authenticateWithRegistry, type OwnerTrustAnchor, type RegistryCheckpoint } from './verifier-registry';

const hash = z.string().regex(/^[a-f0-9]{64}$/);
const id = z.string().min(1).max(160).regex(/^[A-Za-z0-9][A-Za-z0-9._:/@-]*$/);
const numericId = z.string().regex(/^[1-9][0-9]{0,19}$/);
const epoch = z.number().int().min(1).max(253402300799);
const step = z.number().int().min(1).max(10000);
const arg = z.string().max(2048).regex(/^[\x20-\x7e]*$/);
const argv = z.array(arg).min(1).max(64).refine(a => a[0].length > 0);
const identitySchema = z.object({
  repository: z.string().max(200).regex(/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/),
  candidateCommitSha: z.string().regex(/^[a-f0-9]{40}$/),
  workflowId: numericId, workflowRunId: numericId, jobId: numericId,
  runAttempt: z.number().int().min(1).max(1_000_000),
}).strict();
const commandSpec = z.object({ commandId: id, stepNumber: step, argv }).strict();
const testSpec = z.object({ commandId: id, testId: id }).strict();
const artifactSpec = z.object({ artifactId: id, expectedSha256: hash.nullable() }).strict();
const artifactRecord = z.object({
  artifactId: id, sha256: hash, sizeBytes: z.number().int().min(0).max(32 * 1024 * 1024),
}).strict();
const stepRecord = z.object({ stepNumber: step, outcome: ExecutionOutcomeSchema }).strict();
const commandRecord = commandSpec.extend({
  startedAt: epoch, completedAt: epoch, outcome: ExecutionOutcomeSchema,
  exitCode: z.number().int().min(0).max(255).nullable(),
}).strict();
const testRecord = testSpec.extend({ outcome: ExecutionOutcomeSchema }).strict();

export const StructuredPolicySchema = z.object({
  schemaVersion: z.literal(1), policyId: id, environment: id,
  requiredFeatures: z.array(id).max(64),
  requiredSteps: z.array(step).min(1).max(128),
  commands: z.array(commandSpec).min(1).max(128),
  tests: z.array(testSpec).min(1).max(2048),
  artifacts: z.array(artifactSpec).min(1).max(64),
  maxDurationSeconds: z.number().int().min(1).max(86400),
}).strict();
export const ExecutionObservationSchema = z.object({
  schemaVersion: z.literal(1), identity: identitySchema, environment: id,
  enabledFeatures: z.array(id).max(64),
  startedAt: epoch, completedAt: epoch,
  steps: z.array(stepRecord).min(1).max(128),
  commands: z.array(commandRecord).min(1).max(128),
  tests: z.array(testRecord).min(1).max(2048),
}).strict();
export const ArtifactManifestSchema = z.object({
  schemaVersion: z.literal(1), artifacts: z.array(artifactRecord).min(1).max(64),
}).strict();
// Normalized metadata from an independently authenticated provider API;
// this schema does NOT itself authenticate a provider response.
export const ProviderJobSchema = z.object({
  identity: identitySchema, runStatus: z.literal('completed'),
  runOutcome: ExecutionOutcomeSchema, jobStatus: z.literal('completed'),
  jobOutcome: ExecutionOutcomeSchema, environment: id,
  startedAt: epoch, completedAt: epoch,
  steps: z.array(stepRecord).min(1).max(128),
}).strict();
export type StructuredPolicy = z.infer<typeof StructuredPolicySchema>;
export type ExecutionObservation = z.infer<typeof ExecutionObservationSchema>;
export type ArtifactManifest = z.infer<typeof ArtifactManifestSchema>;
export type ProviderJob = z.infer<typeof ProviderJobSchema>;
export interface ArtifactBytes { readonly artifactId: string; readonly bytes: Buffer }
export interface TrustedExecutionContext {
  readonly identity: z.infer<typeof identitySchema>;
  readonly verifierId: string;
  readonly verifierVersion: string;
  readonly challenge: string;
  readonly policyDigest: string;
  readonly registry: unknown;
  readonly ownerAnchor: OwnerTrustAnchor;
  readonly checkpoint: RegistryCheckpoint;
  readonly now: number;
}
type Result =
  | { readonly verified: true; readonly attestationDigest: string;
      readonly policyDigest: string; readonly observationsDigest: string;
      readonly artifactManifestDigest: string; readonly authorizationGranted: false;
      readonly replayConsumed: false }
  | { readonly verified: false; readonly reason: string; readonly authorizationGranted: false };
const deny = (reason: string): Result => ({ verified: false, reason, authorizationGranted: false });
const sha = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
// All schemas use bounded ASCII strings, bounded integers, booleans and null.
// Recursively sort object properties; preserve array order as part of v1.
function canonical(value: unknown): string {
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  if (value !== null && typeof value === 'object') {
    return '{' + Object.entries(value).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)
      .map(([k, v]) => JSON.stringify(k) + ':' + canonical(v)).join(',') + '}';
  }
  return JSON.stringify(value);
}
const domainHash = (domain: string, value: unknown) =>
  sha(Buffer.from(canonical([domain, value]), 'utf8'));
export const structuredPolicyDigest = (p: StructuredPolicy) =>
  domainHash('lattice.engineering-evidence.policy.v1', StructuredPolicySchema.parse(p));
export const executionObservationsDigest = (o: ExecutionObservation) =>
  domainHash('lattice.engineering-evidence.observations.v1', ExecutionObservationSchema.parse(o));
export const artifactManifestDigest = (m: ArtifactManifest) =>
  domainHash('lattice.engineering-evidence.artifacts.v1', ArtifactManifestSchema.parse(m));
const unique = <T>(items: T[]) => new Set(items).size === items.length;
const equal = (a: unknown, b: unknown) => canonical(a) === canonical(b);
const testKey = (t: { commandId: string; testId: string }) => JSON.stringify([t.commandId, t.testId]);
const sameSet = <T>(a: T[], b: T[]) => unique(a) && unique(b) &&
  a.length === b.length && a.every(v => b.includes(v));

/**
 * Verify a signed statement against independently collected structured records,
 * exact provider metadata, frozen policy and actual artifact bytes. Success is
 * a component result only: no receipt, replay consumption or authorization.
 */
export function verifyStructuredExecution(
  envelope: unknown, policyInput: unknown, observationsInput: unknown,
  manifestInput: unknown, providerInput: unknown,
  artifactBytes: readonly ArtifactBytes[], trusted: TrustedExecutionContext,
): Result {
  try {
    const policy = StructuredPolicySchema.parse(policyInput);
    const o = ExecutionObservationSchema.parse(observationsInput);
    const m = ArtifactManifestSchema.parse(manifestInput);
    const provider = ProviderJobSchema.parse(providerInput);
    const signed = SignedAttestationSchema.parse(envelope);
    const target = identitySchema.parse(trusted.identity);
    const now = epoch.parse(trusted.now);
    const pd = structuredPolicyDigest(policy);
    const od = executionObservationsDigest(o);
    const md = artifactManifestDigest(m);
    if (pd !== trusted.policyDigest || !equal(o.identity, target) || !equal(provider.identity, target)) {
      return deny('policy or provider execution identity mismatch');
    }
    const bindings: EvidenceBindings = {
      audience: 'lattice-engineering-evidence', ...target,
      verifierId: trusted.verifierId, verifierVersion: trusted.verifierVersion,
      challenge: trusted.challenge, policyDigest: pd,
      observationsDigest: od, artifactManifestDigest: md,
    };
    const auth = authenticateWithRegistry(signed, trusted.registry, trusted.ownerAnchor, trusted.checkpoint, bindings, now);
    if (!auth.authenticated) return deny(auth.reason);
    if (auth.outcome !== 'PASSED' || provider.runOutcome !== 'PASSED' || provider.jobOutcome !== 'PASSED') {
      return deny('execution did not pass');
    }
    if (o.environment !== policy.environment || provider.environment !== o.environment ||
        !sameSet(o.enabledFeatures, policy.requiredFeatures)) return deny('environment or feature mismatch');
    if (o.startedAt !== provider.startedAt || o.completedAt !== provider.completedAt ||
        o.completedAt < o.startedAt || o.completedAt > signed.payload.issuedAt ||
        o.completedAt > now || o.completedAt - o.startedAt > policy.maxDurationSeconds) {
      return deny('invalid execution chronology');
    }
    if (!unique(o.steps.map(s => s.stepNumber)) || !unique(provider.steps.map(s => s.stepNumber)) ||
        !equal([...o.steps].sort((a,b) => a.stepNumber-b.stepNumber),
               [...provider.steps].sort((a,b) => a.stepNumber-b.stepNumber)) ||
        !unique(policy.requiredSteps) ||
        !policy.requiredSteps.every(n => o.steps.some(s => s.stepNumber === n && s.outcome === 'PASSED'))) {
      return deny('missing, ambiguous or unsuccessful provider step');
    }
    if (o.steps.some(s => !['PASSED', 'SKIPPED', 'NOT_EXECUTED'].includes(s.outcome))) {
      return deny('contradictory provider step outcome');
    }
    if (!sameSet(policy.commands.map(c => c.commandId), o.commands.map(c => c.commandId))) {
      return deny('missing, extra or duplicate command');
    }
    for (const spec of policy.commands) {
      const c = o.commands.find(v => v.commandId === spec.commandId)!;
      if (!policy.requiredSteps.includes(spec.stepNumber) || c.stepNumber !== spec.stepNumber ||
          !equal(c.argv, spec.argv) || c.outcome !== 'PASSED' || c.exitCode !== 0 ||
          c.startedAt < o.startedAt || c.completedAt > o.completedAt || c.completedAt < c.startedAt) {
        return deny('command mismatch, failure or invalid chronology');
      }
    }
    if (!unique(policy.tests.map(testKey)) || !unique(o.tests.map(testKey)) ||
        !policy.tests.every(t => o.tests.some(v => testKey(v) === testKey(t))) ||
        o.tests.some(t => t.outcome !== 'PASSED' || !o.commands.some(c => c.commandId === t.commandId))) {
      return deny('missing, duplicate, failed or unbound test');
    }
    if (!Array.isArray(artifactBytes) || artifactBytes.length > 64 ||
        !sameSet(policy.artifacts.map(a => a.artifactId), m.artifacts.map(a => a.artifactId)) ||
        !sameSet(m.artifacts.map(a => a.artifactId), artifactBytes.map(a => a.artifactId))) {
      return deny('missing, extra or ambiguous artifact');
    }
    let total = 0;
    for (const entry of m.artifacts) {
      const bytes = artifactBytes.find(a => a.artifactId === entry.artifactId)!.bytes;
      const spec = policy.artifacts.find(a => a.artifactId === entry.artifactId)!;
      if (!Buffer.isBuffer(bytes) || bytes.length !== entry.sizeBytes ||
          (total += bytes.length) > 32 * 1024 * 1024 || sha(bytes) !== entry.sha256 ||
          (spec.expectedSha256 !== null && spec.expectedSha256 !== entry.sha256)) {
        return deny('artifact content or size mismatch');
      }
    }
    return { verified: true, attestationDigest: auth.attestationDigest, policyDigest: pd,
      observationsDigest: od, artifactManifestDigest: md, authorizationGranted: false, replayConsumed: false };
  } catch {
    return deny('invalid structured execution evidence');
  }
}
