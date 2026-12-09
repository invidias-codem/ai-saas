import { createHash, createPublicKey, generateKeyPairSync, sign } from 'node:crypto';
import {
  authenticateEvidence, attestationSigningBytes, verifierKeyFingerprint,
  type AttestationPayload, type EvidenceBindings, type SignedAttestation,
  type TrustedVerifierKey,
} from '@/lib/engineering-evidence/signed-attestation';

const now = 1796688000;
const keys = generateKeyPairSync('ed25519');
const foreign = generateKeyPairSync('ed25519');
const pem = keys.publicKey.export({ type: 'spki', format: 'pem' }).toString();
const root: TrustedVerifierKey = {
  keyId: verifierKeyFingerprint(pem), publicKeyPem: pem,
  verifierId: 'independent-ci', verifierVersion: '1.0.0',
  repository: 'invidias-codem/ai-saas', workflowId: '123',
  notBefore: now - 1000, notAfter: now + 1000, revoked: false,
};
const expected: EvidenceBindings = {
  audience: 'lattice-engineering-evidence', repository: root.repository,
  candidateCommitSha: 'a'.repeat(40), workflowId: root.workflowId,
  workflowRunId: '456', jobId: '789', runAttempt: 2,
  verifierId: root.verifierId, verifierVersion: root.verifierVersion,
  policyDigest: 'b'.repeat(64), artifactManifestDigest: 'c'.repeat(64),
  observationsDigest: 'd'.repeat(64), challenge: 'e'.repeat(64),
};
const payload: AttestationPayload = {
  ...expected, schemaVersion: 1, issuerKeyId: root.keyId,
  issuedAt: now - 10, expiresAt: now + 60, outcome: 'PASSED',
};
function envelope(changes: Partial<AttestationPayload> = {}, key = keys.privateKey): SignedAttestation {
  const p = { ...payload, ...changes };
  return { payload: p, algorithm: 'Ed25519', signature: sign(null, attestationSigningBytes(p), key).toString('base64url') };
}
const check = (value: unknown, roots: TrustedVerifierKey[] = [root], context = expected, clock = now) =>
  authenticateEvidence(value, roots, context, clock);

describe('EI-5E Ed25519 evidence authentication (synthetic independent keys)', () => {
  it('authenticates a correctly signed and scoped statement without granting authority', () => {
    expect(check(envelope())).toMatchObject({
      authenticated: true, outcome: 'PASSED', authorizationGranted: false,
      replayConsumed: false, challenge: expected.challenge,
      attestationDigest: expect.stringMatching(/^[a-f0-9]{64}$/),
    });
  });
  it('produces stable signing bytes independent of property insertion order', () => {
    const reordered = Object.fromEntries(Object.entries(payload).reverse()) as AttestationPayload;
    expect(attestationSigningBytes(reordered)).toEqual(attestationSigningBytes(payload));
  });
  it('rejects signatures made by an untrusted private key', () => {
    expect(check(envelope({}, foreign.privateKey)).authenticated).toBe(false);
  });
  it('rejects payload modification after signing', () => {
    const e = envelope();
    expect(check({ ...e, payload: { ...e.payload, outcome: 'FAILED' } }).authenticated).toBe(false);
  });
  it('rejects unknown key IDs even with a valid signature', () => {
    expect(check(envelope({ issuerKeyId: 'f'.repeat(64) })).authenticated).toBe(false);
  });
  it('rejects missing and duplicate trust roots', () => {
    expect(check(envelope(), []).authenticated).toBe(false);
    expect(check(envelope(), [root, root]).authenticated).toBe(false);
  });
  it('rejects revoked, expired and not-yet-valid trust roots', () => {
    for (const r of [
      { ...root, revoked: true }, { ...root, notAfter: now },
      { ...root, notBefore: now + 1 },
    ]) expect(check(envelope(), [r]).authenticated).toBe(false);
  });
  it('rejects substituted public keys and mismatched verifier scope', () => {
    const otherPem = foreign.publicKey.export({ type: 'spki', format: 'pem' }).toString();
    for (const r of [
      { ...root, publicKeyPem: otherPem }, { ...root, verifierId: 'other' },
      { ...root, repository: 'other/repo' }, { ...root, workflowId: '999' },
      { ...root, verifierVersion: '2.0.0' },
    ]) expect(check(envelope(), [r]).authenticated).toBe(false);
  });
  it('rejects expired, future, reversed and excessively long validity windows', () => {
    for (const change of [
      { expiresAt: now }, { issuedAt: now + 1 }, { expiresAt: now - 11 },
      { expiresAt: now + 601 },
    ]) expect(check(envelope(change)).authenticated).toBe(false);
  });
  it.each([
    ['repository', 'other/repo'], ['candidateCommitSha', 'f'.repeat(40)],
    ['workflowId', '999'], ['workflowRunId', '999'], ['jobId', '999'],
    ['runAttempt', 3], ['verifierId', 'other'], ['verifierVersion', '2.0.0'],
    ['policyDigest', 'f'.repeat(64)], ['artifactManifestDigest', 'f'.repeat(64)],
    ['observationsDigest', 'f'.repeat(64)], ['challenge', 'f'.repeat(64)],
  ] as const)('rejects valid signatures with wrong %s binding', (field, value) => {
    expect(check(envelope({ [field]: value })).authenticated).toBe(false);
  });
  it('rejects malformed envelopes, extra properties and algorithm substitution', () => {
    const e = envelope();
    for (const v of [
      null, {}, { ...e, algorithm: 'none' }, { ...e, signature: '' },
      { ...e, signature: e.signature + '=' },
      { ...e, publicKey: pem }, { ...e, payload: { ...e.payload, extra: 'unbound' } },
      { ...e, payload: { ...e.payload, audience: 'other-service' } },
      { ...e, payload: { ...e.payload, candidateCommitSha: 'abc' } },
    ]) expect(check(v).authenticated).toBe(false);
  });
  it('rejects noncanonical base64url aliases for the same signature bytes', () => {
    const e = envelope();
    const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
    const last = alphabet.indexOf(e.signature.slice(-1));
    const alias = e.signature.slice(0, -1) + alphabet[last + 1];
    expect(Buffer.from(alias, 'base64url')).toEqual(Buffer.from(e.signature, 'base64url'));
    expect(check({ ...e, signature: alias }).authenticated).toBe(false);
  });
  it('does not mistake an authenticated failed or skipped statement for success', () => {
    for (const outcome of ['FAILED', 'SKIPPED', 'NOT_EXECUTED', 'ERROR'] as const) {
      expect(check(envelope({ outcome }))).toMatchObject({
        authenticated: true, outcome, authorizationGranted: false, replayConsumed: false,
      });
    }
  });
  it('rejects invalid trusted clock inputs', () => {
    expect(check(envelope(), [root], expected, NaN).authenticated).toBe(false);
    expect(check(envelope(), [root], expected, now + 0.1).authenticated).toBe(false);
  });
  it('does not pretend repeated authentication consumes replay state', () => {
    const e = envelope();
    expect(check(e)).toEqual(check(e));
    expect(check(e)).toMatchObject({ authenticated: true, replayConsumed: false, authorizationGranted: false });
    expect(check(e, [root], { ...expected, challenge: 'f'.repeat(64) }).authenticated).toBe(false);
  });
  it('rejects RSA and private key material as trust roots', () => {
    const rsa = generateKeyPairSync('rsa', { modulusLength: 2048 });
    expect(() => verifierKeyFingerprint(rsa.publicKey.export({ type: 'spki', format: 'pem' }).toString())).toThrow();
    expect(() => verifierKeyFingerprint(keys.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString())).toThrow();
  });
});

// Fixed public test vector independently reproduced in Node and Python.
// Public test material only; never enroll this key into a real trust registry.
it('matches the independent canonical encoding and Ed25519 known-answer vector', () => {
  const publicKey = createPublicKey({
    key: Buffer.from('302a300506032b6570032100d75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a', 'hex'),
    format: 'der', type: 'spki',
  }).export({ type: 'spki', format: 'pem' }).toString();
  const keyId = '06e3fd8fda29bb60ab59557de61edb0aecdb231134be30e75b455f8e1b792fa9';
  const fixedPayload = { ...payload, issuerKeyId: keyId };
  expect(verifierKeyFingerprint(publicKey)).toBe(keyId);
  expect(createHash('sha256').update(attestationSigningBytes(fixedPayload)).digest('hex'))
    .toBe('3ec5b481f5cc210058e3146aa813902e1000a7f60673d5ab797a8e7ef0aee692');
  const fixedEnvelope = {
    payload: fixedPayload, algorithm: 'Ed25519',
    signature: 'KK_NQADNgNFNTTr-U8oNOTiw6hq-h7ZFWSJShGLOVyZUOCxczdPTxCCZVCDdzSOV2KgbNk43SXgkWtIeQFD6CA',
  };
  expect(check(fixedEnvelope, [{ ...root, keyId, publicKeyPem: publicKey }]))
    .toMatchObject({ authenticated: true, authorizationGranted: false, replayConsumed: false });
});
