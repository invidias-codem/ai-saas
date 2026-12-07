import {
  authorizeInfrastructureExecution,
  digestInfrastructurePlan,
  InfrastructureContractError,
  verifyInfrastructureReceipt,
} from '@/lib/intelligence/decision/contracts/infrastructure';

const planBytes = '{"format_version":"1.2","resource_changes":[]}' as const;
const digest = digestInfrastructurePlan(planBytes);
const base = {
  request: {
    schemaVersion: 1 as const,
    requestId: 'request-1',
    provider: 'oci' as const,
    environment: 'sandbox' as const,
    backendWorkspace: 'lattice-qualification',
    requestedBy: 'requester',
    objective: 'Create one approved sandbox resource',
  },
  plan: {
    schemaVersion: 1 as const,
    planId: 'plan-1',
    requestId: 'request-1',
    planDigest: digest,
    planReference: 'restricted-plan-ref',
    backendWorkspace: 'lattice-qualification',
    stateSerial: 4,
    expiresAt: '2026-12-01T00:00:00.000Z',
    actions: [{ address: 'oci_objectstorage_bucket.example', action: 'create' as const, resourceType: 'oci_objectstorage_bucket', ownerService: 'terraform' }],
  },
  approval: {
    schemaVersion: 1 as const,
    approvalId: 'approval-1',
    planId: 'plan-1',
    planDigest: digest,
    decision: 'APPROVE' as const,
    approvedBy: 'approver',
    approvedAt: '2026-11-29T00:00:00.000Z',
    expiresAt: '2026-12-01T00:00:00.000Z',
  },
  execution: {
    schemaVersion: 1 as const,
    executionId: 'execution-1',
    requestId: 'request-1',
    planId: 'plan-1',
    planDigest: digest,
    approvalId: 'approval-1',
    backendWorkspace: 'lattice-qualification',
    stateSerial: 4,
    executedBy: 'executor',
    startedAt: '2026-11-29T01:00:00.000Z',
  },
};
const now = new Date('2026-11-29T02:00:00.000Z');

function patch(path: 'request' | 'plan' | 'approval' | 'execution', values: Record<string, unknown>) {
  return { ...base, [path]: { ...base[path], ...values } };
}

describe('infrastructure Decision Plane contracts', () => {
  it('binds authorization to exact saved-plan bytes', () => {
    expect(digestInfrastructurePlan(planBytes)).toMatch(/^[a-f0-9]{64}$/);
    expect(digestInfrastructurePlan(planBytes)).toBe(digest);
    expect(digestInfrastructurePlan(`${planBytes}\n`)).not.toBe(digest);
    expect(authorizeInfrastructureExecution({ ...base, now })).toEqual(base.execution);
  });

  it.each([
    ['self-approval', patch('approval', { approvedBy: 'requester' }), 'SELF_APPROVAL_DENIED'],
    ['approver executing', patch('execution', { executedBy: 'approver' }), 'APPROVER_EXECUTION_DENIED'],
    ['digest substitution', patch('execution', { planDigest: '0'.repeat(64) }), 'EXECUTION_DIGEST_MISMATCH'],
    ['stale state', patch('execution', { stateSerial: 3 }), 'STALE_STATE_SERIAL'],
    ['expired approval', patch('approval', { expiresAt: '2026-11-28T00:00:00.000Z' }), 'APPROVAL_EXPIRED'],
    ['execution before approval', patch('execution', { startedAt: '2026-11-28T23:00:00.000Z' }), 'EXECUTION_BEFORE_APPROVAL'],
    ['destructive action', patch('plan', { actions: [{ address: 'x', action: 'delete', resourceType: 'x', ownerService: 'terraform' }] }), 'DESTRUCTIVE_ACTION_DENIED'],
  ])('fails closed: %s', (_name, input, code) => {
    expect(() => authorizeInfrastructureExecution({ ...input, now })).toThrow(new InfrastructureContractError(code));
  });

  it('rejects unknown contract fields instead of silently accepting them', () => {
    const input = patch('plan', { rawPlan: 'sensitive and unexpected' });
    expect(() => authorizeInfrastructureExecution({ ...input, now })).toThrow();
  });

  it('requires independent verification and matching evidence', () => {
    const verification = {
      schemaVersion: 1 as const,
      verificationId: 'verification-1',
      executionId: 'execution-1',
      planDigest: digest,
      verifiedBy: 'verifier',
      verifiedAt: '2026-11-29T01:30:00.000Z',
      outcome: 'MATCH' as const,
      evidenceReferences: ['provider-read-1'],
    };
    const receipt = {
      schemaVersion: 1 as const,
      receiptId: 'receipt-1',
      executionId: 'execution-1',
      verificationId: 'verification-1',
      planDigest: digest,
      outcome: 'MATCH' as const,
      resources: [{ address: 'oci_objectstorage_bucket.example', providerResourceId: 'bucket-1', ownerService: 'terraform', ownership: 'ADOPTED' as const }],
    };
    expect(verifyInfrastructureReceipt({ plan: base.plan, now, execution: base.execution, verification, receipt })).toEqual(receipt);
    expect(() => verifyInfrastructureReceipt({
      plan: base.plan, now, execution: base.execution,
      verification: { ...verification, verifiedBy: 'executor' },
      receipt,
    })).toThrow('SELF_VERIFICATION_DENIED');
    expect(() => verifyInfrastructureReceipt({
      plan: base.plan, now, execution: base.execution,
      verification: { ...verification, outcome: 'UNKNOWN' },
      receipt: { ...receipt, outcome: 'UNKNOWN' },
    })).toThrow('VERIFICATION_NOT_MATCHED');
    expect(() => verifyInfrastructureReceipt({
      plan: base.plan, now, execution: base.execution,
      verification: { ...verification, evidenceReferences: [] },
      receipt,
    })).toThrow();
    expect(() => verifyInfrastructureReceipt({
      plan: base.plan, now, execution: base.execution,
      verification: { ...verification, evidenceReferences: ['   '] },
      receipt,
    })).toThrow();
    expect(() => verifyInfrastructureReceipt({
      plan: base.plan, now, execution: base.execution,
      verification: { ...verification, verifiedAt: '2026-11-29T00:30:00.000Z' },
      receipt,
    })).toThrow('VERIFICATION_BEFORE_EXECUTION');
    expect(() => verifyInfrastructureReceipt({
      plan: base.plan, now, execution: base.execution,
      verification: { ...verification, verifiedAt: '2026-11-29T03:00:00.000Z' },
      receipt,
    })).toThrow('VERIFICATION_IN_FUTURE');
    expect(() => verifyInfrastructureReceipt({
      plan: base.plan, now, execution: base.execution, verification,
      receipt: { ...receipt, resources: [] },
    })).toThrow('RECEIPT_RESOURCES_MISMATCH');
    expect(() => verifyInfrastructureReceipt({
      plan: base.plan, now, execution: base.execution, verification,
      receipt: { ...receipt, resources: [{ ...receipt.resources[0], address: 'unrelated.resource' }] },
    })).toThrow('RECEIPT_RESOURCES_MISMATCH');
    expect(() => verifyInfrastructureReceipt({
      plan: base.plan, now, execution: base.execution, verification,
      receipt: { ...receipt, resources: [{ ...receipt.resources[0], ownership: 'UNKNOWN' }] },
    })).toThrow('RECEIPT_OWNERSHIP_UNVERIFIED');
    expect(() => verifyInfrastructureReceipt({
      plan: base.plan, now, execution: base.execution, verification,
      receipt: { ...receipt, resources: [{ ...receipt.resources[0], providerResourceId: undefined }] },
    })).toThrow('RECEIPT_PROVIDER_ID_MISSING');
    expect(() => verifyInfrastructureReceipt({
      plan: base.plan, now, execution: base.execution, verification,
      receipt: { ...receipt, resources: [{ ...receipt.resources[0], providerResourceId: '   ' }] },
    })).toThrow();
  });
});
