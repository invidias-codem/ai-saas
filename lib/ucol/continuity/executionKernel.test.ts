import assert from 'node:assert/strict';
import {
  createKernelRun, dispatchAction, beginDispatch, acknowledgeDispatch,
  dispatchOperationKey, assertAdmissionReplay,
  claimWorker, applyWorkerTransition, renewWorkerLease,
  type KernelRun, type WorkerClaim,
} from './executionKernel';

const runId = '10000000-0000-4000-8000-000000000001';
const identity = () => ({
  runId, userId: 'owner-a', conversationId: 'conversation-a', workspaceId: 'workspace-a',
  requestKey: 'request-a', intentDigest: 'a'.repeat(64),
});
const initial = () => createKernelRun(identity(), {
  runId, status: 'queued', phase: 'queued', generation: 0, sequence: 1, resultRef: null,
});
const receipt = () => ({ runId, operationKey: 'conversation-turn:' + runId, executionId: 'trigger-run-a' });
const begun = () => beginDispatch(initial(), 0);
const accepted = () => acknowledgeDispatch(begun(), receipt(), 1);
const claim = (state: KernelRun, overrides: Partial<WorkerClaim> = {}): WorkerClaim => ({
  runId, executionId: 'trigger-run-a', attemptId: 'attempt-a', expectedRevision: state.revision,
  nowMs: 1000, leaseMs: 10_000, ...overrides,
});
const running = () => { const state = accepted(); return claimWorker(state, claim(state)); };
const proof = (state: KernelRun, nowMs = 2000) => ({
  runId, executionId: 'trigger-run-a', attemptId: 'attempt-a', fence: state.attemptFence,
  generation: state.cursor.generation, expectedRevision: state.revision, nowMs,
});
const finish = (state: KernelRun) => ({
  expectedGeneration: state.cursor.generation, nextSequence: state.cursor.sequence + 1,
  status: 'completed' as const, phase: 'complete', resultRef: 'artifact:final',
});

describe('Weaver execution kernel — dispatch ownership', () => {
  test('requires a scoped, queued admission with a canonical digest', () => {
    const cursor = initial().cursor;
    assert.throws(() => createKernelRun({ ...identity(), workspaceId: '' }, cursor), /invalid_identity/);
    assert.throws(() => createKernelRun({ ...identity(), intentDigest: 'not-a-digest' }, cursor), /invalid_identity/);
    assert.throws(() => createKernelRun(identity(), { ...cursor, runId: 'other' }), /invalid_admission/);
    assert.throws(() => createKernelRun(identity(), { ...cursor, status: 'running' }), /invalid_admission/);
  });
  test('matches only the same admitted intent and preserves a stable dispatch operation key', () => {
    const state = initial();
    assert.doesNotThrow(() => assertAdmissionReplay(state, identity()));
    for (const changed of [
      { runId: 'other' }, { userId: 'other' }, { workspaceId: 'other' },
      { conversationId: 'other' }, { requestKey: 'other' }, { intentDigest: 'b'.repeat(64) },
    ]) {
      assert.throws(() => assertAdmissionReplay(state, { ...identity(), ...changed }), /admission_conflict/);
    }
    assert.equal(dispatchOperationKey(state), receipt().operationKey);
    assert.equal(dispatchOperationKey(beginDispatch(state, state.revision)), receipt().operationKey);
  });
  test('persists the uncertain dispatch decision before any network send', () => {
    const state = initial();
    assert.equal(dispatchAction(state), 'send');
    assert.equal(dispatchAction(beginDispatch(state, state.revision)), 'reconcile');
    assert.equal(state.dispatch.status, 'ready'); // no mutation
  });
  test('does not resend or fall back inline when an acknowledgment is lost', () => {
    const state = begun();
    assert.equal(dispatchAction(state), 'reconcile');
    assert.throws(() => beginDispatch(state, state.revision), /dispatch_not_ready/);
    assert.throws(() => claimWorker(state, claim(state)), /dispatch_not_acknowledged/);
  });
  test('rejects stale revision on competing dispatchers', () => {
    const state = begun();
    assert.throws(() => beginDispatch(state, 0), /stale_revision/);
  });
  test('worker receipt reconciles an accepted request even before HTTP acknowledgment', () => {
    const state = accepted();
    assert.equal(dispatchAction(state), 'none');
    assert.equal(state.dispatch.status, 'acknowledged');
    assert.equal(acknowledgeDispatch(state, receipt(), state.revision), state);
  });
  test('rejects mismatched run, operation key and competing execution receipt', () => {
    const state = begun();
    for (const bad of [{ runId: 'other' }, { operationKey: 'other' }, { executionId: '' }]) {
      assert.throws(() => acknowledgeDispatch(state, { ...receipt(), ...bad }, state.revision), /invalid_receipt/);
    }
    const known = accepted();
    assert.throws(() => acknowledgeDispatch(known, { ...receipt(), executionId: 'other-run' }, known.revision), /receipt_conflict/);
    assert.throws(() => acknowledgeDispatch(initial(), receipt(), 0), /dispatch_not_started/);
  });
});

describe('Weaver execution kernel — fenced worker authority', () => {
  test('starts the existing run cursor and binds a single worker attempt', () => {
    const state = running();
    assert.equal(state.cursor.status, 'running');
    assert.equal(state.cursor.sequence, 2);
    assert.equal(state.attemptFence, 1);
    assert.equal(state.lease?.attemptId, 'attempt-a');
  });
  test('rejects cross-run and noncanonical worker claims', () => {
    const state = accepted();
    for (const bad of [{ runId: 'other' }, { executionId: 'other' }]) {
      assert.throws(() => claimWorker(state, claim(state, bad)), /worker_scope_mismatch/);
    }
  });
  test('denies duplicate attempts while the current lease is active', () => {
    const state = running();
    assert.throws(() => claimWorker(state, claim(state, { attemptId: 'attempt-b' })), /lease_active/);
  });
  test('denies stale revisions before writing provider output', () => {
    const state = running();
    assert.throws(() => applyWorkerTransition(state, { ...proof(state), expectedRevision: 0 }, finish(state)), /stale_revision/);
  });
  test('rejects invalid or expired leases, including exact expiry boundary', () => {
    const state = accepted();
    for (const leaseMs of [0, -1, 60_001, Infinity, 1.5]) {
      assert.throws(() => claimWorker(state, claim(state, { leaseMs })), /invalid_lease/);
    }
    const active = running();
    assert.throws(() => applyWorkerTransition(active, proof(active, 11_000), finish(active)), /lease_expired/);
  });
  test('requires renewal before expiry and cannot renew stale ownership', () => {
    const state = running();
    const renewed = renewWorkerLease(state, proof(state, 10_000), 10_000);
    assert.equal(renewed.lease?.expiresAtMs, 20_000);
    assert.throws(() => renewWorkerLease(state, proof(state, 11_000), 10_000), /lease_expired/);
    assert.throws(() => renewWorkerLease(renewed, { ...proof(renewed), fence: 0 }, 10_000), /worker_fenced/);
  });
  test('requires reconciled recovery evidence before allowing a new attempt after lease expiry', () => {
    const state = running();
    const next = claim(state, { attemptId: 'attempt-b', nowMs: 11_000 });
    assert.throws(() => claimWorker(state, next), /recovery_required/);
    const recovered = claimWorker(state, { ...next, recoveryRef: 'recovery:reconciled' });
    assert.equal(recovered.attemptFence, 2);
    assert.equal(recovered.cursor.sequence, 3);
    assert.throws(() => applyWorkerTransition(recovered, proof(recovered, 12_000), finish(recovered)), /worker_fenced/);
    assert.throws(() => claimWorker(state, { ...next, attemptId: 'attempt-a', recoveryRef: 'recovery:reconciled' }), /attempt_reused/);
  });
  test('prior generation or lease token cannot write even with a fresh revision', () => {
    const state = running();
    for (const bad of [{ generation: 1 }, { fence: 0 }, { attemptId: 'attempt-b' }, { executionId: 'other' }]) {
      assert.throws(() => applyWorkerTransition(state, { ...proof(state), ...bad }, finish(state)), /worker_fenced/);
    }
  });
  test('completion requires a new durable result reference and retains existing transition rules', () => {
    const state = running();
    assert.throws(() => applyWorkerTransition(state, proof(state), { ...finish(state), resultRef: null }), /missing_durable_result/);
    assert.throws(() => applyWorkerTransition(state, proof(state), { ...finish(state), nextSequence: 99 }), /event_sequence_conflict/);
    const done = applyWorkerTransition(state, proof(state), finish(state));
    assert.equal(done.cursor.status, 'completed');
    assert.equal(done.lease, null);
    assert.equal(dispatchAction(done), 'none');
    assert.throws(() => claimWorker(done, claim(done)), /run_not_claimable/);
    assert.throws(() => applyWorkerTransition(done, proof(done), finish(done)), /worker_fenced/);
  });
  test('approval pause rotates existing control generation and releases worker authority', () => {
    const state = running();
    const paused = applyWorkerTransition(state, proof(state), {
      expectedGeneration: 0, nextSequence: 3, status: 'awaiting_approval', phase: 'approval', nextGeneration: 1,
    });
    assert.equal(paused.cursor.generation, 1);
    assert.equal(paused.lease, null);
    assert.throws(() => claimWorker(paused, claim(paused)), /run_not_claimable/);
  });
});
