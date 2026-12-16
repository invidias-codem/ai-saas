// EI-5E.0: Offline cryptographic authentication of execution attestations.
// This is a verification primitive, NOT an authorization or replay-consumption API.
// Trust configuration, expected bindings and clock must come from the independent
// verifier control plane, never from the attestation or candidate under test.
import { createHash, createPublicKey, verify } from 'node:crypto';
import { z } from 'zod';
import { ExecutionOutcomeSchema } from './receipts';

const DOMAIN = 'lattice.engineering-evidence.attestation.v1';
const MAX_TTL_SECONDS = 600;
const digest = z.string().regex(/^[a-f0-9]{64}$/);
const identifier = z.string().min(1).max(128).regex(/^[A-Za-z0-9._:/@-]+$/);
const numericId = z.string().regex(/^[1-9][0-9]{0,19}$/);
const epoch = z.number().int().min(1).max(253402300799);
const bindingsSchema = z.object({
  audience: z.literal('lattice-engineering-evidence'),
  repository: z.string().max(200).regex(/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/),
  candidateCommitSha: z.string().regex(/^[a-f0-9]{40}$/),
  workflowId: numericId,
  workflowRunId: numericId,
  jobId: numericId,
  runAttempt: z.number().int().min(1).max(1_000_000),
  verifierId: identifier,
  verifierVersion: identifier,
  policyDigest: digest,
  artifactManifestDigest: digest,
  observationsDigest: digest,
  challenge: digest,
}).strict();

export const AttestationPayloadSchema = bindingsSchema.extend({
  schemaVersion: z.literal(1),
  issuerKeyId: digest,
  issuedAt: epoch,
  expiresAt: epoch,
  outcome: ExecutionOutcomeSchema,
}).strict();

export const SignedAttestationSchema = z.object({
  payload: AttestationPayloadSchema,
  algorithm: z.literal('Ed25519'),
  signature: z.string().regex(/^[A-Za-z0-9_-]{86}$/),
}).strict();

export type EvidenceBindings = z.infer<typeof bindingsSchema>;
export type AttestationPayload = z.infer<typeof AttestationPayloadSchema>;
export type SignedAttestation = z.infer<typeof SignedAttestationSchema>;

export interface TrustedVerifierKey {
  readonly keyId: string; // SHA-256 of DER SubjectPublicKeyInfo
  readonly publicKeyPem: string;
  readonly verifierId: string;
  readonly verifierVersion: string;
  readonly repository: string;
  readonly workflowId: string;
  readonly notBefore: number;
  readonly notAfter: number;
  readonly revoked: boolean;
}

const trustedKeySchema = z.object({
  keyId: digest,
  publicKeyPem: z.string().min(1).max(1024),
  verifierId: identifier,
  verifierVersion: identifier,
  repository: bindingsSchema.shape.repository,
  workflowId: numericId,
  notBefore: epoch,
  notAfter: epoch,
  revoked: z.boolean(),
}).strict();

export type AuthenticationResult =
  | { readonly authenticated: true; readonly outcome: AttestationPayload['outcome'];
      readonly attestationDigest: string; readonly challenge: string;
      readonly authorizationGranted: false; readonly replayConsumed: false }
  | { readonly authenticated: false; readonly reason: string; readonly authorizationGranted: false };

function deny(reason: string): AuthenticationResult {
  return { authenticated: false, reason, authorizationGranted: false };
}

const bindingFields = [
  'audience', 'repository', 'candidateCommitSha', 'workflowId', 'workflowRunId',
  'jobId', 'runAttempt', 'verifierId', 'verifierVersion', 'policyDigest',
  'artifactManifestDigest', 'observationsDigest', 'challenge',
] as const satisfies readonly (keyof EvidenceBindings)[];

// Fixed-order JSON array of scalars; no object-key sorting, optional fields,
// Unicode normalization, or ambiguous string concatenation. The version and
// domain are signed. All string fields are restricted to ASCII by schema.
export function attestationSigningBytes(input: AttestationPayload): Buffer {
  const p = AttestationPayloadSchema.parse(input);
  return Buffer.from(JSON.stringify([
    DOMAIN, p.schemaVersion, p.issuerKeyId,
    ...bindingFields.map(field => p[field]),
    p.issuedAt, p.expiresAt, p.outcome,
  ]), 'utf8');
}

export function verifierKeyFingerprint(publicKeyPem: string): string {
  if (!publicKeyPem.startsWith('-----BEGIN PUBLIC KEY-----') ||
      !publicKeyPem.trimEnd().endsWith('-----END PUBLIC KEY-----')) {
    throw new Error('public SPKI PEM required');
  }
  const key = createPublicKey(publicKeyPem);
  if (key.asymmetricKeyType !== 'ed25519') throw new Error('Ed25519 public key required');
  return createHash('sha256').update(key.export({ type: 'spki', format: 'der' })).digest('hex');
}

/**
 * Authenticate signed bytes under a preconfigured, scoped trust root.
 * A valid signature authenticates the verifier's statement, not its truth.
 * The caller must independently recompute artifact/observation digests and
 * atomically consume its challenge in durable storage before any acceptance.
 * This pure function intentionally cannot grant authority or consume replay state.
 */
export function authenticateEvidence(
  envelope: unknown,
  trustedKeys: readonly TrustedVerifierKey[],
  expected: EvidenceBindings,
  nowEpochSeconds: number,
): AuthenticationResult {
  try {
    const parsed = SignedAttestationSchema.safeParse(envelope);
    const context = bindingsSchema.safeParse(expected);
    if (!parsed.success || !context.success || !epoch.safeParse(nowEpochSeconds).success) {
      return deny('invalid attestation or trusted context');
    }
    const { payload: p, signature } = parsed.data;
    for (const field of bindingFields) {
      if (p[field] !== context.data[field]) return deny('binding mismatch: ' + field);
    }
    if (p.issuedAt > nowEpochSeconds || p.expiresAt <= nowEpochSeconds ||
        p.expiresAt <= p.issuedAt || p.expiresAt - p.issuedAt > MAX_TTL_SECONDS) {
      return deny('invalid attestation validity window');
    }
    if (!Array.isArray(trustedKeys) || trustedKeys.length > 64) return deny('invalid trust registry');
    const registry = z.array(trustedKeySchema).safeParse(trustedKeys);
    if (!registry.success) return deny('invalid trust registry');
    if (new Set(registry.data.map(k => k.keyId)).size !== registry.data.length) {
      return deny('ambiguous trust registry');
    }
    const root = registry.data.find(k => k.keyId === p.issuerKeyId);
    if (!root || root.revoked || root.notBefore > p.issuedAt ||
        root.notAfter < p.expiresAt || root.notAfter <= nowEpochSeconds ||
        root.notBefore >= root.notAfter) return deny('untrusted or inactive verifier key');
    if (root.verifierId !== p.verifierId || root.verifierVersion !== p.verifierVersion ||
        root.repository !== p.repository || root.workflowId !== p.workflowId) {
      return deny('verifier trust scope mismatch');
    }
    if (verifierKeyFingerprint(root.publicKeyPem) !== root.keyId) {
      return deny('verifier key fingerprint mismatch');
    }
    const bytes = Buffer.from(signature, 'base64url');
    if (bytes.length !== 64 || bytes.toString('base64url') !== signature) {
      return deny('noncanonical signature');
    }
    const message = attestationSigningBytes(p);
    if (!verify(null, message, createPublicKey(root.publicKeyPem), bytes)) {
      return deny('signature verification failed');
    }
    return {
      authenticated: true,
      outcome: p.outcome,
      attestationDigest: createHash('sha256').update(message).update(bytes).digest('hex'),
      challenge: p.challenge,
      authorizationGranted: false,
      replayConsumed: false,
    };
  } catch {
    return deny('cryptographic verification error');
  }
}
