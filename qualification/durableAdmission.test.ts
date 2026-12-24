import { Pool } from 'pg';

// This fixture resets synthetic wallets. Never infer a target from PG* defaults.
const database = process.env.LOCI_RESERVATION_DB;
if (database !== 'hold_candidate' && database !== 'weaver_test') {
  throw new Error('Select a disposable local qualification database with LOCI_RESERVATION_DB');
}
const CONNECTION_STRING = 'postgres://postgres@127.0.0.1:5432/' + database;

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

async function setupConversation(client: import('pg').PoolClient, owner: string): Promise<string> {
  const res = await client.query(`
    WITH w AS (INSERT INTO public.workspaces(id,user_id) VALUES(gen_random_uuid(),$1) RETURNING id)
    INSERT INTO public.conversations(id,user_id,workspace_id)
    SELECT gen_random_uuid(), $1, id FROM w RETURNING id`, [owner]);
  return res.rows[0].id;
}

describe('WEK-01B.2 — Durable admission and transactional dispatch outbox', () => {
  const userId = 'test-user-b2';
  let conversationId: string;

  beforeEach(async () => {
    await withClient(async (client) => {
      await client.query('BEGIN');
      conversationId = await setupConversation(client, userId);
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

  function args(key = crypto.randomUUID()) {
    return [userId, conversationId, key, 'conversation', 20, key, 'Admission', '{}'];
  }

  test('wrong owner and a removed workspace cannot create a hold', async () => {
    await withClient(async c => {
      const params = args();
      params[1] = await setupConversation(c, 'different-owner');
      expect((await callRpc(c, 'admit_execution', params)).success).toBe(false);
      await c.query('UPDATE public.conversations SET workspace_id = null WHERE id = $1', [conversationId]);
      expect((await callRpc(c, 'admit_execution', args())).success).toBe(false);
      expect((await getBalance(c, userId)).reserved).toBe(0);
    });
  });

  test('replay binds engine, amount, description, metadata and hold key', async () => {
    await withClient(async c => {
      const params = args();
      const first = await callRpc(c, 'admit_execution', params);
      expect(first.success).toBe(true);
      for (const [field, value] of [[3,'code'], [4,21], [5,'other'], [6,'changed'], [7,'{"x":1}']] as const) {
        const other = [...params];
        other[field] = value;
        expect((await callRpc(c, 'admit_execution', other)).success).toBe(false);
      }
      expect((await callRpc(c, 'admit_execution', params)).remaining_spendable).toBe(80);
      expect((await getBalance(c, userId)).reserved).toBe(20);
    });
  });

  test('same-key concurrent admissions share one run, hold and receipt', async () => {
    const params = args();
    const pair = await Promise.all([1,2].map(() => withClient(c => callRpc(c, 'admit_execution', params))));
    expect(pair.map(r => r.duplicate).sort()).toEqual([false,true]);
    expect(pair[0].run_id).toBe(pair[1].run_id);
    expect(pair[0].reservation_id).toBe(pair[1].reservation_id);
    await withClient(async c => expect((await getBalance(c,userId)).reserved).toBe(20));
  });

  test('late dispatch cannot revive cancelled work, replay has no new admission', async () => {
    await withClient(async c => {
      const params = args();
      const run = await callRpc(c, 'admit_execution', params);
      expect((await callRpc(c,'release_admission',[run.run_id,'cancelled'])).success).toBe(true);
      expect((await callRpc(c,'acknowledge_dispatch',[run.run_id,'late'])).success).toBe(false);
      expect((await callRpc(c,'admit_execution',params)).success).toBe(false);
      expect((await getRun(c,run.run_id)).status).toBe('cancelled');
      expect((await getBalance(c,userId)).reserved).toBe(0);
    });
  });

  test('running work cannot switch trigger or be released as a failed dispatch', async () => {
    await withClient(async c => {
      const run = await callRpc(c,'admit_execution',args());
      expect((await callRpc(c,'acknowledge_dispatch',[run.run_id,'worker'])).success).toBe(true);
      expect((await callRpc(c,'acknowledge_dispatch',[run.run_id,'other'])).success).toBe(false);
      expect((await callRpc(c,'release_admission',[run.run_id,'late'])).success).toBe(false);
      expect((await getBalance(c,userId)).reserved).toBe(20);
      const receipt = (await c.query('SELECT workspace_id,last_event_sequence,phase FROM public.conversation_runs WHERE id=$1',[run.run_id])).rows[0];
      expect(receipt.workspace_id).toBeTruthy();
      expect(Number(receipt.last_event_sequence)).toBe(2);
      expect(receipt.phase).toBe('running');
    });
  });

  test('missing active hold blocks acknowledgement and cancellation', async () => {
    await withClient(async c => {
      const run = await callRpc(c,'admit_execution',args());
      await callRpc(c,'release_credits',[userId,20,run.reservation_id]);
      expect((await callRpc(c,'acknowledge_dispatch',[run.run_id,'worker'])).success).toBe(false);
      expect((await callRpc(c,'release_admission',[run.run_id,'cancel'])).success).toBe(false);
      expect((await getRun(c,run.run_id)).status).toBe('queued');
    });
  });

  test('acknowledgement and release race has a single winner and contiguous receipts', async () => {
    let runId = '';
    await withClient(async c => { runId = (await callRpc(c, 'admit_execution', args())).run_id; });
    const results: boolean[] = [];
    await Promise.all(['acknowledge_dispatch','release_admission'].map(rpc =>
      withClient(async c => { results.push((await callRpc(c,rpc,[runId,'test'])).success); })));
    expect(results.sort()).toEqual([false,true]);
    await withClient(async c => {
      const run = await getRun(c,runId);
      expect(['running','cancelled']).toContain(run.status);
      expect((await getBalance(c,userId)).reserved).toBe(run.status === 'running' ? 20 : 0);
      const events = await c.query('SELECT event_sequence FROM public.conversation_run_events WHERE run_id=$1 ORDER BY event_sequence',[runId]);
      expect(events.rows.map(row => Number(row.event_sequence))).toEqual([1,2]);
    });
  });

  test('only service_role has execute grants among API roles', async () => {
    await withClient(async c => {
      for (const name of ['admit_execution','acknowledge_dispatch','release_admission']) {
        const grants = await c.query(`SELECT has_function_privilege('anon',oid,'execute') AS guest,
          has_function_privilege('authenticated',oid,'execute') AS member,
          has_function_privilege('service_role',oid,'execute') AS service
          FROM pg_proc WHERE proname=$1 AND pronamespace='public'::regnamespace`,[name]);
        expect(grants.rows).toEqual([{guest:false,member:false,service:true}]);
      }
    });
  });
});
