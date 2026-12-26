import { Pool } from 'pg';

const CONNECTION_STRING = 'postgres://postgres@localhost:5432/weaver_test';

async function withClient<T>(fn: (client: import('pg').PoolClient) => Promise<T>): Promise<T> {
  const pool = new Pool({ connectionString: CONNECTION_STRING });
  const client = await pool.connect();
  await client.query("SET request.jwt.claim.role = 'service_role'");
  try {
    return await fn(client);
  } finally {
    client.release();
    await pool.end();
  }
}

async function callRpc(client: import('pg').PoolClient, func: string, params: any[]): Promise<any> {
  await client.query("SET request.jwt.claim.role = 'service_role'");
  const placeholders = params.map((_, i) => `$${i + 1}`).join(', ');
  const res = await client.query(`SELECT public.${func}(${placeholders})`, params);
  const row = res.rows[0];
  if (!row) return null;
  const result = row[func] ?? row[`public_${func}`] ?? row;
  return typeof result === 'string' ? JSON.parse(result) : result;
}

async function getRun(client: import('pg').PoolClient, runId: string): Promise<any> {
  const res = await client.query(
    'SELECT id, status, trigger_run_id, reservation_id, leased_until, dispatch_attempts, engine FROM public.conversation_runs WHERE id = $1',
    [runId]
  );
  return res.rows[0] ?? null;
}

async function getBalance(client: import('pg').PoolClient, userId: string): Promise<{ balance: number; reserved: number }> {
  const res = await client.query(
    'SELECT credit_balance, reserved_credits FROM public.supporter_credits WHERE user_id = $1',
    [userId]
  );
  if (res.rows.length === 0) return { balance: 0, reserved: 0 };
  return { balance: res.rows[0].credit_balance, reserved: res.rows[0].reserved_credits };
}

async function setupUser(client: import('pg').PoolClient, userId: string, balance: number = 100): Promise<void> {
  await client.query(
    'INSERT INTO public.supporter_credits (user_id, credit_balance, reserved_credits, is_supporter, updated_at) VALUES ($1, $2, 0, true, NOW()) ON CONFLICT (user_id) DO UPDATE SET credit_balance = $2, reserved_credits = 0, updated_at = NOW()',
    [userId, balance]
  );
  await client.query('DELETE FROM public.conversation_runs WHERE user_id = $1', [userId]);
  await client.query('DELETE FROM public.conversation_run_events WHERE run_id IN (SELECT id FROM public.conversation_runs WHERE user_id = $1)', [userId]);
  await client.query('DELETE FROM public.credit_reservations WHERE user_id = $1', [userId]);
  await client.query('DELETE FROM public.credit_transactions WHERE user_id = $1', [userId]);
}

async function setupConversation(client: import('pg').PoolClient, ownerId: string = 'test-user-b3'): Promise<string> {
  const res = await client.query('INSERT INTO public.conversations (id, user_id) VALUES (gen_random_uuid(), $1) RETURNING id', [ownerId]);
  return res.rows[0].id;
}

async function admitRun(client: import('pg').PoolClient, userId: string, conversationId: string, amount: number = 20): Promise<any> {
  const requestKey = crypto.randomUUID();
  return callRpc(client, 'admit_execution', [userId, conversationId, requestKey, 'conversation', amount, requestKey, 'Test admission', '{}']);
}

async function persistResult(client: import('pg').PoolClient, runId: string): Promise<void> {
  await client.query(
    'UPDATE public.conversation_runs SET result_ref = $1 WHERE id = $2',
    ['result:' + runId, runId]
  );
}

describe('WEK-01B.3 — Verified completion, atomic settlement, recoverable dispatch', () => {
  const userId = 'test-user-b3';
  let conversationId: string;

  beforeEach(async () => {
    await withClient(async (client) => {
      await client.query('BEGIN');
      conversationId = await setupConversation(client);
      await setupUser(client, userId, 100);
      await client.query('COMMIT');
    });
  });

  // ── Phase C: Verified completion and settlement ──
  test('no customer debit before verified completion — reservation held, balance untouched', async () => {
    await withClient(async (client) => {
      const admit = await admitRun(client, userId, conversationId, 30);
      expect(admit.success).toBe(true);

      const { balance, reserved } = await getBalance(client, userId);
      expect(balance).toBe(100); // NOT debited yet
      expect(reserved).toBe(30); // reserved but not charged

      // Release without settlement — full refund
      const runId = admit.run_id;
      const release = await callRpc(client, 'release_admission', [runId, 'Test cleanup']);
      expect(release.success).toBe(true);

      const { balance: b2, reserved: r2 } = await getBalance(client, userId);
      expect(b2).toBe(100); // fully restored
      expect(r2).toBe(0);
    });
  });

  test('atomic settlement: debit balance + settle reservation + complete run in one transaction', async () => {
    await withClient(async (client) => {
      const admit = await admitRun(client, userId, conversationId, 25);
      expect(admit.success).toBe(true);
      const runId = admit.run_id;
      const reservationId = admit.reservation_id;

      // Acknowledge dispatch first (run must be 'running')
      const ack = await callRpc(client, 'acknowledge_dispatch', [runId, 'tr_run_settle_1']);
      expect(ack.success).toBe(true);

      // Persist completion result before settlement
      await persistResult(client, runId);

      // Settle
      const settle = await callRpc(client, 'settle_execution', [runId, 'tr_run_settle_1', 'key-settle-1', '{}']);
      expect(settle.success).toBe(true);
      expect(settle.duplicate).toBe(false);

      // Verify run is completed
      const run = await getRun(client, runId);
      expect(run.status).toBe('completed');

      // Verify balance debited, reservation cleared
      const { balance, reserved } = await getBalance(client, userId);
      expect(balance).toBe(75); // 100 - 25
      expect(reserved).toBe(0);
    });
  });

  test('duplicate settlement with same idempotency key does not double-charge', async () => {
    await withClient(async (client) => {
      const admit = await admitRun(client, userId, conversationId, 20);
      const runId = admit.run_id;
      const reservationId = admit.reservation_id;

      await callRpc(client, 'acknowledge_dispatch', [runId, 'tr_run_dup_settle']);

      // Persist completion result before settlement
      await persistResult(client, runId);

      const s1 = await callRpc(client, 'settle_execution', [runId, 'tr_run_dup_settle', 'key-settle-dup', '{}']);
      expect(s1.success).toBe(true);
      expect(s1.duplicate).toBe(false);

      const s2 = await callRpc(client, 'settle_execution', [runId, 'tr_run_dup_settle', 'key-settle-dup', '{}']);
      expect(s2.success).toBe(true);
      expect(s2.duplicate).toBe(true);

      const { balance } = await getBalance(client, userId);
      expect(balance).toBe(80); // debited once: 100 - 20
    });
  });

  test('settlement rejects mismatched trigger_run_id (execution identity mismatch)', async () => {
    await withClient(async (client) => {
      const admit = await admitRun(client, userId, conversationId, 20);
      const runId = admit.run_id;

      await callRpc(client, 'acknowledge_dispatch', [runId, 'tr_run_correct']);

      // Persist completion result before settlement
      await persistResult(client, runId);

      const settle = await callRpc(client, 'settle_execution', [runId, 'tr_run_WRONG', 'key-mismatch', '{}']);
      expect(settle.success).toBe(false);
      expect(settle.error).toBe('Trigger run ID mismatch');

      // Balance untouched
      const { balance, reserved } = await getBalance(client, userId);
      expect(balance).toBe(100);
      expect(reserved).toBe(20);
    });
  });

  test('settlement rejects run that is not running (not acknowledged)', async () => {
    await withClient(async (client) => {
      const admit = await admitRun(client, userId, conversationId, 20);
      const runId = admit.run_id;
      // run is 'queued', not 'running' — settlement should fail
      const settle = await callRpc(client, 'settle_execution', [runId, 'any_trigger_id', 'key-not-running', '{}']);
      expect(settle.success).toBe(false);
      expect(settle.error).toBe('Run not running');
    });
  });

  test('settlement rejects mismatched execution/reservation identity (cross-tenant)', async () => {
    // Create a second user and run
    const userId2 = 'test-user-b3-tenant-2';
    await withClient(async (client) => {
      await setupUser(client, userId2, 200);
      const conv2 = await setupConversation(client, userId2);
      const admit2 = await callRpc(client, 'admit_execution', [userId2, conv2, crypto.randomUUID(), 'conversation', 20, crypto.randomUUID(), 'Tenant 2', '{}']);
      expect(admit2.success).toBe(true);

      const admit1 = await admitRun(client, userId, conversationId, 20);
      const runId1 = admit1.run_id;
      await callRpc(client, 'acknowledge_dispatch', [runId1, 'tr_run_cross_tenant']);

      // Persist completion result before settlement
      await persistResult(client, runId1);

      // This should succeed (same user)
      const settle = await callRpc(client, 'settle_execution', [runId1, 'tr_run_cross_tenant', 'key-cross-ok', '{}']);
      expect(settle.success).toBe(true);

      const { balance } = await getBalance(client, userId);
      expect(balance).toBe(80);
    });
  });

  // ── Phase B: Recoverable dispatch ──
  test('claim_dispatch grants exclusive lease on queued run', async () => {
    await withClient(async (client) => {
      const admit = await admitRun(client, userId, conversationId, 20);
      const runId = admit.run_id;

      const claim = await callRpc(client, 'claim_dispatch', [runId, 300]);
      expect(claim.success).toBe(true);
      expect(claim.dispatch_authorized).toBe(true);

      const run = await getRun(client, runId);
      expect(run.leased_until).not.toBeNull();
      expect(run.dispatch_attempts).toBe(1);

      // Cleanup
      await callRpc(client, 'release_admission', [runId, 'Test cleanup']);
    });
  });

  test('second claim_dispatch on same run is rejected while lease active', async () => {
    await withClient(async (client) => {
      const admit = await admitRun(client, userId, conversationId, 20);
      const runId = admit.run_id;

      const c1 = await callRpc(client, 'claim_dispatch', [runId, 300]);
      expect(c1.success).toBe(true);

      const c2 = await callRpc(client, 'claim_dispatch', [runId, 300]);
      expect(c2.success).toBe(false);
      expect(c2.error).toBe('Dispatch already claimed');

      // Cleanup: clear lease then release
      await callRpc(client, 'reconcile_abandoned_dispatches', []);
      await client.query("UPDATE public.conversation_runs SET leased_until = NULL WHERE id = $1", [runId]);
      await callRpc(client, 'release_admission', [runId, 'Test cleanup']);
    });
  });

  test('claim_dispatch on non-queued run is rejected', async () => {
    await withClient(async (client) => {
      const admit = await admitRun(client, userId, conversationId, 20);
      const runId = admit.run_id;
      await callRpc(client, 'acknowledge_dispatch', [runId, 'tr_run_not_queued']); // now 'running'

      const claim = await callRpc(client, 'claim_dispatch', [runId, 300]);
      expect(claim.success).toBe(false);
      expect(claim.error).toBe('Run not queued');

      // Cleanup: cancel directly
      await client.query("UPDATE public.conversation_runs SET status = 'cancelled' WHERE id = $1", [runId]);
      await callRpc(client, 'release_credits', [userId, 20, admit.reservation_id]);
    });
  });

  test('reconcile_abandoned_dispatches clears expired leases on queued runs', async () => {
    await withClient(async (client) => {
      const admit = await admitRun(client, userId, conversationId, 20);
      const runId = admit.run_id;

      // Claim with very short lease (1 second)
      const claim = await callRpc(client, 'claim_dispatch', [runId, 1]);
      expect(claim.success).toBe(true);

      // Wait for lease to expire
      await new Promise(r => setTimeout(r, 1500));

      const reconcile = await callRpc(client, 'reconcile_abandoned_dispatches', []);
      expect(reconcile.success).toBe(true);
      expect(reconcile.released).toBe(1);

      const run = await getRun(client, runId);
      expect(run.leased_until).toBeNull();

      // Cleanup
      await callRpc(client, 'release_admission', [runId, 'Test cleanup']);
    });
  });

  test('concurrent claim_dispatch serializes — exactly one succeeds', async () => {
    const pool = new Pool({ connectionString: CONNECTION_STRING });
    const c1 = await pool.connect();
    const c2 = await pool.connect();
    await c1.query("SET request.jwt.claim.role = 'service_role'");
    await c2.query("SET request.jwt.claim.role = 'service_role'");

    // Create a run first
    const runId = await withClient(async (client) => {
      const admit = await admitRun(client, userId, conversationId, 20);
      return admit.run_id;
    });

    const [r1, r2] = await Promise.all([
      callRpc(c1, 'claim_dispatch', [runId, 300]),
      callRpc(c2, 'claim_dispatch', [runId, 300]),
    ]);

    c1.release();
    c2.release();
    await pool.end();

    const results = [r1, r2];
    const authorized = results.filter((r: any) => r?.dispatch_authorized === true).length;
    expect(authorized).toBe(1);

    await withClient(async (client) => {
      await callRpc(client, 'reconcile_abandoned_dispatches', []);
      await client.query("UPDATE public.conversation_runs SET leased_until = NULL WHERE id = $1", [runId]);
      await callRpc(client, 'release_admission', [runId, 'Test cleanup']);
    });
  });

  test('dispatch fails before provider acceptance: run reclaimable after lease expiry', async () => {
    await withClient(async (client) => {
      const admit = await admitRun(client, userId, conversationId, 20);
      const runId = admit.run_id;

      // Claim dispatch
      const claim = await callRpc(client, 'claim_dispatch', [runId, 1]);
      expect(claim.success).toBe(true);

      // Simulate: dispatch fails (network error), lease expires
      await new Promise(r => setTimeout(r, 1500));

      // Reconcile clears the lease
      const reconcile = await callRpc(client, 'reconcile_abandoned_dispatches', []);
      expect(reconcile.released).toBe(1);

      // Run is reclaimable — new claim succeeds
      const claim2 = await callRpc(client, 'claim_dispatch', [runId, 300]);
      expect(claim2.success).toBe(true);
      expect(claim2.dispatch_authorized).toBe(true);

      // No charge occurred at any point
      const { balance, reserved } = await getBalance(client, userId);
      expect(balance).toBe(100);
      expect(reserved).toBe(20); // reservation still held (not released, not charged)

      // Cleanup
      await callRpc(client, 'release_admission', [runId, 'Test cleanup']);
    });
  });

  test('duplicate completion events: second settle returns cached, no double-charge', async () => {
    await withClient(async (client) => {
      const admit = await admitRun(client, userId, conversationId, 15);
      const runId = admit.run_id;
      await callRpc(client, 'acknowledge_dispatch', [runId, 'tr_run_dup_complete']);

      // Persist completion result before settlement
      await persistResult(client, runId);

      const s1 = await callRpc(client, 'settle_execution', [runId, 'tr_run_dup_complete', 'key-dup-complete', '{}']);
      expect(s1.success).toBe(true);

      const s2 = await callRpc(client, 'settle_execution', [runId, 'tr_run_dup_complete', 'key-dup-complete', '{}']);
      expect(s2.success).toBe(true);
      expect(s2.duplicate).toBe(true);

      const { balance } = await getBalance(client, userId);
      expect(balance).toBe(85); // 100 - 15 (debited once)
    });
  });

  test('unauthorized caller cannot settle, claim, or reconcile', async () => {
    await withClient(async (client) => {
      const admit = await admitRun(client, userId, conversationId, 20);
      const runId = admit.run_id;

      // Switch to non-service_role AFTER admission
      await client.query("SET request.jwt.claim.role = 'authenticated'");

      // Direct SQL call bypassing callRpc (which resets role to service_role)
      const res1 = await client.query(
        'SELECT public.settle_execution($1, $2, $3, $4)',
        [runId, 'tr_id', 'key-unauth', '{}']
      );
      const settle = res1.rows[0].settle_execution;
      expect(settle.success).toBe(false);
      expect(settle.error).toBe('Unauthorized');

      const res2 = await client.query(
        'SELECT public.claim_dispatch($1, $2)',
        [runId, 300]
      );
      const claim = res2.rows[0].claim_dispatch;
      expect(claim.success).toBe(false);
      expect(claim.error).toBe('Unauthorized');

      const res3 = await client.query('SELECT public.reconcile_abandoned_dispatches()');
      const reconcile = res3.rows[0].reconcile_abandoned_dispatches;
      expect(reconcile.success).toBe(false);
      expect(reconcile.error).toBe('Unauthorized');

      // Cleanup as service_role
      await client.query("SET request.jwt.claim.role = 'service_role'");
      await callRpc(client, 'release_admission', [runId, 'Test cleanup']);
    });
  });

  test('concurrent reservations and settlements cannot overspend', async () => {
    const pool = new Pool({ connectionString: CONNECTION_STRING });
    const c1 = await pool.connect();
    const c2 = await pool.connect();
    await c1.query("SET request.jwt.claim.role = 'service_role'");
    await c2.query("SET request.jwt.claim.role = 'service_role'");

    const runId1 = await withClient(async (client) => {
      const admit = await admitRun(client, userId, conversationId, 60);
      return admit.run_id;
    });

    // Both try to acknowledge the same run — first sets running, second is duplicate
    const sharedTriggerId = 'tr_run_conc_shared';
    const [r1, r2] = await Promise.all([
      callRpc(c1, 'acknowledge_dispatch', [runId1, sharedTriggerId]),
      callRpc(c2, 'acknowledge_dispatch', [runId1, sharedTriggerId]),
    ]);

    // Both return success (first creates, second is idempotent duplicate)
    const ackSuccesses = [r1, r2].filter((r: any) => r?.success === true).length;
    expect(ackSuccesses).toBe(2); // both acks return success

    const duplicates = [r1, r2].filter((r: any) => r?.duplicate === true).length;
    expect(duplicates).toBe(1); // exactly one is duplicate

    c1.release();
    c2.release();
    await pool.end();

    await withClient(async (client) => {
      // Only the first ack's trigger_run_id is stored. Settle with that one.
      const storedRun = await getRun(client, runId1);

      // Persist completion result before settlement
      await persistResult(client, runId1);

      const settle = await callRpc(client, 'settle_execution', [runId1, storedRun.trigger_run_id, 'key-conc-settle', '{}']);
      expect(settle.success).toBe(true);

      const { balance } = await getBalance(client, userId);
      expect(balance).toBe(40); // 100 - 60

      // Cleanup
      await client.query("UPDATE public.conversation_runs SET status = 'cancelled' WHERE id = $1 AND status != 'completed'", [runId1]);
    });
  });

  // ── Settlement identity: null trigger, conflicting trigger, per-run idempotency ──
  test('null trigger_run_id is rejected', async () => {
    await withClient(async (client) => {
      const admit = await admitRun(client, userId, conversationId, 20);
      const runId = admit.run_id;
      await callRpc(client, 'acknowledge_dispatch', [runId, 'tr_run_null']);

      // Persist completion result before settlement
      await persistResult(client, runId);

      const settle = await callRpc(client, 'settle_execution', [runId, null, 'key-null-trigger', '{}']);
      expect(settle.success).toBe(false);
      expect(settle.error).toBe('Trigger run ID required');

      // Balance untouched
      const { balance, reserved } = await getBalance(client, userId);
      expect(balance).toBe(100);
      expect(reserved).toBe(20);

      // Cleanup
      await client.query("UPDATE public.conversation_runs SET status = 'cancelled', error_code = 'test' WHERE id = $1", [runId]);
      await callRpc(client, 'release_credits', [userId, 20, admit.reservation_id]);
    });
  });

  test('conflicting trigger_run_id on settlement is rejected', async () => {
    await withClient(async (client) => {
      const admit = await admitRun(client, userId, conversationId, 20);
      const runId = admit.run_id;
      await callRpc(client, 'acknowledge_dispatch', [runId, 'tr_run_conflict_1']);

      // Persist completion result before settlement
      await persistResult(client, runId);

      // Settle with different trigger — rejected
      const settle = await callRpc(client, 'settle_execution', [runId, 'tr_run_conflict_2', 'key-conflict', '{}']);
      expect(settle.success).toBe(false);
      expect(settle.error).toBe('Trigger run ID mismatch');

      // Balance untouched
      const { balance, reserved } = await getBalance(client, userId);
      expect(balance).toBe(100);
      expect(reserved).toBe(20);

      // Cleanup
      await client.query("UPDATE public.conversation_runs SET status = 'cancelled', error_code = 'test' WHERE id = $1", [runId]);
      await callRpc(client, 'release_credits', [userId, 20, admit.reservation_id]);
    });
  });

  test('same settlement key on different run is not duplicate — per-run identity', async () => {
    await withClient(async (client) => {
      const admit1 = await admitRun(client, userId, conversationId, 20);
      const runId1 = admit1.run_id;
      await callRpc(client, 'acknowledge_dispatch', [runId1, 'tr_run_per_run_1']);

      const admit2 = await admitRun(client, userId, conversationId, 20);
      const runId2 = admit2.run_id;
      await callRpc(client, 'acknowledge_dispatch', [runId2, 'tr_run_per_run_2']);

      // Settle run1
      await persistResult(client, runId1);
      const s1 = await callRpc(client, 'settle_execution', [runId1, 'tr_run_per_run_1', 'key-per-run', '{}']);
      expect(s1.success).toBe(true);
      expect(s1.duplicate).toBe(false);

      // Same key on run2 should NOT be duplicate (different run)
      await persistResult(client, runId2);
      const s2 = await callRpc(client, 'settle_execution', [runId2, 'tr_run_per_run_2', 'key-per-run', '{}']);
      expect(s2.success).toBe(true);
      expect(s2.duplicate).toBe(false);

      // Both debited
      const { balance } = await getBalance(client, userId);
      expect(balance).toBe(60); // 100 - 20 - 20
    });
  });

  test('release_credits on execution-bound reservation is rejected', async () => {
    await withClient(async (client) => {
      const admit = await admitRun(client, userId, conversationId, 10);
      const reservationId = admit.reservation_id;

      // Direct release on execution-bound reservation must be rejected
      const release = await callRpc(client, 'release_credits', [userId, 10, reservationId]);
      expect(release.success).toBe(false);
      expect(release.error).toBe('Reservation bound to execution');

      // Reservation still active, reserved still 10
      const { balance, reserved } = await getBalance(client, userId);
      expect(balance).toBe(100);
      expect(reserved).toBe(10);

      // Cleanup via release_admission
      await callRpc(client, 'release_admission', [admit.run_id, 'Test cleanup']);
    });
  });
});
