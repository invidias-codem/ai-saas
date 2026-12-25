// EI-5E.1: Owner-signed verifier registry and monotonic rotation protocol.
// No signing keys, mutable global registry, persistence, or release authority.
// The owner anchor, implementer identities, exact checkpoint, and clock MUST
// originate in an independent protected control plane, not the candidate.
import { createHash, createPublicKey, verify } from 'node:crypto';
import { z } from 'zod';
import {
  authenticateEvidence, verifierKeyFingerprint,
  type AuthenticationResult, type EvidenceBindings, type TrustedVerifierKey,
} from './signed-attestation';

const DOMAIN = 'lattice.engineering-evidence.registry.v1';
const MAX_REGISTRY_TTL = 86400;
const hash = z.string().regex(/^[a-f0-9]{64}$/);
const id = z.string().min(1).max(128).regex(/^[A-Za-z0-9._:/@-]+$/);
const time = z.number().int().min(1).max(253402300799);
const generation = z.number().int().min(1).max(Number.MAX_SAFE_INTEGER - 1);
const keySchema = z.object({
  keyId: hash,
  publicKeyPem: z.string().min(1).max(1024),
  verifierId: id,
  verifierVersion: id,
  repository: z.string().max(200).regex(/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/),
  workflowId: z.string().regex(/^[1-9][0-9]{0,19}$/),
  notBefore: time,
  notAfter: time,
  revoked: z.boolean(),
}).strict();
export const RegistryPayloadSchema = z.object({
  schemaVersion: z.literal(1),
  registryId: id,
  ownerId: id,
  ownerKeyId: hash,
  generation,
  previousDigest: hash.nullable(),
  issuedAt: time,
  expiresAt: time,
  keys: z.array(keySchema).max(64),
}).strict();
export const SignedRegistrySchema = z.object({
  payload: RegistryPayloadSchema,
  algorithm: z.literal('Ed25519'),
  signature: z.string().regex(/^[A-Za-z0-9_-]{86}$/),
}).strict();

const ownerSchema = z.object({
  registryId: id,
  ownerId: id,
  ownerKeyId: hash,
  ownerPublicKeyPem: z.string().min(1).max(1024),
  implementerIds: z.array(id).min(1).max(64),
}).strict();
const checkpointSchema = z.object({
  registryId: id,
  generation,
  digest: hash,
}).strict();

export type RegistryPayload = z.infer<typeof RegistryPayloadSchema>;
export type SignedRegistry = z.infer<typeof SignedRegistrySchema>;
export type OwnerTrustAnchor = z.infer<typeof ownerSchema>;
export type RegistryCheckpoint = z.infer<typeof checkpointSchema>;
type Denied = { readonly verified: false; readonly reason: string; readonly authorizationGranted: false };
type Verified = { readonly verified: true; readonly checkpoint: RegistryCheckpoint; readonly authorizationGranted: false };
type SnapshotResult = Verified | Denied;
type InternalResult = (Verified & { payload: RegistryPayload }) | Denied;

const deny = (reason: string): Denied => ({ verified: false, reason, authorizationGranted: false });
const sha = (b: Buffer): string => createHash('sha256').update(b).digest('hex');
const sortedKeys = (keys: readonly TrustedVerifierKey[]) =>
  [...keys].sort((a, b) => a.keyId < b.keyId ? -1 : a.keyId > b.keyId ? 1 : 0);
function keyTuple(k: TrustedVerifierKey) {
  return [k.keyId, k.publicKeyPem, k.verifierId, k.verifierVersion,
    k.repository, k.workflowId, k.notBefore, k.notAfter, k.revoked];
}

// Canonical ordering is independent of JSON property and key-array order.
// Public-key PEM bytes are explicitly signed; only normalized SPKI is accepted.
export function registrySigningBytes(input: RegistryPayload): Buffer {
  const p = RegistryPayloadSchema.parse(input);
  return Buffer.from(JSON.stringify([
    DOMAIN, p.schemaVersion, p.registryId, p.ownerId, p.ownerKeyId,
    p.generation, p.previousDigest, p.issuedAt, p.expiresAt,
    sortedKeys(p.keys).map(keyTuple),
  ]), 'utf8');
}

function canonicalPem(pem: string): boolean {
  return createPublicKey(pem).export({ type: 'spki', format: 'pem' }).toString() === pem;
}

function verifySignedRegistry(value: unknown, anchor: OwnerTrustAnchor, now: number): InternalResult {
  try {
    const parsed = SignedRegistrySchema.safeParse(value);
    const owner = ownerSchema.safeParse(anchor);
    if (!parsed.success || !owner.success || !time.safeParse(now).success) return deny('invalid registry or anchor');
    const a = owner.data;
    const { payload: p, signature } = parsed.data;
    if (new Set(a.implementerIds).size !== a.implementerIds.length ||
        a.implementerIds.includes(a.ownerId)) return deny('invalid authority separation');
    if (p.registryId !== a.registryId || p.ownerId !== a.ownerId || p.ownerKeyId !== a.ownerKeyId ||
        verifierKeyFingerprint(a.ownerPublicKeyPem) !== a.ownerKeyId ||
        !canonicalPem(a.ownerPublicKeyPem)) return deny('owner anchor mismatch');
    if ((p.generation === 1) !== (p.previousDigest === null)) return deny('invalid registry lineage');
    if (p.issuedAt > now || p.expiresAt <= now || p.expiresAt <= p.issuedAt ||
        p.expiresAt - p.issuedAt > MAX_REGISTRY_TTL) return deny('registry validity window');
    const bytes = Buffer.from(signature, 'base64url');
    if (bytes.length !== 64 || bytes.toString('base64url') !== signature) return deny('invalid registry signature encoding');
    const message = registrySigningBytes(p);
    if (!verify(null, message, createPublicKey(a.ownerPublicKeyPem), bytes)) return deny('owner signature invalid');
    if (new Set(p.keys.map(k => k.keyId)).size !== p.keys.length) return deny('duplicate verifier key');
    for (const k of p.keys) {
      if (k.keyId === a.ownerKeyId || k.verifierId === a.ownerId || a.implementerIds.includes(k.verifierId)) {
        return deny('verifier authority overlaps owner or implementer');
      }
      if (k.notBefore >= k.notAfter || verifierKeyFingerprint(k.publicKeyPem) !== k.keyId ||
          !canonicalPem(k.publicKeyPem)) return deny('invalid verifier public key');
      if (p.generation === 1 && k.notBefore < p.issuedAt) return deny('backdated genesis enrollment');
    }
    return {
      verified: true, payload: p,
      checkpoint: { registryId: p.registryId, generation: p.generation,
        digest: sha(Buffer.concat([message, bytes])) },
      authorizationGranted: false,
    };
  } catch {
    return deny('registry verification error');
  }
}

function verifyCurrent(value: unknown, anchor: OwnerTrustAnchor, checkpoint: RegistryCheckpoint, now: number): InternalResult {
  const c = checkpointSchema.safeParse(checkpoint);
  if (!c.success) return deny('invalid trusted checkpoint');
  const result = verifySignedRegistry(value, anchor, now);
  if (!result.verified) return result;
  if (result.checkpoint.registryId !== c.data.registryId ||
      result.checkpoint.generation !== c.data.generation ||
      result.checkpoint.digest !== c.data.digest) return deny('registry checkpoint mismatch');
  return result;
}

/** Authenticate the exact registry version pinned by the protected host. */
export function verifyRegistrySnapshot(value: unknown, anchor: OwnerTrustAnchor, checkpoint: RegistryCheckpoint, now: number): SnapshotResult {
  const result = verifyCurrent(value, anchor, checkpoint, now);
  return result.verified ? { verified: true, checkpoint: result.checkpoint, authorizationGranted: false } : result;
}

/**
 * Propose a next checkpoint only. The protected host must commit the proposal
 * with a durable compare-and-swap against its current checkpoint. Neither this
 * function nor an owner signature can advance stored state by itself.
 * Previous registry must still be valid. Expired-registry recovery is excluded.
 */
export function verifyRegistryTransition(previous: unknown, next: unknown, anchor: OwnerTrustAnchor, checkpoint: RegistryCheckpoint, now: number): SnapshotResult {
  const old = verifyCurrent(previous, anchor, checkpoint, now);
  if (!old.verified) return old;
  const candidate = verifySignedRegistry(next, anchor, now);
  if (!candidate.verified) return candidate;
  const a = old.payload;
  const b = candidate.payload;
  if (b.generation !== a.generation + 1 || b.previousDigest !== old.checkpoint.digest ||
      b.issuedAt <= a.issuedAt) return deny('nonmonotonic registry transition');
  for (const k of a.keys) {
    const replacement = b.keys.find(n => n.keyId === k.keyId);
    if (!replacement) return deny('verifier history removed');
    // All key metadata is immutable except false -> true revocation.
    if (JSON.stringify(keyTuple({ ...replacement, revoked: k.revoked })) !== JSON.stringify(keyTuple(k))) {
      return deny('verifier key metadata changed');
    }
    if (k.revoked && !replacement.revoked) return deny('revocation rollback');
  }
  for (const k of b.keys) {
    if (!a.keys.some(oldKey => oldKey.keyId === k.keyId) && k.notBefore < b.issuedAt) {
      return deny('backdated verifier enrollment');
    }
  }
  return { verified: true, checkpoint: candidate.checkpoint, authorizationGranted: false };
}

/**
 * Authentication using owner-authorized keys and an independently pinned
 * checkpoint. Never exposes a trusted key list to an untrusted caller.
 * Live integration remains disabled; durable replay consumption is separate.
 */
export function authenticateWithRegistry(envelope: unknown, registry: unknown, anchor: OwnerTrustAnchor,
  checkpoint: RegistryCheckpoint, expected: EvidenceBindings, now: number): AuthenticationResult {
  const current = verifyCurrent(registry, anchor, checkpoint, now);
  if (!current.verified) return { authenticated: false, reason: current.reason, authorizationGranted: false };
  return authenticateEvidence(envelope, current.payload.keys, expected, now);
}
