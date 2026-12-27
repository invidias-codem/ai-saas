/**
 * WEK-01C End-to-end durable execution qualification.
 *
 * Fault injection tests for the agent-loop dispatch flow:
 * - Lost acknowledgements: dispatch succeeds, worker never acknowledges → lease expires → hold recoverable
 * - Interrupted generation: worker claims + acknowledges but crashes before settlement → lease expires → recoverable
 * - Retry: duplicate dispatch with same idempotency key → only one execution
 * - Free reprint: re-settling returns duplicate, no double-charge
 *
 * Runs against a disposable local weaver_test database with B.1-B.3 migrations installed.
 */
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
    'SELECT id, status, trigger_run_id, reservation_id, leased_until, dispatch_attempts, result_ref, error_code FROM public.conversation_runs WHERE id = $1',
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

async function getLedgerCount(client: import('pg').PoolClient, userId: string): Promise<number> {
  const res = await client.query(
    'SELECT count(*) FROM public.credit_transactions WHERE user_id = $1',
    [userId]
  );
  return parseInt(res.rows[0].count, 10);
}

async function admitRun(
  client: import('pg').PoolClient,
  userId: string,
  conversationId: string,
  amount: number = 20
): Promise<any> {
  const requestKey = crypto.randomUUID();
  return callRpc(client, 'admit_execution', [userId, conversationId, requestKey, 'conversation', amount, requestKey, 'Test admission', '{}']);
}

async function setupConversation(client: import('pg').PoolClient, ownerId: string = 'e2e-user'): Promise<string> {
  const res = await client.query('INSERT INTO public.conversations (id, user_id) VALUES (gen_random_uuid(), $1) RETURNING id', [ownerId]);
  return res.rows[0].id;
}

async function cleanupRun(client: import('pg').PoolClient, runId: string): Promise<void> {
  await callRpc(client, 'release_admission', [runId, 'Test cleanup']);
}

describe('WEK-01C — Durable execution fault injection', () => {
  const userId = 'e2e-user';
  let conversationId: string;

  beforeAll(async () => {
    await withClient(async (client) => {
      conversationId = await setupConversation(client, userId);
      await client.query(
        `INSERT INTO public.supporter_credits (user_id, credit_balance, reserved_credits, is_supporter)
         VALUES ($1, 100, 0, true)
         ON CONFLICT (user_id) DO UPDATE SET credit_balance = 100, reserved_credits = 0`,
        [userId]
      );
    });
  });

  beforeEach(async () => {
    await withClient(async (client) => {
      // Reset to clean slate before each test
      await client.query(
        `INSERT INTO public.supporter_credits (user_id, credit_balance, reserved_credits, is_supporter)
         VALUES ($1, 100, 0, true)
         ON CONFLICT (user_id) DO UPDATE SET credit_balance = 100, reserved_credits = 0`,
        [userId]
      );
      await client.query('DELETE FROM public.conversation_runs WHERE user_id = $1', [userId]);
      await client.query('DELETE FROM public.credit_reservations WHERE user_id = $1', [userId]);
      await client.query('DELETE FROM public.credit_transactions WHERE user_id = $1', [userId]);
    });
  });

  describe('E2E.1 — Happy path: admit → claim → acknowledge → settle → no double-charge', () => {
    it('completes one debit on matching replay', async () => {
      await withClient(async (client) => {
        const admit = await admitRun(client, userId, conversationId!, 20);
        const runId = admit.run_id;
        expect(runId).toBeDefined();

        // Claim dispatch
        const claim = await callRpc(client, 'claim_dispatch', [runId, 60]);
        expect(claim.success).toBe(true);
        expect(claim.dispatch_authorized).toBe(true);

        // Acknowledge with trigger run id
        const ack = await callRpc(client, 'acknowledge_dispatch', [runId, 'tr_run_e2e_happy']);
        expect(ack.success).toBe(true);

        // Persist result ref (simulating worker completion)
        await client.query(
          'UPDATE public.conversation_runs SET result_ref = $1 WHERE id = $2',
          ['trigger:tr_run_e2e_happy', runId]
        );

        // Settle
        const settle = await callRpc(client, 'settle_execution', [runId, 'tr_run_e2e_happy', runId, '{}']);
        expect(settle.success).toBe(true);

        // Verify balance debited, hold released, one ledger entry
        const { balance, reserved } = await getBalance(client, userId);
        expect(balance).toBe(80); // 100 - 20
        expect(reserved).toBe(0);
        const n = await getLedgerCount(client, userId);
        expect(n).toBe(1);

        // Replay: same trigger + idempotency key → duplicate, no second charge
        const replay = await callRpc(client, 'settle_execution', [runId, 'tr_run_e2e_happy', runId, '{}']);
        expect(replay.success).toBe(true);
        expect(replay.duplicate).toBe(true);

        const { balance: balance2, reserved: reserved2 } = await getBalance(client, userId);
        expect(balance2).toBe(80); // unchanged
        expect(reserved2).toBe(0);
        const n2 = await getLedgerCount(client, userId);
        expect(n2).toBe(1); // still one entry

        // Cleanup
        await cleanupRun(client, runId);
      });
    });
  });

  describe('E2E.2 — Lost acknowledgement: dispatch claimed but never acknowledged', () => {
    it('lease expires and hold is recoverable', async () => {
      await withClient(async (client) => {
        const admit = await admitRun(client, userId, conversationId!, 20);
        const runId = admit.run_id;

        // Claim dispatch but NEVER acknowledge
        const claim = await callRpc(client, 'claim_dispatch', [runId, 1]); // 1-second lease
        expect(claim.success).toBe(true);

        // Wait for lease to expire
        await new Promise((r) => setTimeout(r, 1500));

        // Lease should be expired — run is still queued but reclaimable
        const run = await getRun(client, runId);
        expect(run).toBeDefined();
        // leased_until should be in the past
        expect(new Date(run.leased_until!).getTime()).toBeLessThan(Date.now());

        // Reconcile abandoned dispatches releases the expired lease
        const reconcile = await callRpc(client, 'reconcile_abandoned_dispatches', []);
        expect(reconcile.success).toBe(true);

        // Now we can claim again
        const claim2 = await callRpc(client, 'claim_dispatch', [runId, 60]);
        expect(claim2.success).toBe(true);

        // Acknowledge and settle normally
        const ack = await callRpc(client, 'acknowledge_dispatch', [runId, 'tr_run_e2e_lost_ack', claim2.dispatch_attempts]);
        expect(ack.success).toBe(true);

        await client.query(
          'UPDATE public.conversation_runs SET result_ref = $1 WHERE id = $2',
          ['trigger:tr_run_e2e_lost_ack', runId]
        );

        const settle = await callRpc(client, 'settle_execution', [runId, 'tr_run_e2e_lost_ack', runId, '{}', claim2.dispatch_attempts]);
        expect(settle.success).toBe(true);

        const { balance, reserved } = await getBalance(client, userId);
        expect(balance).toBe(80); // 100 - 20
        expect(reserved).toBe(0);

        await cleanupRun(client, runId);
      });
    });
  });

  describe('E2E.3 — Interrupted generation: claim + acknowledge but crash before settlement', () => {
    it('lease expires and hold is recoverable without double-charge', async () => {
      await withClient(async (client) => {
        const admit = await admitRun(client, userId, conversationId!, 20);
        const runId = admit.run_id;

        // Claim + acknowledge (worker started)
        const claim = await callRpc(client, 'claim_dispatch', [runId, 1]); // 1-second lease
        expect(claim.success).toBe(true);

        const ack = await callRpc(client, 'acknowledge_dispatch', [runId, 'tr_run_e2e_interrupted']);
        expect(ack.success).toBe(true);

        // Simulate crash: no result_ref persisted, no settle called
        // Wait for lease to expire
        await new Promise((r) => setTimeout(r, 1500));

        // Run is still running but lease expired — reclaimable
        const run = await getRun(client, runId);
        expect(run.status).toBe('running');

        // Reconcile releases the expired lease
        const reconcile = await callRpc(client, 'reconcile_abandoned_dispatches', []);
        expect(reconcile.success).toBe(true);

        // Claim again (recovery)
        const claim2 = await callRpc(client, 'claim_dispatch', [runId, 60]);
        expect(claim2.success).toBe(true);

        // Re-acknowledge (worker is back) — sets status back to running
        const ack2 = await callRpc(client, 'acknowledge_dispatch', [runId, 'tr_run_e2e_interrupted', claim2.dispatch_attempts]);
        expect(ack2.success).toBe(true);

        // No result_ref → settlement should fail closed
        const settle = await callRpc(client, 'settle_execution', [runId, 'tr_run_e2e_interrupted', runId, '{}', claim2.dispatch_attempts]);
        expect(settle.success).toBe(false);
        expect(settle.error).toBe('No persisted completion result');

        // No debit occurred
        const { balance, reserved } = await getBalance(client, userId);
        expect(balance).toBe(100); // unchanged
        expect(reserved).toBe(20); // still held
      });
    });
  });

  describe('E2E.4 — Duplicate dispatch with same idempotency key', () => {
    it('only one execution is created', async () => {
      await withClient(async (client) => {
        const requestKey = crypto.randomUUID();

        // First dispatch
        const admit1 = await callRpc(client, 'admit_execution', [
          userId, conversationId!, requestKey, 'conversation', 20, requestKey, 'Dup test', '{}'
        ]);
        expect(admit1.success).toBe(true);
        const runId1 = admit1.run_id;

        // Second dispatch with same request key → should be duplicate
        const admit2 = await callRpc(client, 'admit_execution', [
          userId, conversationId!, requestKey, 'conversation', 20, requestKey, 'Dup test', '{}'
        ]);
        expect(admit2.success).toBe(true);
        expect(admit2.duplicate).toBe(true);
        expect(admit2.run_id).toBe(runId1); // same run

        // Only one reservation
        const { reserved } = await getBalance(client, userId);
        expect(reserved).toBe(20); // not 40

        // Cleanup
        await cleanupRun(client, runId1!);
      });
    });
  });

  describe('E2E.5 — Free reprint: re-settling after completion is idempotent', () => {
    it('returns duplicate on replay without additional debit', async () => {
      await withClient(async (client) => {
        const admit = await admitRun(client, userId, conversationId!, 20);
        const runId = admit.run_id;

        const claim = await callRpc(client, 'claim_dispatch', [runId, 60]);
        expect(claim.success).toBe(true);

        const ack = await callRpc(client, 'acknowledge_dispatch', [runId, 'tr_run_e2e_reprint']);
        expect(ack.success).toBe(true);

        await client.query(
          'UPDATE public.conversation_runs SET result_ref = $1 WHERE id = $2',
          ['trigger:tr_run_e2e_reprint', runId]
        );

        // First settlement
        const settle1 = await callRpc(client, 'settle_execution', [runId, 'tr_run_e2e_reprint', runId, '{}']);
        expect(settle1.success).toBe(true);
        expect(settle1.duplicate).toBe(false);

        const { balance: b1 } = await getBalance(client, userId);
        expect(b1).toBe(80); // 100 - 20

        // Multiple replays — all return duplicate, no additional debit
        for (let i = 0; i < 5; i++) {
          const replay = await callRpc(client, 'settle_execution', [runId, 'tr_run_e2e_reprint', runId, '{}']);
          expect(replay.success).toBe(true);
          expect(replay.duplicate).toBe(true);
        }

        const { balance: bFinal } = await getBalance(client, userId);
        expect(bFinal).toBe(80); // unchanged

        const n = await getLedgerCount(client, userId);
        // 1 ledger entry (single settlement)
        expect(n).toBe(1);

        await cleanupRun(client, runId);
      });
    });
  });
});
