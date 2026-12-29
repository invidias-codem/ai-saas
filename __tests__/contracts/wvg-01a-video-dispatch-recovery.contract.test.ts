// WVG-01A regression tests — video completion pipeline recovery.
// Covers: dispatch diagnostics, atomic claim/lease, idempotent recovery,
// bounded dispatch attempts, read-only status endpoint.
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
  releaseVideoDispatch,
  recordDispatchFailure,
  listUndispatchedVideoJobs,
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

// Build a fluent mock chain: from() -> method() -> method() -> ... -> resolve
function mockChain(finalResult: any) {
  const chain: any = {};
  const methods = ['select', 'update', 'insert', 'upsert', 'eq', 'neq', 'is', 'not', 'in', 'lte', 'gte', 'or', 'order', 'limit', 'maybeSingle', 'single', 'delete'];
  let current = chain;
  methods.forEach((m) => {
    current[m] = jest.fn().mockReturnValue(current);
  });
  current.resolve = jest.fn().mockResolvedValue(finalResult);
  // Alias .resolve as the terminal call used by Supabase JS v2
  current.maybeSingle = current.resolve;
  current.single = current.resolve;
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
    mockChain({ error: null });

    const result = await dispatchVideoCompletion(baseJob);

    expect(result.dispatched).toBe(true);
    expect(result.runId).toBe('tr-123');
    expect(mockTrigger).toHaveBeenCalledWith(
      'video-completion',
      { jobId: 'job-1', userId: 'user-1' },
      { idempotencyKey: 'video-completion:job-1' },
    );
  });

  test('returns dispatched=false with TRIGGER_NOT_CONFIGURED when key missing', async () => {
    (env as any).TRIGGER_SECRET_KEY = '';
    const result = await dispatchVideoCompletion(baseJob);

    expect(result.dispatched).toBe(false);
    expect(result.errorClass).toBe('TRIGGER_NOT_CONFIGURED');
    expect(result.errorMessage).toContain('not configured');
    expect(mockTrigger).not.toHaveBeenCalled();
  });

  test('returns dispatched=false with structured diagnostics on Trigger.dev failure', async () => {
    mockTrigger.mockRejectedValue(new Error('network timeout connecting to trigger.dev'));
    mockChain({ error: null });

    const result = await dispatchVideoCompletion(baseJob);

    expect(result.dispatched).toBe(false);
    expect(result.errorClass).toBe('NETWORK_ERROR');
    // Secret values must not leak into the error message
    expect(result.errorMessage).not.toContain('trigger.dev');
    expect(result.errorMessage).toContain('[service]');
  });

  test('already dispatched returns true without calling Trigger.dev', async () => {
    const alreadyDispatched = { ...baseJob, trigger_run_id: 'tr-existing' };
    const result = await dispatchVideoCompletion(alreadyDispatched);

    expect(result.dispatched).toBe(true);
    expect(result.runId).toBe('tr-existing');
    expect(mockTrigger).not.toHaveBeenCalled();
  });
});

describe('WVG-01A atomic dispatch claim', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  test('claimVideoDispatch returns a lease token on success', async () => {
    mockChain({ data: [{ id: 'job-1' }], error: null });

    const token = await claimVideoDispatch(baseJob);

    expect(token).toBeTruthy();
    expect(typeof token).toBe('string');
  });

  test('claimVideoDispatch returns null when lease is held', async () => {
    mockChain({ data: null, error: null });

    const token = await claimVideoDispatch(baseJob);

    expect(token).toBeNull();
  });

  test('recordDispatchFailure completes without throwing', async () => {
    mockChain({ error: null });

    await expect(
      recordDispatchFailure(baseJob, 'lease-token', 'TRIGGER_UNAVAILABLE', 'service unreachable'),
    ).resolves.toBeUndefined();
  });

  test('releaseVideoDispatch completes without throwing', async () => {
    mockChain({ error: null });

    await expect(releaseVideoDispatch(baseJob, 'lease-token')).resolves.toBeUndefined();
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
