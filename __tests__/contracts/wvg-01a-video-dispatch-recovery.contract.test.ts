// WVG-01A regression tests — video completion pipeline recovery.
// Covers: dispatch diagnostics, atomic claim/lease, idempotent recovery,
// bounded dispatch attempts, exhausted dispatch transition, read-only status
// endpoint, short-credential redaction.
jest.mock('@/lib/supabaseClient', () => ({
  supabaseAdmin: {
    from: jest.fn(),
  },
}));

jest.mock('@trigger.dev/sdk', () => ({
  tasks: {
    trigger: jest.fn(),
  },
}));

jest.mock('@/lib/env', () => ({
  env: { TRIGGER_SECRET_KEY: 'test-trigger-key' },
}));

import { supabaseAdmin } from '@/lib/supabaseClient';
import { tasks } from '@trigger.dev/sdk';
import { env } from '@/lib/env';
import {
  dispatchVideoCompletion,
  type DispatchResult,
} from '@/lib/media/videoDispatch';
import {
  claimVideoDispatch,
  listDispatchExhaustedJobs,
  listUndispatchedVideoJobs,
  markDispatchExhausted,
  recordDispatchFailure,
  recordVideoDispatch,
  releaseVideoDispatch,
  type VideoJob,
} from '@/lib/media/videoStore';

const mockFrom = (supabaseAdmin as NonNullable<typeof supabaseAdmin>).from as jest.Mock;
const mockTrigger = tasks.trigger as jest.Mock;

const baseJob: VideoJob = {
  id: 'job-1',
  user_id: 'user-1',
  prediction_id: 'pred-1',
  trigger_run_id: null,
  status: 'starting',
  object_path: null,
  byte_size: null,
  error_message: null,
  created_at: new Date().toISOString(),
  dispatch_attempts: 0,
};

// Build a fluent mock chain with sequential results: from() -> method() -> ... -> maybeSingle()
// Each call to mockChain replaces mockFrom, and results are returned in order via mockResolvedValueOnce.
function mockChain(...results: any[]) {
  const chain: any = {};
  const methods = ['select', 'update', 'insert', 'upsert', 'eq', 'neq', 'is', 'not', 'in', 'lte', 'gte', 'gt', 'or', 'order', 'limit', 'delete'];
  let current = chain;
  methods.forEach((m) => {
    current[m] = jest.fn().mockReturnValue(current);
  });
  chain.maybeSingle = jest.fn();
  results.forEach((r) => chain.maybeSingle.mockResolvedValueOnce(r));
  chain.single = chain.maybeSingle;
  // Make the chain thenable for Supabase v2 query execution
  chain.then = (onFulfilled: (result: any) => void) => onFulfilled(results[0]);
  mockFrom.mockReturnValue(chain);
  return chain;
}

describe('WVG-01A dispatchVideoCompletion', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    (env as any).TRIGGER_SECRET_KEY = 'test-trigger-key';
  });

  test('returns dispatched=true and records run id on success', async () => {
    mockTrigger.mockResolvedValue({ id: 'tr-123' });
    mockChain(
      { data: { dispatch_attempts: 0 }, error: null }, // claimVideoDispatch: fresh read
      { data: [{ id: 'job-1' }], error: null }, // claimVideoDispatch: update result
      { data: { id: 'job-1' }, error: null }, // recordVideoDispatch result
    );

    const result = await dispatchVideoCompletion(baseJob);

    expect(result.dispatched).toBe(true);
    expect(result.runId).toBe('tr-123');
    expect(mockTrigger).toHaveBeenCalledWith(
      'video-completion',
      { jobId: 'job-1', userId: 'user-1' },
      { idempotencyKey: 'video-completion:job-1' },
    );
  });

  test('a lost acknowledgement response reuses the matching stored run', async () => {
    mockTrigger.mockResolvedValue({ id: 'tr-123' });
    mockChain(
      { data: { dispatch_attempts: 9 }, error: null },
      { data: { id: baseJob.id }, error: null },
      { data: null, error: new Error('write response lost') },
      { data: { ...baseJob, trigger_run_id: 'tr-123' }, error: null },
    );
    await expect(dispatchVideoCompletion(baseJob)).resolves.toEqual({ dispatched: true, runId: 'tr-123' });
    expect(mockTrigger).toHaveBeenCalledTimes(1);
  });

  test('returns dispatched=false with TRIGGER_NOT_CONFIGURED when key missing', async () => {
    (env as any).TRIGGER_SECRET_KEY = '';
    mockChain({ data: { dispatch_attempts: 0 }, error: null }, { data: { id: baseJob.id }, error: null });
    const result = await dispatchVideoCompletion(baseJob);

    expect(result.dispatched).toBe(false);
    expect(result.errorClass).toBe('TRIGGER_NOT_CONFIGURED');
    expect(result.errorMessage).toContain('not configured');
    expect(mockTrigger).not.toHaveBeenCalled();
  });

  test('returns dispatched=false with structured diagnostics on Trigger.dev failure', async () => {
    mockTrigger.mockRejectedValue(new Error('network timeout connecting to trigger.dev'));
    mockChain(
      { data: { dispatch_attempts: 0 }, error: null }, // claimVideoDispatch: fresh read
      { data: [{ id: 'job-1' }], error: null }, // claimVideoDispatch: update result
      { data: { id: 'job-1' }, error: null }, // recordDispatchFailure result
    );

    const result = await dispatchVideoCompletion(baseJob);

    expect(result.dispatched).toBe(false);
    expect(result.errorClass).toBe('NETWORK_ERROR');
    // No provider hostnames or secrets leak into the error message
    expect(result.errorMessage).not.toContain('trigger.dev');
    expect(result.errorMessage).toContain('Network error contacting the completion worker');
  });

  test('short credential values are redacted (R6)', async () => {
    mockTrigger.mockRejectedValue(new Error('invalid key «redacted:rk_live_…»'));
    mockChain(
      { data: { dispatch_attempts: 0 }, error: null }, // claimVideoDispatch: fresh read
      { data: [{ id: 'job-1' }], error: null }, // claimVideoDispatch: update result
      { data: { id: 'job-1' }, error: null }, // recordDispatchFailure result
    );

    const result = await dispatchVideoCompletion(baseJob);

    expect(result.dispatched).toBe(false);
    expect(result.errorMessage).not.toContain('rk_live');
    expect(result.errorMessage).toContain('Dispatch failed without a classified error');
  });

  test('already dispatched returns true without calling Trigger.dev', async () => {
    const alreadyDispatched = { ...baseJob, trigger_run_id: 'tr-existing' };
    const result = await dispatchVideoCompletion(alreadyDispatched);

    expect(result.dispatched).toBe(true);
    expect(result.runId).toBe('tr-existing');
    expect(mockTrigger).not.toHaveBeenCalled();
    // No claim attempted when already dispatched
    expect(mockFrom().update).not.toHaveBeenCalled();
  });

  test('returns DISPATCH_REJECTED when claim fails (lease held or exhausted)', async () => {
    mockChain(
      { data: { dispatch_attempts: 0 }, error: null }, // claimVideoDispatch: fresh read
      { data: null, error: null }, // claimVideoDispatch: update returns null (lease held/exhausted)
    );

    const result = await dispatchVideoCompletion(baseJob);

    expect(result.dispatched).toBe(false);
    expect(result.errorClass).toBe('DISPATCH_REJECTED');
    expect(mockTrigger).not.toHaveBeenCalled();
  });
});

describe('WVG-01A atomic dispatch claim', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  test('claimVideoDispatch returns a lease token on success', async () => {
    mockChain(
      { data: { dispatch_attempts: 0 }, error: null }, // fresh read
      { data: [{ id: 'job-1' }], error: null }, // update result
    );

    const token = await claimVideoDispatch(baseJob);

    expect(token).toBeTruthy();
    expect(typeof token).toBe('string');
  });

  test('claimVideoDispatch returns null when lease is held', async () => {
    mockChain(
      { data: { dispatch_attempts: 0 }, error: null }, // fresh read
      { data: null, error: null }, // update returns null (lease held)
    );

    const token = await claimVideoDispatch(baseJob);

    expect(token).toBeNull();
  });

  test('claimVideoDispatch returns null when dispatch attempts exhausted (R1)', async () => {
    const exhaustedJob = { ...baseJob, dispatch_attempts: 10 };
    mockChain({ data: { dispatch_attempts: 10 }, error: null }); // fresh read shows exhausted

    const token = await claimVideoDispatch(exhaustedJob);

    expect(token).toBeNull();
  });

  test('the claim is conditional on the count that was actually read', async () => {
    const chain = mockChain({ data: { dispatch_attempts: 8 }, error: null }, { data: null, error: null });
    await expect(claimVideoDispatch(baseJob)).resolves.toBeNull();
    expect(chain.eq).toHaveBeenCalledWith('dispatch_attempts', 8);
    expect(chain.is).toHaveBeenCalledWith('trigger_run_id', null);
    expect(chain.in).toHaveBeenCalledWith('status', ['starting', 'processing']);
  });

  test('a failed counter read never resets the budget or contacts the worker', async () => {
    const chain = mockChain({ data: null, error: new Error('read failed') });
    await expect(dispatchVideoCompletion(baseJob)).resolves.toMatchObject({ dispatched: false, errorClass: 'CLAIM_FAILED' });
    expect(chain.update).not.toHaveBeenCalled();
    expect(mockTrigger).not.toHaveBeenCalled();
  });

  test('recordDispatchFailure completes without throwing', async () => {
    mockChain({ data: { id: 'job-1' }, error: null });

    await expect(
      recordDispatchFailure(baseJob, 'lease-token', 'TRIGGER_UNAVAILABLE', 'service unreachable'),
    ).resolves.toBeUndefined();
  });

  test('releaseVideoDispatch completes without throwing', async () => {
    mockChain({ data: { id: 'job-1' }, error: null });

    await expect(releaseVideoDispatch(baseJob, 'lease-token')).resolves.toBeUndefined();
  });

  test('recordVideoDispatch records run id under lease (R4)', async () => {
    mockChain({ data: { id: 'job-1' }, error: null });

    await expect(
      recordVideoDispatch(baseJob, 'tr-123', 'lease-token'),
    ).resolves.toBeUndefined();
  });

  test('recordVideoDispatch records run id without lease (submission path)', async () => {
    mockChain({ data: { id: 'job-1' }, error: null });

    await expect(
      recordVideoDispatch(baseJob, 'tr-123'),
    ).resolves.toBeUndefined();
  });
});

describe('WVG-01A exhausted dispatch handling (R1)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  test('listDispatchExhaustedJobs returns jobs above ceiling', async () => {
    mockChain({ data: [{ ...baseJob, dispatch_attempts: 11 }], error: null });

    const jobs = await listDispatchExhaustedJobs();

    expect(jobs.length).toBe(1);
    expect(jobs[0].dispatch_attempts).toBe(11);

    const gtCalls = (mockFrom().gt as jest.Mock).mock.calls;
    expect(gtCalls.some((call) => call[0] === 'dispatch_attempts' && call[1] === 9)).toBe(true);
  });

  test('markDispatchExhausted transitions job to failed', async () => {
    const chain = mockChain({ data: { id: baseJob.id }, error: null });
    await expect(markDispatchExhausted({ ...baseJob, dispatch_attempts: 10 })).resolves.toBe(true);
    expect(chain.is).toHaveBeenCalledWith('trigger_run_id', null);
    expect(chain.gt).toHaveBeenCalledWith('dispatch_attempts', 9);
    expect(chain.in).toHaveBeenCalledWith('status', ['starting', 'processing']);
  });

  test('a stale recovery scan does not count as a terminal transition', async () => {
    mockChain({ data: null, error: null });
    await expect(markDispatchExhausted(baseJob)).resolves.toBe(false);
  });
});

describe('WVG-01A listUndispatchedVideoJobs', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  test('applies dispatch_attempts ceiling of 9', async () => {
    mockChain({ data: [], error: null });

    await listUndispatchedVideoJobs();

    const lteCalls = (mockFrom().lte as jest.Mock).mock.calls;
    expect(lteCalls.some((call) => call[0] === 'dispatch_attempts' && call[1] === 9)).toBe(true);
  });
});
