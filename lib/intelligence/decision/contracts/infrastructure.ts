import { createHash } from 'crypto';
import { z } from 'zod';

const Id = z.string().min(1).max(128).refine(value => value.trim().length > 0, 'Identifier must not be blank');
const Digest = z.string().regex(/^[a-f0-9]{64}$/);
const Timestamp = z.string().datetime();

export const InfrastructureRequestSchema = z.object({
  schemaVersion: z.literal(1),
  requestId: Id,
  provider: z.enum(['oci', 'gcp', 'digitalocean']),
  environment: z.enum(['sandbox', 'staging', 'production']),
  backendWorkspace: Id,
  requestedBy: Id,
  objective: z.string().min(1).max(2000),
}).strict();

export const InfrastructurePlanSchema = z.object({
  schemaVersion: z.literal(1),
  planId: Id,
  requestId: Id,
  planDigest: Digest,
  planReference: Id,
  backendWorkspace: Id,
  stateSerial: z.number().int().nonnegative(),
  expiresAt: Timestamp,
  actions: z.array(z.object({
    address: Id,
    action: z.enum(['read', 'create', 'update', 'replace', 'delete', 'import']),
    resourceType: Id,
    ownerService: Id,
  }).strict()).max(100),
}).strict();

export const InfrastructureApprovalSchema = z.object({
  schemaVersion: z.literal(1),
  approvalId: Id,
  planId: Id,
  planDigest: Digest,
  decision: z.enum(['APPROVE', 'DENY']),
  approvedBy: Id,
  approvedAt: Timestamp,
  expiresAt: Timestamp,
}).strict();

export const InfrastructureExecutionSchema = z.object({
  schemaVersion: z.literal(1),
  executionId: Id,
  requestId: Id,
  planId: Id,
  planDigest: Digest,
  approvalId: Id,
  backendWorkspace: Id,
  stateSerial: z.number().int().nonnegative(),
  executedBy: Id,
  startedAt: Timestamp,
}).strict();

export const InfrastructureVerificationSchema = z.object({
  schemaVersion: z.literal(1),
  verificationId: Id,
  executionId: Id,
  planDigest: Digest,
  verifiedBy: Id,
  verifiedAt: Timestamp,
  outcome: z.enum(['MATCH', 'DRIFT', 'UNKNOWN']),
  evidenceReferences: z.array(Id).min(1).max(100),
}).strict();

export const InfrastructureReceiptSchema = z.object({
  schemaVersion: z.literal(1),
  receiptId: Id,
  executionId: Id,
  verificationId: Id,
  planDigest: Digest,
  outcome: z.enum(['MATCH', 'DRIFT', 'UNKNOWN']),
  resources: z.array(z.object({
    address: Id,
    providerResourceId: Id.optional(),
    ownerService: Id,
    ownership: z.enum(['ADOPTED', 'CANDIDATE', 'EXTERNAL', 'UNKNOWN']),
  }).strict()).max(100),
}).strict();

export class InfrastructureContractError extends Error {
  constructor(readonly code: string) {
    super(code);
    this.name = 'InfrastructureContractError';
  }
}

export function digestInfrastructurePlan(planBytes: string | Buffer): string {
  return createHash('sha256').update(planBytes).digest('hex');
}

function requireCondition(condition: unknown, code: string): asserts condition {
  if (!condition) throw new InfrastructureContractError(code);
}

export function authorizeInfrastructureExecution(input: {
  request: z.input<typeof InfrastructureRequestSchema>;
  plan: z.input<typeof InfrastructurePlanSchema>;
  approval: z.input<typeof InfrastructureApprovalSchema>;
  execution: z.input<typeof InfrastructureExecutionSchema>;
  now?: Date;
}) {
  const request = InfrastructureRequestSchema.parse(input.request);
  const plan = InfrastructurePlanSchema.parse(input.plan);
  const approval = InfrastructureApprovalSchema.parse(input.approval);
  const execution = InfrastructureExecutionSchema.parse(input.execution);
  const now = input.now ?? new Date();

  requireCondition(plan.requestId === request.requestId, 'PLAN_REQUEST_MISMATCH');
  requireCondition(plan.backendWorkspace === request.backendWorkspace, 'PLAN_BACKEND_MISMATCH');
  requireCondition(approval.planId === plan.planId, 'APPROVAL_PLAN_MISMATCH');
  requireCondition(approval.planDigest === plan.planDigest, 'APPROVAL_DIGEST_MISMATCH');
  requireCondition(approval.decision === 'APPROVE', 'APPROVAL_DENIED');
  requireCondition(approval.approvedBy !== request.requestedBy, 'SELF_APPROVAL_DENIED');
  requireCondition(execution.executedBy !== approval.approvedBy, 'APPROVER_EXECUTION_DENIED');
  requireCondition(execution.requestId === request.requestId, 'EXECUTION_REQUEST_MISMATCH');
  requireCondition(execution.planId === plan.planId, 'EXECUTION_PLAN_MISMATCH');
  requireCondition(execution.planDigest === plan.planDigest, 'EXECUTION_DIGEST_MISMATCH');
  requireCondition(execution.approvalId === approval.approvalId, 'EXECUTION_APPROVAL_MISMATCH');
  requireCondition(execution.backendWorkspace === plan.backendWorkspace, 'EXECUTION_BACKEND_MISMATCH');
  requireCondition(execution.stateSerial === plan.stateSerial, 'STALE_STATE_SERIAL');
  requireCondition(plan.actions.every(action => !['delete', 'replace', 'import'].includes(action.action)), 'DESTRUCTIVE_ACTION_DENIED');
  requireCondition(Date.parse(plan.expiresAt) > now.getTime(), 'PLAN_EXPIRED');
  requireCondition(Date.parse(approval.expiresAt) > now.getTime(), 'APPROVAL_EXPIRED');
  requireCondition(Date.parse(approval.approvedAt) <= now.getTime(), 'APPROVAL_NOT_YET_VALID');
  requireCondition(Date.parse(execution.startedAt) >= Date.parse(approval.approvedAt), 'EXECUTION_BEFORE_APPROVAL');
  requireCondition(Date.parse(execution.startedAt) <= now.getTime(), 'EXECUTION_NOT_YET_STARTED');
  return execution;
}

export function verifyInfrastructureReceipt(input: {
  plan: z.input<typeof InfrastructurePlanSchema>;
  execution: z.input<typeof InfrastructureExecutionSchema>;
  verification: z.input<typeof InfrastructureVerificationSchema>;
  receipt: z.input<typeof InfrastructureReceiptSchema>;
  now?: Date;
}) {
  const plan = InfrastructurePlanSchema.parse(input.plan);
  const execution = InfrastructureExecutionSchema.parse(input.execution);
  const verification = InfrastructureVerificationSchema.parse(input.verification);
  const receipt = InfrastructureReceiptSchema.parse(input.receipt);
  const now = input.now ?? new Date();
  requireCondition(execution.planId === plan.planId, 'EXECUTION_PLAN_MISMATCH');
  requireCondition(execution.planDigest === plan.planDigest, 'EXECUTION_DIGEST_MISMATCH');
  requireCondition(execution.backendWorkspace === plan.backendWorkspace, 'EXECUTION_BACKEND_MISMATCH');
  requireCondition(execution.stateSerial === plan.stateSerial, 'STALE_STATE_SERIAL');
  requireCondition(verification.executionId === execution.executionId, 'VERIFICATION_EXECUTION_MISMATCH');
  requireCondition(verification.planDigest === execution.planDigest, 'VERIFICATION_DIGEST_MISMATCH');
  requireCondition(verification.verifiedBy !== execution.executedBy, 'SELF_VERIFICATION_DENIED');
  requireCondition(Date.parse(verification.verifiedAt) >= Date.parse(execution.startedAt), 'VERIFICATION_BEFORE_EXECUTION');
  requireCondition(Date.parse(verification.verifiedAt) <= now.getTime(), 'VERIFICATION_IN_FUTURE');
  requireCondition(verification.outcome === 'MATCH', 'VERIFICATION_NOT_MATCHED');
  requireCondition(receipt.executionId === execution.executionId, 'RECEIPT_EXECUTION_MISMATCH');
  requireCondition(receipt.verificationId === verification.verificationId, 'RECEIPT_VERIFICATION_MISMATCH');
  requireCondition(receipt.planDigest === execution.planDigest, 'RECEIPT_DIGEST_MISMATCH');
  requireCondition(receipt.outcome === 'MATCH', 'RECEIPT_NOT_MATCHED');
  const mutations = plan.actions.filter(action => action.action !== 'read');
  const expectedAddresses = mutations.map(action => action.address).sort();
  const actualAddresses = receipt.resources.map(resource => resource.address).sort();
  requireCondition(JSON.stringify(actualAddresses) === JSON.stringify(expectedAddresses), 'RECEIPT_RESOURCES_MISMATCH');
  requireCondition(new Set(actualAddresses).size === actualAddresses.length, 'RECEIPT_DUPLICATE_RESOURCE');
  for (const resource of receipt.resources) {
    const action = mutations.find(candidate => candidate.address === resource.address);
    requireCondition(action?.ownerService === resource.ownerService, 'RECEIPT_OWNER_MISMATCH');
    requireCondition(resource.ownership === 'ADOPTED', 'RECEIPT_OWNERSHIP_UNVERIFIED');
    requireCondition(Boolean(resource.providerResourceId), 'RECEIPT_PROVIDER_ID_MISSING');
  }
  return receipt;
}
