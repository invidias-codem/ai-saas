import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import {
  structuredPolicyDigest, executionObservationsDigest, artifactManifestDigest,
  verifyStructuredExecution, type StructuredPolicy, type ExecutionObservation,
  type ArtifactManifest, type ProviderJob, type TrustedExecutionContext,
  type ArtifactBytes,
} from '@/lib/engineering-evidence/structured-execution';
import { registrySigningBytes, type RegistryPayload } from '@/lib/engineering-evidence/verifier-registry';
import { attestationSigningBytes, verifierKeyFingerprint, type AttestationPayload } from '@/lib/engineering-evidence/signed-attestation';

const now = 1796688000;
const owner = generateKeyPairSync('ed25519');
const verifier = generateKeyPairSync('ed25519');
const pem = (k: typeof owner) => k.publicKey.export({ type: 'spki', format: 'pem' }).toString();
const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');
const identity = {
  repository: 'invidias-codem/ai-saas', candidateCommitSha: 'a'.repeat(40),
  workflowId: '123', workflowRunId: '456', jobId: '789', runAttempt: 2,
};
const ownerAnchor = {
  registryId: 'test-registry', ownerId: 'owner-principal',
  ownerKeyId: verifierKeyFingerprint(pem(owner)), ownerPublicKeyPem: pem(owner),
  implementerIds: ['engineering-agent'],
};
const issuerKeyId = verifierKeyFingerprint(pem(verifier));
const registryPayload: RegistryPayload = {
  schemaVersion: 1, registryId: ownerAnchor.registryId, ownerId: ownerAnchor.ownerId,
  ownerKeyId: ownerAnchor.ownerKeyId, generation: 1, previousDigest: null,
  issuedAt: now - 1000, expiresAt: now + 600,
  keys: [{
    keyId: issuerKeyId, publicKeyPem: pem(verifier), verifierId: 'independent-ci',
    verifierVersion: '1.0.0', repository: identity.repository, workflowId: identity.workflowId,
    notBefore: now - 900, notAfter: now + 1200, revoked: false,
  }],
};
const registryBytes = registrySigningBytes(registryPayload);
const registrySignature = sign(null, registryBytes, owner.privateKey);
const registry = { payload: registryPayload, algorithm: 'Ed25519', signature: registrySignature.toString('base64url') };
const checkpoint = { registryId: ownerAnchor.registryId, generation: 1,
  digest: sha(Buffer.concat([registryBytes, registrySignature])) };
const bytes = Buffer.from('synthetic compiled artifact');
const artifacts: ArtifactBytes[] = [{ artifactId: 'build-output', bytes }];
const manifest: ArtifactManifest = {
  schemaVersion: 1, artifacts: [{ artifactId: 'build-output', sha256: sha(bytes), sizeBytes: bytes.length }],
};
const policy: StructuredPolicy = {
  schemaVersion: 1, policyId: 'native-build-v1', environment: 'windows-x64',
  requiredFeatures: ['windows-ipc'], requiredSteps: [1, 2],
  commands: [
    { commandId: 'compile', stepNumber: 1, argv: ['cargo', 'build', '--release'] },
    { commandId: 'test', stepNumber: 2, argv: ['cargo', 'test', '--features', 'windows-ipc'] },
  ],
  tests: [{ commandId: 'test', testId: 'ipc-replay-denied' }, { commandId: 'test', testId: 'foreign-tenant-denied' }],
  artifacts: [{ artifactId: 'build-output', expectedSha256: null }], maxDurationSeconds: 300,
};
const observations: ExecutionObservation = {
  schemaVersion: 1, identity, environment: policy.environment, enabledFeatures: ['windows-ipc'],
  startedAt: now - 150, completedAt: now - 10,
  steps: [{ stepNumber: 1, outcome: 'PASSED' }, { stepNumber: 2, outcome: 'PASSED' }],
  commands: policy.commands.map((c, i) => ({
    ...c, startedAt: now - 140 + i * 40, completedAt: now - 110 + i * 40,
    outcome: 'PASSED', exitCode: 0,
  })),
  tests: policy.tests.map(t => ({ ...t, outcome: 'PASSED' })),
};
const provider: ProviderJob = {
  identity, environment: observations.environment, runStatus: 'completed', runOutcome: 'PASSED',
  jobStatus: 'completed', jobOutcome: 'PASSED', startedAt: observations.startedAt,
  completedAt: observations.completedAt, steps: observations.steps,
};
const trusted: TrustedExecutionContext = {
  identity, verifierId: 'independent-ci', verifierVersion: '1.0.0', challenge: 'e'.repeat(64),
  policyDigest: structuredPolicyDigest(policy), registry, ownerAnchor, checkpoint, now,
};
function envelope(o = observations, m = manifest, p = policy, changes: Partial<AttestationPayload> = {}) {
  const payload: AttestationPayload = {
    schemaVersion: 1, issuerKeyId, audience: 'lattice-engineering-evidence', ...identity,
    verifierId: trusted.verifierId, verifierVersion: trusted.verifierVersion, challenge: trusted.challenge,
    policyDigest: structuredPolicyDigest(p), observationsDigest: executionObservationsDigest(o),
    artifactManifestDigest: artifactManifestDigest(m), issuedAt: now - 5, expiresAt: now + 60,
    outcome: 'PASSED', ...changes,
  };
  return { payload, algorithm: 'Ed25519', signature: sign(null, attestationSigningBytes(payload), verifier.privateKey).toString('base64url') };
}
function check({
  o = observations, m = manifest, p = policy, job = provider,
  blobs = artifacts, context = trusted, signed = envelope(o, m, p),
}: {
  o?: ExecutionObservation; m?: ArtifactManifest; p?: StructuredPolicy; job?: unknown;
  blobs?: ArtifactBytes[]; context?: TrustedExecutionContext; signed?: unknown;
} = {}) {
  return verifyStructuredExecution(signed, p, o, m, job, blobs, context);
}

describe('EI-5E.2a structured execution attestation', () => {
  it('verifies exact multiple commands, tests, provider job and artifact bytes without authorization', () => {
    expect(check()).toMatchObject({ verified: true, authorizationGranted: false, replayConsumed: false,
      policyDigest: trusted.policyDigest, observationsDigest: executionObservationsDigest(observations),
      artifactManifestDigest: artifactManifestDigest(manifest) });
  });
  it('rejects unsigned observations substituted after signing', () => {
    const o = { ...observations, enabledFeatures: [] };
    expect(check({ o, signed: envelope() }).verified).toBe(false);
  });
  it('rejects independently signed but non-approved policy substitution', () => {
    expect(check({ p: { ...policy, policyId: 'other-policy' } }).verified).toBe(false);
  });
  it.each(['workflowId', 'workflowRunId', 'jobId'] as const)('rejects mismatched provider %s', field => {
    expect(check({ job: { ...provider, identity: { ...identity, [field]: '999' } } }).verified).toBe(false);
  });
  it('rejects wrong repository, source commit, and rerun attempt', () => {
    for (const change of [{ repository: 'other/repo' }, { candidateCommitSha: 'b'.repeat(40) }, { runAttempt: 3 }]) {
      expect(check({ job: { ...provider, identity: { ...identity, ...change } } }).verified).toBe(false);
    }
  });
  it('rejects a valid signature carrying a failed or skipped execution outcome', () => {
    for (const outcome of ['FAILED', 'SKIPPED', 'NOT_EXECUTED'] as const) {
      expect(check({ signed: envelope(observations, manifest, policy, { outcome }) }).verified).toBe(false);
    }
  });
  it('rejects provider failure, cancellation and non-completed status', () => {
    for (const job of [{ ...provider, runOutcome: 'FAILED' }, { ...provider, jobOutcome: 'CANCELLED' },
      { ...provider, jobStatus: 'in_progress' }]) expect(check({ job }).verified).toBe(false);
  });
  it('rejects wrong environment or feature set even when signed', () => {
    for (const o of [{ ...observations, environment: 'linux-x64' },
      { ...observations, enabledFeatures: [] }, { ...observations, enabledFeatures: ['windows-ipc', 'unexpected'] }]) {
      expect(check({ o, job: { ...provider, environment: o.environment } }).verified).toBe(false);
    }
  });
  it('rejects skipped, omitted or contradictory required provider steps', () => {
    for (const steps of [[{ stepNumber: 1, outcome: 'PASSED' as const }, { stepNumber: 2, outcome: 'SKIPPED' as const }],
      observations.steps.slice(0, 1), [...observations.steps, observations.steps[0]]]) {
      expect(check({ o: { ...observations, steps }, job: { ...provider, steps } }).verified).toBe(false);
    }
    expect(check({ job: { ...provider, steps: [{ stepNumber: 1, outcome: 'PASSED' }] } }).verified).toBe(false);
  });
  it('rejects missing, duplicate and unexpected commands', () => {
    for (const commands of [observations.commands.slice(0, 1), [...observations.commands, observations.commands[0]],
      [...observations.commands, { ...observations.commands[0], commandId: 'extra' }]]) {
      expect(check({ o: { ...observations, commands } }).verified).toBe(false);
    }
  });
  it('rejects substituted argv, wrong step, failed or missing exit status', () => {
    for (const change of [{ argv: ['cargo', 'test'] }, { stepNumber: 1 },
      { exitCode: 1 }, { exitCode: null }, { outcome: 'SKIPPED' as const }]) {
      const commands = [observations.commands[0], { ...observations.commands[1], ...change }];
      expect(check({ o: { ...observations, commands } }).verified).toBe(false);
    }
  });
  it('rejects execution timestamps outside the job or after signature issuance', () => {
    const commands = [{ ...observations.commands[0], startedAt: observations.startedAt - 1 }, observations.commands[1]];
    expect(check({ o: { ...observations, commands } }).verified).toBe(false);
    const o = { ...observations, completedAt: now };
    expect(check({ o, job: { ...provider, completedAt: now } }).verified).toBe(false);
  });
  it('rejects skipped, omitted, duplicate or unbound tests', () => {
    for (const tests of [observations.tests.slice(0, 1), [...observations.tests, observations.tests[0]],
      [{ ...observations.tests[0], outcome: 'SKIPPED' as const }, observations.tests[1]],
      [...observations.tests, { commandId: 'nonexistent', testId: 'extra', outcome: 'PASSED' as const }]]) {
      expect(check({ o: { ...observations, tests } }).verified).toBe(false);
    }
  });
  it('rejects a matching test name attached to the wrong command', () => {
    expect(check({ o: { ...observations, tests: [{ ...observations.tests[0], commandId: 'compile' }, observations.tests[1]] } }).verified).toBe(false);
  });
  it('rejects missing, duplicate, extra and altered artifact bytes', () => {
    for (const blobs of [[], [...artifacts, artifacts[0]], [...artifacts, { artifactId: 'extra', bytes }],
      [{ artifactId: 'build-output', bytes: Buffer.alloc(bytes.length, 0) }]]) {
      expect(check({ blobs }).verified).toBe(false);
    }
  });
  it('rejects a signed false manifest even with genuine artifact bytes', () => {
    const m = { ...manifest, artifacts: [{ ...manifest.artifacts[0], sha256: 'f'.repeat(64) }] };
    expect(check({ m }).verified).toBe(false);
  });
  it('enforces an independently pinned expected artifact hash when configured', () => {
    const p = { ...policy, artifacts: [{ artifactId: 'build-output', expectedSha256: 'f'.repeat(64) }] };
    expect(check({ p, context: { ...trusted, policyDigest: structuredPolicyDigest(p) } }).verified).toBe(false);
  });
  it('rejects stale registry checkpoints and challenge substitution', () => {
    expect(check({ context: { ...trusted, checkpoint: { ...checkpoint, generation: 2 } } }).verified).toBe(false);
    expect(check({ context: { ...trusted, challenge: 'f'.repeat(64) } }).verified).toBe(false);
  });
  it('canonicalizes object property order but binds array ordering', () => {
    const reordered = Object.fromEntries(Object.entries(observations).reverse()) as ExecutionObservation;
    expect(executionObservationsDigest(reordered)).toBe(executionObservationsDigest(observations));
    expect(executionObservationsDigest({ ...observations, commands: [...observations.commands].reverse() }))
      .not.toBe(executionObservationsDigest(observations));
  });
  it('does not claim replay prevention or emit a qualification receipt', () => {
    const signed = envelope();
    expect(check({ signed })).toEqual(check({ signed }));
    expect(check({ signed })).toMatchObject({ verified: true, replayConsumed: false, authorizationGranted: false });
    expect(check({ signed })).not.toHaveProperty('receiptId');
  });
});
