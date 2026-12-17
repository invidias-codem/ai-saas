import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import {
  registrySigningBytes, verifyRegistrySnapshot, verifyRegistryTransition, authenticateWithRegistry,
  type RegistryPayload, type OwnerTrustAnchor, type SignedRegistry, type RegistryCheckpoint,
} from '@/lib/engineering-evidence/verifier-registry';
import {
  verifierKeyFingerprint, attestationSigningBytes, type TrustedVerifierKey,
  type EvidenceBindings, type AttestationPayload,
} from '@/lib/engineering-evidence/signed-attestation';

const now = 1796688000;
const owner = generateKeyPairSync('ed25519');
const signer = generateKeyPairSync('ed25519');
const successor = generateKeyPairSync('ed25519');
const foreign = generateKeyPairSync('ed25519');
const pem = (pair: typeof owner) => pair.publicKey.export({ type: 'spki', format: 'pem' }).toString();
const anchor: OwnerTrustAnchor = {
  registryId: 'engineering-prod-registry', ownerId: 'owner-principal',
  ownerKeyId: verifierKeyFingerprint(pem(owner)), ownerPublicKeyPem: pem(owner),
  implementerIds: ['engineering-agent'],
};
const key: TrustedVerifierKey = {
  keyId: verifierKeyFingerprint(pem(signer)), publicKeyPem: pem(signer),
  verifierId: 'independent-verifier', verifierVersion: '1.0.0',
  repository: 'invidias-codem/ai-saas', workflowId: '123',
  notBefore: now - 30, notAfter: now + 3600, revoked: false,
};
const nextKey: TrustedVerifierKey = {
  ...key, keyId: verifierKeyFingerprint(pem(successor)), publicKeyPem: pem(successor),
  notBefore: now, notAfter: now + 7200,
};
const genesisPayload: RegistryPayload = {
  schemaVersion: 1, registryId: anchor.registryId, ownerId: anchor.ownerId,
  ownerKeyId: anchor.ownerKeyId, generation: 1, previousDigest: null,
  issuedAt: now - 60, expiresAt: now + 1800, keys: [key],
};
function signed(payload: RegistryPayload, pair = owner): SignedRegistry {
  return { payload, algorithm: 'Ed25519',
    signature: sign(null, registrySigningBytes(payload), pair.privateKey).toString('base64url') };
}
function checkpointFor(registry: SignedRegistry): RegistryCheckpoint {
  return { registryId: registry.payload.registryId, generation: registry.payload.generation,
    digest: createHash('sha256').update(registrySigningBytes(registry.payload))
      .update(Buffer.from(registry.signature, 'base64url')).digest('hex') };
}
const genesis = signed(genesisPayload);
const checkpoint = checkpointFor(genesis);
const nextPayload: RegistryPayload = {
  ...genesisPayload, generation: 2, previousDigest: checkpoint.digest,
  issuedAt: now, expiresAt: now + 1800, keys: [{ ...key, revoked: true }, nextKey],
};
const rotated = signed(nextPayload);
const nextCheckpoint = checkpointFor(rotated);
const verify = (value: unknown = genesis, pin = checkpoint, root = anchor, clock = now) =>
  verifyRegistrySnapshot(value, root, pin, clock);
const advance = (value: unknown = rotated, previous: unknown = genesis, pin = checkpoint, clock = now) =>
  verifyRegistryTransition(previous, value, anchor, pin, clock);
const context: EvidenceBindings = {
  audience: 'lattice-engineering-evidence', repository: key.repository,
  candidateCommitSha: 'a'.repeat(40), workflowId: key.workflowId, workflowRunId: '456',
  jobId: '789', runAttempt: 2, verifierId: key.verifierId, verifierVersion: key.verifierVersion,
  policyDigest: 'b'.repeat(64), artifactManifestDigest: 'c'.repeat(64),
  observationsDigest: 'd'.repeat(64), challenge: 'e'.repeat(64),
};
function evidence(k = key, pair = signer, issuedAt = now) {
  const payload: AttestationPayload = {
    ...context, schemaVersion: 1, issuerKeyId: k.keyId,
    issuedAt, expiresAt: issuedAt + 60, outcome: 'PASSED',
  };
  return { payload, algorithm: 'Ed25519',
    signature: sign(null, attestationSigningBytes(payload), pair.privateKey).toString('base64url') };
}

describe('EI-5E.1 owner-signed verifier registry', () => {
  it('verifies an exact independently pinned genesis without granting authority', () => {
    expect(verify()).toEqual({ verified: true, checkpoint, authorizationGranted: false });
  });
  it('supports an owner-signed empty registry that denies all evidence', () => {
    const empty = signed({ ...genesisPayload, keys: [] });
    expect(verify(empty, checkpointFor(empty)).verified).toBe(true);
    expect(authenticateWithRegistry(evidence(), empty, anchor, checkpointFor(empty), context, now).authenticated).toBe(false);
  });
  it('rejects a self-signed registry even if its digest is presented as the checkpoint', () => {
    const fake = signed(genesisPayload, signer);
    expect(verify(fake, checkpointFor(fake)).verified).toBe(false);
  });
  it('rejects an owner fingerprint substituted independently of the public key', () => {
    expect(verify(genesis, checkpoint, { ...anchor, ownerPublicKeyPem: pem(foreign) }).verified).toBe(false);
  });
  it('rejects missing, malformed and unpinned snapshots', () => {
    for (const value of [null, {}, { ...genesis, algorithm: 'none' }, { ...genesis, signature: '' },
      { ...genesis, publicKeyPem: pem(foreign) }, { ...genesis, payload: { ...genesis.payload, extra: true } }]) {
      expect(verify(value).verified).toBe(false);
    }
    expect(verify(genesis, { ...checkpoint, digest: 'f'.repeat(64) }).verified).toBe(false);
    expect(verify(genesis, { ...checkpoint, generation: 2 }).verified).toBe(false);
  });
  it('rejects tampering with an already signed snapshot', () => {
    expect(verify({ ...genesis, payload: { ...genesis.payload, keys: [{ ...key, revoked: true }] } }).verified).toBe(false);
  });
  it('rejects future, expired and overly long registry validity', () => {
    for (const change of [
      { issuedAt: now + 1 }, { expiresAt: now }, { expiresAt: now + 86401 },
    ]) {
      const value = signed({ ...genesisPayload, ...change });
      expect(verify(value, checkpointFor(value)).verified).toBe(false);
    }
  });
  it('rejects owner/verifier and implementer/verifier identity overlap', () => {
    for (const k of [{ ...key, verifierId: anchor.ownerId }, { ...key, verifierId: 'engineering-agent' },
      { ...key, keyId: anchor.ownerKeyId, publicKeyPem: anchor.ownerPublicKeyPem }]) {
      const value = signed({ ...genesisPayload, keys: [k] });
      expect(verify(value, checkpointFor(value)).verified).toBe(false);
    }
    expect(verify(genesis, checkpoint, { ...anchor, implementerIds: [anchor.ownerId] }).verified).toBe(false);
  });
  it('rejects duplicate keys, wrong fingerprints and backdated genesis enrollment', () => {
    for (const list of [[key, key], [{ ...key, publicKeyPem: pem(foreign) }],
      [{ ...key, notBefore: genesisPayload.issuedAt - 1 }]]) {
      const value = signed({ ...genesisPayload, keys: list });
      expect(verify(value, checkpointFor(value)).verified).toBe(false);
    }
  });
  it('uses stable canonical ordering regardless of property or key-array order', () => {
    const reversed = { ...nextPayload, keys: [...nextPayload.keys].reverse() };
    expect(registrySigningBytes(reversed)).toEqual(registrySigningBytes(nextPayload));
  });
  it('validates a rotation and revocation as a proposal, without persisting it', () => {
    expect(advance()).toEqual({ verified: true, checkpoint: nextCheckpoint, authorizationGranted: false });
    expect(verify(rotated).verified).toBe(false);
    expect(verify(rotated, nextCheckpoint).verified).toBe(true);
  });
  it('rejects skipped generations, wrong predecessor and nonmonotonic issuance', () => {
    for (const change of [{ generation: 3 }, { previousDigest: 'f'.repeat(64) },
      { issuedAt: genesisPayload.issuedAt }]) {
      expect(advance(signed({ ...nextPayload, ...change })).verified).toBe(false);
    }
  });
  it('rejects removing old keys and changing enrolled key metadata', () => {
    for (const keys of [[nextKey], [{ ...key, repository: 'other/repo' }, nextKey],
      [{ ...key, notAfter: key.notAfter + 1 }, nextKey]]) {
      expect(advance(signed({ ...nextPayload, keys })).verified).toBe(false);
    }
  });
  it('rejects backdated new keys', () => {
    expect(advance(signed({ ...nextPayload, keys: [key, { ...nextKey, notBefore: now - 1 }] })).verified).toBe(false);
  });
  it('rejects unrevoking a previously revoked key', () => {
    const undone = signed({ ...nextPayload, generation: 3, previousDigest: nextCheckpoint.digest,
      issuedAt: now + 1, keys: [key, nextKey] });
    expect(advance(undone, rotated, nextCheckpoint, now + 1).verified).toBe(false);
  });
  it('denies a stale registry using the latest independently stored checkpoint', () => {
    expect(verify(genesis, nextCheckpoint).verified).toBe(false);
    expect(authenticateWithRegistry(evidence(), genesis, anchor, nextCheckpoint, context, now).authenticated).toBe(false);
  });
  it('denies expired predecessor recovery through the ordinary rotation path', () => {
    expect(advance(rotated, genesis, checkpoint, genesisPayload.expiresAt).verified).toBe(false);
  });
  it('accepts the enrolled key before rotation without authorizing execution', () => {
    expect(authenticateWithRegistry(evidence(), genesis, anchor, checkpoint, context, now))
      .toMatchObject({ authenticated: true, authorizationGranted: false, replayConsumed: false });
  });
  it('denies the revoked key and accepts the replacement under the new checkpoint', () => {
    expect(authenticateWithRegistry(evidence(), rotated, anchor, nextCheckpoint, context, now).authenticated).toBe(false);
    expect(authenticateWithRegistry(evidence(nextKey, successor), rotated, anchor, nextCheckpoint, context, now))
      .toMatchObject({ authenticated: true, authorizationGranted: false, replayConsumed: false });
  });
  it('does not claim durable rollback protection when a caller presents an old trusted checkpoint', () => {
    expect(verify(genesis, checkpoint).verified).toBe(true);
    // The host must load its latest checkpoint from independent durable storage.
    // This primitive cannot detect rollback of that storage itself.
    expect(verify(genesis, nextCheckpoint).verified).toBe(false);
  });
});
