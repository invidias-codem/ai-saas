/**
 * Weaver Execution Kernel, Phase A — pure dispatch and attempt ownership policy.
 * Reuses the C0 conversation cursor. No scheduling, database I/O, inference,
 * authorization or settlement occurs here. A future store MUST apply each
 * proposal with an atomic revision CAS (and append the cursor event if changed).
 */
import { transitionRun, type RunCursor, type RunTransition } from './contracts';

export interface ExecutionIdentity {
  runId: string;
  userId: string;
  workspaceId: string;
  conversationId: string;
  requestKey: string;
  /** Server-computed digest over the immutable admitted intent. */
  intentDigest: string;
}

type DispatchState =
  | { status: 'ready' | 'uncertain'; executionId: null }
  | { status: 'acknowledged'; executionId: string };

interface WorkerLease {
  attemptId: string;
  issuedAtMs: number;
  expiresAtMs: number;
}

export interface KernelRun {
  identity: ExecutionIdentity;
  cursor: RunCursor;
  revision: number;
  dispatch: DispatchState;
  /** Independent from the C0 approval/control generation. */
  attemptFence: number;
  lease: WorkerLease | null;
}

export interface DispatchReceipt {
  runId: string;
  operationKey: string;
  executionId: string;
}

export interface WorkerClaim {
  runId: string;
  executionId: string;
  /** A fresh ID for every actual worker attempt, not the queue run ID. */
  attemptId: string;
  expectedRevision: number;
  nowMs: number;
  leaseMs: number;
  /** Reference to already verified checkpoint/effect reconciliation. */
  recoveryRef?: string;
}

export interface WorkerProof {
  runId: string;
  executionId: string;
  attemptId: string;
  fence: number;
  generation: number;
  expectedRevision: number;
  nowMs: number;
}

/** Bounded renewable attempt lease; production cadence must be qualified. */
const maxLeaseMs = 60_000;
const boundedId = (value: unknown): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= 256 &&
  value.trim() === value && Array.from(value).every((char) => {
    const code = char.charCodeAt(0);
    return code >= 32 && code !== 127;
  });
const counter = (value: number) => Number.isSafeInteger(value) && value >= 0;
const nextCounter = (value: number) => {
  if (!counter(value) || !counter(value + 1)) throw new Error('counter_exhausted');
  return value + 1;
};
const checkRevision = (run: KernelRun, expected: number) => {
  if (!counter(expected) || expected !== run.revision) throw new Error('stale_revision');
};
const nextRevision = (run: KernelRun) => nextCounter(run.revision);
/** Stable across dispatcher crashes, queue acknowledgments and worker retries. */
export const dispatchOperationKey = (run: KernelRun): string =>
  'conversation-turn:' + run.identity.runId;

/** Compare only after an owner-scoped lookup by the existing request key. */
export function assertAdmissionReplay(run: KernelRun, identity: ExecutionIdentity): void {
  const admitted = run.identity;
  if (identity.runId !== admitted.runId || identity.userId !== admitted.userId ||
      identity.workspaceId !== admitted.workspaceId || identity.conversationId !== admitted.conversationId ||
      identity.requestKey !== admitted.requestKey || identity.intentDigest !== admitted.intentDigest) {
    throw new Error('admission_conflict');
  }
}

/** Input is a trusted, already admitted row; this is not an admission API. */
export function createKernelRun(identity: ExecutionIdentity, cursor: RunCursor): KernelRun {
  const { runId, userId, workspaceId, conversationId, requestKey, intentDigest } = identity;
  if (![runId, userId, workspaceId, conversationId, requestKey].every(boundedId) ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(runId) ||
      typeof intentDigest !== 'string' || !/^[0-9a-f]{64}$/.test(intentDigest)) {
    throw new Error('invalid_identity');
  }
  if (cursor.runId !== runId || cursor.status !== 'queued' || cursor.resultRef !== null ||
      !counter(cursor.generation) || !counter(cursor.sequence) ||
      !boundedId(cursor.phase) || cursor.phase.length > 80) throw new Error('invalid_admission');
  return {
    identity: { runId, userId, workspaceId, conversationId, requestKey, intentDigest },
    cursor: { ...cursor }, revision: 0, dispatch: { status: 'ready', executionId: null },
    attemptFence: 0, lease: null,
  };
}

/** An ambiguous send never grants a second execution path. */
export function dispatchAction(run: KernelRun): 'send' | 'reconcile' | 'none' {
  if (run.cursor.status !== 'queued') return 'none';
  if (run.dispatch.status === 'ready') return 'send';
  if (run.dispatch.status === 'uncertain') return 'reconcile';
  return 'none';
}

/** Commit this proposal BEFORE making the queue request with operationKey. */
export function beginDispatch(run: KernelRun, expectedRevision: number): KernelRun {
  checkRevision(run, expectedRevision);
  if (dispatchAction(run) !== 'send') throw new Error('dispatch_not_ready');
  return { ...run, revision: nextRevision(run), dispatch: { status: 'uncertain', executionId: null } };
}

/**
 * Receipt must be verified by the queue adapter or authenticated worker
 * context, never accepted from a client or an untrusted task payload.
 * This supports worker-before-API-ack ordering and exact receipt replay.
 */
export function acknowledgeDispatch(run: KernelRun, receipt: DispatchReceipt, expectedRevision: number): KernelRun {
  checkRevision(run, expectedRevision);
  if (receipt.runId !== run.identity.runId || receipt.operationKey !== dispatchOperationKey(run) ||
      !boundedId(receipt.executionId)) throw new Error('invalid_receipt');
  if (run.dispatch.status === 'acknowledged') {
    if (run.dispatch.executionId !== receipt.executionId) throw new Error('receipt_conflict');
    return run;
  }
  if (run.dispatch.status !== 'uncertain' || run.cursor.status !== 'queued') throw new Error('dispatch_not_started');
  return {
    ...run, revision: nextRevision(run),
    dispatch: { status: 'acknowledged', executionId: receipt.executionId },
  };
}

function expiry(nowMs: number, leaseMs: number): number {
  if (!counter(nowMs) || !Number.isSafeInteger(leaseMs) || leaseMs <= 0 ||
      leaseMs > maxLeaseMs || !counter(nowMs + leaseMs)) throw new Error('invalid_lease');
  return nowMs + leaseMs;
}

/** The store must use its trusted clock; claims are serialized by revision CAS. */
export function claimWorker(run: KernelRun, claim: WorkerClaim): KernelRun {
  checkRevision(run, claim.expectedRevision);
  if (run.cursor.status !== 'queued' && run.cursor.status !== 'running') throw new Error('run_not_claimable');
  if (run.dispatch.status !== 'acknowledged') throw new Error('dispatch_not_acknowledged');
  if (claim.runId !== run.identity.runId || claim.executionId !== run.dispatch.executionId ||
      !boundedId(claim.attemptId)) throw new Error('worker_scope_mismatch');
  const expiresAtMs = expiry(claim.nowMs, claim.leaseMs);
  if (run.lease && claim.nowMs < run.lease.expiresAtMs) throw new Error('lease_active');
  const recovering = run.cursor.status === 'running';
  if (recovering && (!run.lease || !boundedId(claim.recoveryRef))) throw new Error('recovery_required');
  if (run.lease?.attemptId === claim.attemptId) throw new Error('attempt_reused');
  const cursor = transitionRun(run.cursor, {
    expectedGeneration: run.cursor.generation, nextSequence: nextCounter(run.cursor.sequence),
    status: 'running', phase: recovering ? 'recovering' : 'processing',
  });
  return {
    ...run, cursor, revision: nextRevision(run), attemptFence: nextCounter(run.attemptFence),
    lease: { attemptId: claim.attemptId, issuedAtMs: claim.nowMs, expiresAtMs },
  };
}

function requireWorker(run: KernelRun, proof: WorkerProof): WorkerLease {
  checkRevision(run, proof.expectedRevision);
  const lease = run.lease;
  if (run.cursor.status !== 'running' || !lease ||
      run.dispatch.status !== 'acknowledged' || proof.runId !== run.identity.runId ||
      proof.executionId !== run.dispatch.executionId || proof.attemptId !== lease.attemptId ||
      proof.fence !== run.attemptFence || proof.generation !== run.cursor.generation) {
    throw new Error('worker_fenced');
  }
  if (!counter(proof.nowMs) || proof.nowMs < lease.issuedAtMs ||
      proof.nowMs >= lease.expiresAtMs) throw new Error('lease_expired');
  return lease;
}

export function renewWorkerLease(run: KernelRun, proof: WorkerProof, leaseMs: number): KernelRun {
  const lease = requireWorker(run, proof);
  const expiresAtMs = expiry(proof.nowMs, leaseMs);
  if (expiresAtMs <= lease.expiresAtMs) throw new Error('invalid_lease_renewal');
  return { ...run, revision: nextRevision(run), lease: { ...lease, expiresAtMs } };
}

/**
 * The adapter must have persisted/verified the result artifact before proposing
 * completion. Reference presence here is necessary, not proof of persistence.
 */
export function applyWorkerTransition(run: KernelRun, proof: WorkerProof, update: RunTransition): KernelRun {
  requireWorker(run, proof);
  if (update.status === 'completed' && !boundedId(update.resultRef)) throw new Error('missing_durable_result');
  if (!boundedId(update.phase) || update.phase.length > 80) throw new Error('invalid_phase');
  if (update.resultRef != null && !boundedId(update.resultRef)) throw new Error('invalid_result_ref');
  const cursor = transitionRun(run.cursor, update);
  if (!counter(cursor.generation)) throw new Error('counter_exhausted');
  return {
    ...run, cursor, revision: nextRevision(run),
    lease: cursor.status === 'running' ? run.lease : null,
  };
}
