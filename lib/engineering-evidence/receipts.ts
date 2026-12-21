// lib/engineering-evidence/receipts.ts
// EI-5B: Trusted evidence receipts.
//
// Separates untrusted implementation claims (EngineeringClaim) from
// verifier-generated evidence (VerificationReceipt, QualificationDecision).
//
// Reuses Research Plane contracts (VerificationPolicy, VerifierIdentity,
// VerificationReceipt) where possible; adds Lattice-specific fields for
// engineering evidence binding.
//
// All modules pure: no I/O, no network. Deterministic.

import { canonicalizeJson, sha256Json } from '@/lib/research/contracts';
import { z } from 'zod';

// ── Structured execution outcomes ──────────────────────────────────────────

export const ExecutionOutcomeSchema = z.enum([
  'PASSED',
  'FAILED',
  'SKIPPED',
  'CANCELLED',
  'ERROR',
  'TIMEOUT',
  'NOT_EXECUTED',
]);
export type ExecutionOutcome = z.infer<typeof ExecutionOutcomeSchema>;

// ── Verification policy (frozen acceptance requirements) ───────────────────

export const VerificationPolicySchema = z.object({
  policyId: z.string().min(1),
  policyVersion: z.string().min(1),
  requiredChecks: z.array(z.string()).min(1), // check names that must pass
  requiredCommands: z.array(z.string()).min(1), // verification commands that must run
  requiredTests: z.array(z.string()).min(1), // test identities that must pass
  requiredArtifacts: z.array(z.object({
    name: z.string().min(1),
    expectedDigest: z.string().min(1),
  })).default([]), // artifacts with expected SHA-256 digests
  requiredEnvironments: z.array(z.string()).min(1), // accepted runtime environments
  allowedFeatureFlags: z.array(z.string()).default([]), // features that may be enabled
  timeoutMs: z.number().int().positive(),
});
export type VerificationPolicy = z.infer<typeof VerificationPolicySchema>;

// ── Verification run (independently executed verification) ─────────────────

export const VerificationRunSchema = z.object({
  runId: z.string().uuid(),
  repository: z.string().min(1),
  candidateCommitSha: z.string().min(1).max(64), // full SHA, not abbreviated
  policyDigest: z.string().min(1), // sha256 of canonical VerificationPolicy
  verifierIdentity: z.object({
    name: z.string().min(1),
    version: z.string().min(1),
    type: z.enum(['lean', 'build', 'test', 'security', 'custom']),
    authenticatedBy: z.string().min(1), // trusted auth source, not self-asserted
  }),
  workflowIdentity: z
    .object({
      provider: z.string().min(1), // e.g. 'GitHub Actions'
      workflowName: z.string().min(1),
      workflowRunId: z.string().min(1),
      jobId: z.string().min(1),
      jobName: z.string().min(1),
    })
    .optional(), // set when verification runs through CI
  testIdentity: z.string().min(1), // test(s) executed
  command: z.string().min(1), // command actually executed
  exitStatus: z.number().int(), // process exit code
  executionEnvironment: z.string().min(1), // actual environment where it ran
  enabledFeatures: z.array(z.string()).default([]), // feature flags that were on
  structuredOutcome: ExecutionOutcomeSchema, // structured, not arbitrary string
  artifactDigest: z.string().min(1), // sha256 of produced artifacts
  coverageLimitations: z.array(z.string()).default([]),
  startedAt: z.string().datetime(),
  completedAt: z.string().datetime(),
});
export type VerificationRun = z.infer<typeof VerificationRunSchema>;

// ── Verification receipt (authenticated result + artifact identity) ────────

export const VerificationReceiptSchema = z.object({
  receiptId: z.string().uuid(),
  runId: z.string().uuid(), // binds to VerificationRun
  repository: z.string().min(1),
  candidateCommitSha: z.string().min(1).max(64),
  policyDigest: z.string().min(1),
  toolchainIdentity: z.object({
    name: z.string().min(1),
    version: z.string().min(1),
    type: z.enum(['lean', 'build', 'test', 'security', 'custom']),
    authenticatedBy: z.string().min(1),
  }),
  policy: VerificationPolicySchema,
  outcome: ExecutionOutcomeSchema,
  checkResults: z.record(
    z.string(),
    z.object({ passed: z.boolean(), reason: z.string().optional() }),
  ),
  command: z.string().min(1),
  exitStatus: z.number().int(),
  executionEnvironment: z.string().min(1),
  enabledFeatures: z.array(z.string()).default([]),
  artifactDigest: z.string().min(1), // sha256 of artifacts produced
  coverageLimitations: z.array(z.string()).default([]),
  executedAt: z.string().datetime(),
  executedBy: z.string().min(1), // verifier identity, not agent
  sealed: z.boolean().default(true), // immutable once sealed
  receiptDigest: z.string().min(1), // sha256 of canonical receipt
});
export type VerificationReceipt = z.infer<typeof VerificationReceiptSchema>;

// ── Qualification decision (authorized acceptance outcome) ─────────────────

export const QualificationDecisionSchema = z.object({
  decisionId: z.string().uuid(),
  claimId: z.string().uuid(), // binds to EngineeringClaim
  receiptId: z.string().uuid(), // binds to VerificationReceipt
  repository: z.string().min(1),
  candidateCommitSha: z.string().min(1).max(64),
  previousStatus: z.string().min(1), // AcceptanceStatus before transition
  newStatus: z.string().min(1), // AcceptanceStatus after transition
  authorizedBy: z.string().min(1), // verifier who authorized (not implementer)
  authorizationTimestamp: z.string().datetime(),
  decisionReason: z.string().min(1),
  contradictionRecords: z.array(z.string()).default([]), // protected, immutable
  decisionDigest: z.string().min(1), // sha256 of canonical decision
});
export type QualificationDecision = z.infer<typeof QualificationDecisionSchema>;

// ── Digest computation ─────────────────────────────────────────────────────

export function policyDigest(policy: VerificationPolicy): string {
  return sha256Json(policy);
}

export function runDigest(run: VerificationRun): string {
  const { ...rest } = run;
  return sha256Json(rest);
}

export function receiptDigest(receipt: VerificationReceipt): string {
  const { receiptDigest: _, ...rest } = receipt;
  return sha256Json(rest);
}

export function decisionDigest(decision: QualificationDecision): string {
  const { decisionDigest: _, ...rest } = decision;
  return sha256Json(rest);
}

// ── Seal helpers ───────────────────────────────────────────────────────────

export function sealRun(run: VerificationRun): VerificationRun {
  return { ...run }; // runs are sealed by construction; digest computed externally
}

export function sealReceipt(receipt: VerificationReceipt): VerificationReceipt {
  return { ...receipt, receiptDigest: receiptDigest(receipt) };
}

export function sealDecision(decision: QualificationDecision): QualificationDecision {
  return { ...decision, decisionDigest: decisionDigest(decision) };
}

// ── Verification ───────────────────────────────────────────────────────────

export function verifyReceiptDigest(receipt: VerificationReceipt): {
  readonly valid: boolean;
  readonly reason?: string;
} {
  const expected = receiptDigest(receipt);
  if (receipt.receiptDigest !== expected) {
    return { valid: false, reason: `receipt digest mismatch: expected ${expected}, got ${receipt.receiptDigest}` };
  }
  return { valid: true };
}

export function verifyDecisionDigest(decision: QualificationDecision): {
  readonly valid: boolean;
  readonly reason?: string;
} {
  const expected = decisionDigest(decision);
  if (decision.decisionDigest !== expected) {
    return { valid: false, reason: `decision digest mismatch: expected ${expected}, got ${decision.decisionDigest}` };
  }
  return { valid: true };
}

// ── Canonical serialization ────────────────────────────────────────────────

export function serializePolicy(policy: VerificationPolicy): string {
  return canonicalizeJson(policy);
}
export function serializeRun(run: VerificationRun): string {
  return canonicalizeJson(run);
}
export function serializeReceipt(receipt: VerificationReceipt): string {
  return canonicalizeJson(receipt);
}
export function serializeDecision(decision: QualificationDecision): string {
  return canonicalizeJson(decision);
}
