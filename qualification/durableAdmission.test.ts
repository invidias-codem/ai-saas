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
    'SELECT id, status, trigger_run_id, reservation_id, error_code, engine FROM public.conversation_runs WHERE id = $1',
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

async function setupConversation(client: import('pg').PoolClient, ownerId: string = 'test-user-b2'): Promise<string> {
  const res = await client.query('INSERT INTO public.conversations (id, user_id) VALUES (gen_random_uuid(), $1) RETURNING id', [ownerId]);
  return res.rows[0].id;
}

async function persistResult(client: import('pg').PoolClient, runId: string): Promise<void> {
  await client.query(
    'UPDATE public.conversation_runs SET result_ref = $1 WHERE id = $2',
    ['result:' + runId, runId]
  );
}

describe('WEK-01B.2 — Durable admission and transactional dispatch outbox', () => {
  const userId = 'test-user-b2';
  let conversationId: string;

  beforeEach(async () => {
    await withClient(async (client) => {
      await client.query('BEGIN');
      conversationId = await setupConversation(client);
      await setupUser(client, userId, 100);
      await client.query('COMMIT');
    });
  });

  test('atomic admission creates run and reserves credits in one call', async () => {
    const requestKey = crypto.randomUUID();
    await withClient(async (client) => {
      const admit = await callRpc(client, 'admit_execution', [
        userId, conversationId, requestKey, 'conversation', 20, requestKey, 'Test admission', '{}',
      ]);
      expect(admit.success).toBe(true);
      expect(admit.duplicate).toBe(false);
      expect(admit.run_id).toBeTruthy();
      expect(admit.reservation_id).toBeTruthy();

      const run = await getRun(client, admit.run_id);
      expect(run.status).toBe('queued');
      expect(run.reservation_id).toBe(admit.reservation_id);

      const { balance, reserved } = await getBalance(client, userId);
      expect(balance).toBe(100);  // unchanged on reserve
      expect(reserved).toBe(20);   // reserved increased

      // Cleanup: release
      await callRpc(client, 'release_admission', [admit.run_id, 'Test cleanup']);
    });
  });

  test('idempotent admission returns existing run without reserving twice', async () => {
    const requestKey = crypto.randomUUID();
    await withClient(async (client) => {
      const a1 = await callRpc(client, 'admit_execution', [
        userId, conversationId, requestKey, 'conversation', 20, requestKey, 'Idempotency test', '{}',
      ]);
      expect(a1.success).toBe(true);
      expect(a1.duplicate).toBe(false);
      const runId = a1.run_id;

      const a2 = await callRpc(client, 'admit_execution', [
        userId, conversationId, requestKey, 'conversation', 20, requestKey, 'Idempotency test', '{}',
      ]);
      expect(a2.success).toBe(true);
      expect(a2.duplicate).toBe(true);
      expect(a2.run_id).toBe(runId); // same run

      const { reserved } = await getBalance(client, userId);
      expect(reserved).toBe(20); // not doubled

      await callRpc(client, 'release_admission', [runId, 'Test cleanup']);
    });
  });

  test('admission exceeding spendable balance fails closed', async () => {
    await withClient(async (client) => {
      const requestKey = crypto.randomUUID();
      const admit = await callRpc(client, 'admit_execution', [
        userId, conversationId, requestKey, 'conversation', 200, requestKey, 'Overspend', '{}',
      ]);
      expect(admit.success).toBe(false);
      expect(admit.error).toBe('Insufficient funds');
      expect(admit.run_id).toBeNull();

      const { balance, reserved } = await getBalance(client, userId);
      expect(balance).toBe(100); // untouched
      expect(reserved).toBe(0);   // nothing reserved
    });
  });

  test('acknowledge dispatch records trigger_run_id and marks running', async () => {
    const requestKey = crypto.randomUUID();
    await withClient(async (client) => {
      const admit = await callRpc(client, 'admit_execution', [
        userId, conversationId, requestKey, 'conversation', 20, requestKey, 'Ack test', '{}',
      ]);
      expect(admit.success).toBe(true);
      const runId = admit.run_id!;

      const ack = await callRpc(client, 'acknowledge_dispatch', [runId, 'tr_run_123']);
      expect(ack.success).toBe(true);
      expect(ack.duplicate).toBe(false);

      const run = await getRun(client, runId);
      expect(run.status).toBe('running');
      expect(run.trigger_run_id).toBe('tr_run_123');

      // Duplicate acknowledge is idempotent
      const ack2 = await callRpc(client, 'acknowledge_dispatch', [runId, 'tr_run_123']);
      expect(ack2.success).toBe(true);
      expect(ack2.duplicate).toBe(true);

      // Cleanup: release won't work on running run (would need settlement),
      // just cancel it directly for test isolation
      await client.query("UPDATE public.conversation_runs SET status = 'cancelled', error_code = 'test' WHERE id = $1", [runId]);
      await callRpc(client, 'release_credits', [userId, 20, admit.reservation_id]);
    });
  });

  test('release admission frees reservation without charging', async () => {
    const requestKey = crypto.randomUUID();
    await withClient(async (client) => {
      const admit = await callRpc(client, 'admit_execution', [
        userId, conversationId, requestKey, 'conversation', 30, requestKey, 'Release test', '{}',
      ]);
      expect(admit.success).toBe(true);
      const runId = admit.run_id!;

      const release = await callRpc(client, 'release_admission', [runId, 'Test release']);
      expect(release.success).toBe(true);

      const run = await getRun(client, runId);
      expect(run.status).toBe('cancelled');

      const { balance, reserved } = await getBalance(client, userId);
      expect(balance).toBe(100); // no charge
      expect(reserved).toBe(0);   // released
    });
  });

  test('non-service_role cannot call admission RPCs', async () => {
    await withClient(async (client) => {
      // Use a role that is NOT service_role
      await client.query("SET request.jwt.claim.role = 'authenticated'");

      const requestKey = crypto.randomUUID();
      const placeholders = [userId, conversationId, requestKey, 'conversation', 20, requestKey, 'Unauthorized', '{}']
        .map((_, i) => `$${i + 1}`).join(', ');
      const res = await client.query(
        `SELECT public.admit_execution(${placeholders})`,
        [userId, conversationId, requestKey, 'conversation', 20, requestKey, 'Unauthorized', '{}']
      );
      const row = res.rows[0];
      const admit = row?.admit_execution ?? row;
      expect(admit.success).toBe(false);
      expect(admit.error).toBe('Unauthorized');
    });
  });

  test('concurrent admissions cannot overspend', async () => {
    const requestKey1 = crypto.randomUUID();
    const requestKey2 = crypto.randomUUID();
    const pool = new Pool({ connectionString: CONNECTION_STRING });
    const c1 = await pool.connect();
    const c2 = await pool.connect();
    await c1.query("SET request.jwt.claim.role = 'service_role'");
    await c2.query("SET request.jwt.claim.role = 'service_role'");

    // Both try to reserve 60 from 100 balance
    const [r1, r2] = await Promise.all([
      callRpc(c1, 'admit_execution', [userId, conversationId, requestKey1, 'conversation', 60, requestKey1, 'Concurrent 1', '{}']),
      callRpc(c2, 'admit_execution', [userId, conversationId, requestKey2, 'conversation', 60, requestKey2, 'Concurrent 2', '{}']),
    ]);

    c1.release();
    c2.release();
    await pool.end();

    const results = [r1, r2];
    const successes = results.filter((r: any) => r?.success === true).length;
    expect(successes).toBe(1); // exactly one succeeds

    await withClient(async (client) => {
      const { reserved } = await getBalance(client, userId);
      expect(reserved).toBe(60); // only one reservation of 60

      // Cleanup: release the successful reservation
      const successRun = results.find((r: any) => r?.success === true);
      if (successRun) {
        await callRpc(client, 'release_admission', [successRun.run_id, 'Test cleanup']);
      }
    });
  });

  test('reservation binds to execution identity (run_id ↔ reservation_id)', async () => {
    const requestKey = crypto.randomUUID();
    await withClient(async (client) => {
      const admit = await callRpc(client, 'admit_execution', [
        userId, conversationId, requestKey, 'code', 25, requestKey, 'Binding test', '{}',
      ]);
      expect(admit.success).toBe(true);

      const run = await getRun(client, admit.run_id!);
      expect(run.reservation_id).toBe(admit.reservation_id);
      expect(run.engine).toBe('code');

      // Verify reservation record exists
      const res = await client.query(
        'SELECT id, user_id, amount, status FROM public.credit_reservations WHERE id = $1',
        [admit.reservation_id]
      );
      expect(res.rows[0].user_id).toBe(userId);
      expect(res.rows[0].amount).toBe(25);
      expect(res.rows[0].status).toBe('active');

      // Cleanup
      await callRpc(client, 'release_admission', [admit.run_id, 'Test cleanup']);
    });
  });

  // ── D01: Terminal execution resurrection ──
  test('delayed acknowledgement after cancellation is rejected', async () => {
    const requestKey = crypto.randomUUID();
    await withClient(async (client) => {
      const admit = await callRpc(client, 'admit_execution', [
        userId, conversationId, requestKey, 'conversation', 20, requestKey, 'D01 test', '{}',
      ]);
      expect(admit.success).toBe(true);

      // Cancel first
      const release = await callRpc(client, 'release_admission', [admit.run_id, 'Test cancel']);
      expect(release.success).toBe(true);

      // Delayed acknowledgement must be rejected
      const ack = await callRpc(client, 'acknowledge_dispatch', [admit.run_id, 'tr_run_delayed']);
      expect(ack.success).toBe(false);
      expect(ack.error).toBe('Run is terminal');

      const run = await getRun(client, admit.run_id!);
      expect(run.status).toBe('cancelled');
    });
  });

  test('acknowledgement after completion is rejected', async () => {
    const requestKey = crypto.randomUUID();
    await withClient(async (client) => {
      const admit = await callRpc(client, 'admit_execution', [
        userId, conversationId, requestKey, 'conversation', 20, requestKey, 'D01 complete', '{}',
      ]);
      expect(admit.success).toBe(true);

      // Acknowledge then settle
      await callRpc(client, 'acknowledge_dispatch', [admit.run_id, 'tr_run_complete_settle']);

      // Persist completion result before settlement
      await persistResult(client, admit.run_id);

      const settle = await callRpc(client, 'settle_execution', [
        admit.run_id, 'tr_run_complete_settle', 'key-settle-d01', '{}',
      ]);
      expect(settle.success).toBe(true);

      // Acknowledgement after completion must be rejected
      const ack = await callRpc(client, 'acknowledge_dispatch', [admit.run_id, 'tr_run_after_complete']);
      expect(ack.success).toBe(false);
      expect(ack.error).toBe('Run is terminal');

      const run = await getRun(client, admit.run_id!);
      expect(run.status).toBe('completed');
    });
  });

  // ── D04: Conflicting Trigger.dev identifier ──
  test('conflicting Trigger.dev identifier is rejected on duplicate acknowledgement', async () => {
    const requestKey = crypto.randomUUID();
    await withClient(async (client) => {
      const admit = await callRpc(client, 'admit_execution', [
        userId, conversationId, requestKey, 'conversation', 20, requestKey, 'D04 test', '{}',
      ]);
      expect(admit.success).toBe(true);

      // Acknowledge with tr_id_1
      const ack1 = await callRpc(client, 'acknowledge_dispatch', [admit.run_id, 'tr_run_d04_1']);
      expect(ack1.success).toBe(true);
      expect(ack1.duplicate).toBe(false);

      // Duplicate acknowledge with conflicting tr_id_2 must be rejected
      const ack2 = await callRpc(client, 'acknowledge_dispatch', [admit.run_id, 'tr_run_d04_2']);
      expect(ack2.success).toBe(false);
      expect(ack2.error).toBe('Trigger run ID mismatch');

      const run = await getRun(client, admit.run_id!);
      expect(run.trigger_run_id).toBe('tr_run_d04_1'); // original preserved

      // Cleanup: cancel directly (can't release running)
      await client.query("UPDATE public.conversation_runs SET status = 'cancelled', error_code = 'test' WHERE id = $1", [admit.run_id]);
      await callRpc(client, 'release_credits', [userId, 20, admit.reservation_id]);
    });
  });

  // ── D02: Premature reservation release ──
  test('release during active execution is rejected', async () => {
    const requestKey = crypto.randomUUID();
    await withClient(async (client) => {
      const admit = await callRpc(client, 'admit_execution', [
        userId, conversationId, requestKey, 'conversation', 20, requestKey, 'D02 test', '{}',
      ]);
      expect(admit.success).toBe(true);

      // Acknowledge first (makes it running)
      const ack = await callRpc(client, 'acknowledge_dispatch', [admit.run_id, 'tr_run_d02']);
      expect(ack.success).toBe(true);

      // Release during active execution must be rejected
      const release = await callRpc(client, 'release_admission', [admit.run_id, 'Test release running']);
      expect(release.success).toBe(false);
      expect(release.error).toBe('Cannot release running execution');

      // Reservation still held
      const { reserved } = await getBalance(client, userId);
      expect(reserved).toBe(20);

      // Cleanup
      await client.query("UPDATE public.conversation_runs SET status = 'cancelled', error_code = 'test' WHERE id = $1", [admit.run_id]);
      await callRpc(client, 'release_credits', [userId, 20, admit.reservation_id]);
    });
  });

  // ── D03: Reservation release fails closed ──
  test('release after settlement returns idempotent success (no double release)', async () => {
    const requestKey = crypto.randomUUID();
    await withClient(async (client) => {
      const admit = await callRpc(client, 'admit_execution', [
        userId, conversationId, requestKey, 'conversation', 20, requestKey, 'D03 test', '{}',
      ]);
      expect(admit.success).toBe(true);

      // Settle first (reservation → settled)
      await callRpc(client, 'acknowledge_dispatch', [admit.run_id, 'tr_run_d03']);

      // Persist completion result before settlement
      await persistResult(client, admit.run_id);

      const settle = await callRpc(client, 'settle_execution', [
        admit.run_id, 'tr_run_d03', 'key-settle-d03', '{}',
      ]);
      expect(settle.success).toBe(true);

      // Release after settlement: run is terminal (completed), returns idempotent success
      const release = await callRpc(client, 'release_admission', [admit.run_id, 'Test release after settle']);
      expect(release.success).toBe(true);
      expect(release.run_id).toBe(admit.run_id);

      // Run stays completed (not changed to cancelled)
      const run = await getRun(client, admit.run_id!);
      expect(run.status).toBe('completed');

      // Balance debited once
      const { balance, reserved } = await getBalance(client, userId);
      expect(balance).toBe(80); // 100 - 20
      expect(reserved).toBe(0);
    });
  });

  // ── D05: Concurrent duplicate admission ──
  test('concurrent duplicate admission returns same execution identity', async () => {
    const requestKey = crypto.randomUUID();
    const pool = new Pool({ connectionString: CONNECTION_STRING });
    const c1 = await pool.connect();
    const c2 = await pool.connect();
    await c1.query("SET request.jwt.claim.role = 'service_role'");
    await c2.query("SET request.jwt.claim.role = 'service_role'");

    // Both try to admit with the same request_key
    const [r1, r2] = await Promise.all([
      callRpc(c1, 'admit_execution', [userId, conversationId, requestKey, 'conversation', 20, requestKey, 'Concurrent dup', '{}']),
      callRpc(c2, 'admit_execution', [userId, conversationId, requestKey, 'conversation', 20, requestKey, 'Concurrent dup', '{}']),
    ]);

    c1.release();
    c2.release();
    await pool.end();

    const results = [r1, r2];
    const successes = results.filter((r: any) => r?.success === true).length;
    expect(successes).toBe(2); // both return success (idempotent)

    const runIds = results.map((r: any) => r.run_id).filter(Boolean);
    expect(new Set(runIds).size).toBe(1); // same run_id for both

    const duplicates = results.filter((r: any) => r?.duplicate === true).length;
    expect(duplicates).toBe(1); // exactly one is duplicate

    await withClient(async (client) => {
      const { reserved } = await getBalance(client, userId);
      expect(reserved).toBe(20); // only one reservation

      // Cleanup
      await callRpc(client, 'release_admission', [runIds[0], 'Test cleanup']);
    });
  });

  // ── D06: Cross-tenant conversation admission ──
  test('cross-tenant conversation admission is rejected', async () => {
    const requestKey = crypto.randomUUID();
    const fakeConversationId = '00000000-0000-0000-0000-000000000000';
    await withClient(async (client) => {
      const admit = await callRpc(client, 'admit_execution', [
        userId, fakeConversationId, requestKey, 'conversation', 20, requestKey, 'Cross-tenant', '{}',
      ]);
      expect(admit.success).toBe(false);
      expect(admit.error).toBe('Conversation not found or not owned by user');
      expect(admit.run_id).toBeNull();
    });
  });

  // ── D07: Reservation substitution / multiple runs sharing a reservation ──
  test('reservation cannot be shared across multiple runs', async () => {
    const requestKey1 = crypto.randomUUID();
    const requestKey2 = crypto.randomUUID();
    await withClient(async (client) => {
      const admit1 = await callRpc(client, 'admit_execution', [
        userId, conversationId, requestKey1, 'conversation', 20, requestKey1, 'Run 1', '{}',
      ]);
      expect(admit1.success).toBe(true);

      const admit2 = await callRpc(client, 'admit_execution', [
        userId, conversationId, requestKey2, 'conversation', 20, requestKey2, 'Run 2', '{}',
      ]);
      expect(admit2.success).toBe(true);

      // Each run has its own reservation
      expect(admit1.reservation_id).not.toBe(admit2.reservation_id);

      // Verify uniqueness constraint: can't assign same reservation_id to two runs
      const res = await client.query(
        'SELECT reservation_id, COUNT(*) as cnt FROM public.conversation_runs GROUP BY reservation_id HAVING reservation_id IS NOT NULL AND COUNT(*) > 1'
      );
      expect(res.rows.length).toBe(0);

      // Cleanup both
      await callRpc(client, 'release_admission', [admit1.run_id, 'Test cleanup 1']);
      await callRpc(client, 'release_admission', [admit2.run_id, 'Test cleanup 2']);
    });
  });

  // ── D06: Cross-tenant conversation admission ──
  test('admission rejects conversation owned by another user', async () => {
    const requestKey = crypto.randomUUID();
    const otherUserId = 'test-user-b2-other';
    const otherConv = await withClient(async (client) => {
      const res = await client.query('INSERT INTO public.conversations (id, user_id) VALUES (gen_random_uuid(), $1) RETURNING id', [otherUserId]);
      return res.rows[0].id;
    });

    await withClient(async (client) => {
      const admit = await callRpc(client, 'admit_execution', [
        userId, otherConv, requestKey, 'conversation', 20, requestKey, 'Cross-tenant', '{}',
      ]);
      expect(admit.success).toBe(false);
      expect(admit.error).toBe('Conversation not found or not owned by user');
      expect(admit.run_id).toBeNull();

      // Cleanup the other conversation
      await client.query('DELETE FROM public.conversations WHERE id = $1', [otherConv]);
    });
  });

  // ── Cancellation and acknowledgement race ──
  test('cancellation and acknowledgement race produces consistent terminal state', async () => {
    const requestKey = crypto.randomUUID();
    const pool = new Pool({ connectionString: CONNECTION_STRING });
    const c1 = await pool.connect();
    const c2 = await pool.connect();
    await c1.query("SET request.jwt.claim.role = 'service_role'");
    await c2.query("SET request.jwt.claim.role = 'service_role'");

    // Create a run first
    let runId: string | null = null;
    await withClient(async (client) => {
      const admit = await callRpc(client, 'admit_execution', [
        userId, conversationId, requestKey, 'conversation', 20, requestKey, 'Race test', '{}',
      ]);
      expect(admit.success).toBe(true);
      runId = admit.run_id ?? null;
    });

    // Concurrent release and acknowledge
    const [r1, r2] = await Promise.all([
      callRpc(c1, 'release_admission', [runId, 'Concurrent cancel']),
      callRpc(c2, 'acknowledge_dispatch', [runId, 'tr_run_race']),
    ]);

    c1.release();
    c2.release();
    await pool.end();

    const results = [r1, r2];
    const successes = results.filter((r: any) => r?.success === true).length;
    expect(successes).toBe(1); // exactly one succeeds

    await withClient(async (client) => {
      const run = await getRun(client, runId!);
      // Terminal state must be consistent: either cancelled or running
      expect(['cancelled', 'running']).toContain(run.status);

      const { balance, reserved } = await getBalance(client, userId);
      if (run.status === 'cancelled') {
        expect(balance).toBe(100);
        expect(reserved).toBe(0);
      } else {
        // running: reservation still held, balance unchanged
        expect(balance).toBe(100);
        expect(reserved).toBe(20);
        // Cleanup
        await client.query("UPDATE public.conversation_runs SET status = 'cancelled', error_code = 'test' WHERE id = $1", [runId]);
        await callRpc(client, 'release_credits', [userId, 20, (await client.query('SELECT reservation_id FROM public.conversation_runs WHERE id = $1', [runId])).rows[0].reservation_id]);
      }
    });
  });
});
