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
  // Simulate service_role JWT claim (as Supabase would set it)
  await client.query("SET request.jwt.claim.role = 'service_role'");
  try {
    return await fn(client);
  } finally {
    client.release();
    await pool.end();
  }
}

/** Call a reservation RPC with positional params; extract result from the function-named column. */
async function callRpc(client: import('pg').PoolClient, func: string, params: any[]): Promise<any> {
  // Re-assert service_role on each call (pg may reset session state between pooled queries)
  await client.query("SET request.jwt.claim.role = 'service_role'");
  const placeholders = params.map((_, i) => `$${i + 1}`).join(', ');
  const res = await client.query(`SELECT public.${func}(${placeholders})`, params);
  const row = res.rows[0];
  if (!row) return null;
  const result = row[func] ?? row[`public_${func}`] ?? row;
  return typeof result === 'string' ? JSON.parse(result) : result;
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
  await client.query('DELETE FROM public.credit_reservations WHERE user_id = $1', [userId]);
  await client.query('DELETE FROM public.credit_transactions WHERE user_id = $1', [userId]);
}

describe('WEK-01B.1 / LOCPC-03.2C.1 — Credit Reservation Foundation', () => {
  const userId = 'test-user-reservation';

  beforeEach(async () => {
    await withClient(async (client) => {
      await client.query('BEGIN');
      await setupUser(client, userId, 100);
      await client.query('COMMIT');
    });
  });

  test('reserve then settle debits balance and reduces reserved', async () => {
    await withClient(async (client) => {
      const reserve = await callRpc(client, 'reserve_credits', [userId, 20, 'key-1', 'Test reservation', '{}']);
      expect(reserve.success).toBe(true);
      expect(reserve.reservation_id).toBeTruthy();

      const { balance, reserved } = await getBalance(client, userId);
      expect(balance).toBe(100); // balance unchanged on reserve
      expect(reserved).toBe(20);  // reserved increased

      const settle = await callRpc(client, 'settle_credits', [userId, 20, reserve.reservation_id, 'key-settle-1']);
      expect(settle.success).toBe(true);

      const { balance: b2, reserved: r2 } = await getBalance(client, userId);
      expect(b2).toBe(80);  // balance debited
      expect(r2).toBe(0);    // reserved cleared
    });
  });

  test('reserve then release returns funds to spendable without charging', async () => {
    await withClient(async (client) => {
      const reserve = await callRpc(client, 'reserve_credits', [userId, 20, 'key-2', 'Test release', '{}']);
      expect(reserve.success).toBe(true);

      const release = await callRpc(client, 'release_credits', [userId, 20, reserve.reservation_id]);
      expect(release.success).toBe(true);

      const { balance, reserved } = await getBalance(client, userId);
      expect(balance).toBe(100); // unchanged — no charge
      expect(reserved).toBe(0);   // released
    });
  });

  test('reserve amount exceeding spendable fails closed', async () => {
    await withClient(async (client) => {
      const reserve = await callRpc(client, 'reserve_credits', [userId, 200, 'key-3', 'Overspend', '{}']);
      expect(reserve.success).toBe(false);
      expect(reserve.error).toBe('Insufficient funds');

      const { balance, reserved } = await getBalance(client, userId);
      expect(balance).toBe(100); // untouched
      expect(reserved).toBe(0);   // nothing reserved
    });
  });

  test('duplicate reservation with same idempotency key returns cached result', async () => {
    await withClient(async (client) => {
      const r1 = await callRpc(client, 'reserve_credits', [userId, 20, 'key-dup', 'Dup test', '{}']);
      expect(r1.success).toBe(true);
      const id1 = r1.reservation_id;

      const r2 = await callRpc(client, 'reserve_credits', [userId, 20, 'key-dup', 'Dup test', '{}']);
      expect(r2.success).toBe(true);
      expect(r2.duplicate).toBe(true);
      expect(r2.reservation_id).toBe(id1); // same reservation

      const { reserved } = await getBalance(client, userId);
      expect(reserved).toBe(20); // not doubled

      await callRpc(client, 'release_credits', [userId, 20, id1]);
    });
  });

  test('duplicate settlement with same idempotency key does not double-charge', async () => {
    await withClient(async (client) => {
      const reserve = await callRpc(client, 'reserve_credits', [userId, 20, 'key-settle-dup', 'Settle dup', '{}']);
      expect(reserve.success).toBe(true);
      const id = reserve.reservation_id;

      const s1 = await callRpc(client, 'settle_credits', [userId, 20, id, 'key-settle-dup-final']);
      expect(s1.success).toBe(true);

      const s2 = await callRpc(client, 'settle_credits', [userId, 20, id, 'key-settle-dup-final']);
      expect(s2.success).toBe(true);
      expect(s2.duplicate).toBe(true);

      const { balance } = await getBalance(client, userId);
      expect(balance).toBe(80); // debited once
    });
  });

  test('spend_credits cannot consume reserved credits', async () => {
    await withClient(async (client) => {
      // Reserve 50 credits
      const reserve = await callRpc(client, 'reserve_credits', [userId, 50, 'key-spend-reserve', 'Reserve for spend test', '{}']);
      expect(reserve.success).toBe(true);

      // Try to spend 60 — only 50 spendable (100 - 50 reserved)
      const spend = await callRpc(client, 'spend_credits', [userId, 60, 'key-spend-over', 'Spend over reserved', '{}']);
      expect(spend.success).toBe(false);
      expect(spend.error).toBe('Insufficient funds');

      // Spend 50 — exactly the spendable amount
      const spend2 = await callRpc(client, 'spend_credits', [userId, 50, 'key-spend-ok', 'Spend spendable', '{}']);
      expect(spend2.success).toBe(true);

      const { balance, reserved } = await getBalance(client, userId);
      expect(balance).toBe(50);   // 100 - 50 spent
      expect(reserved).toBe(50);   // still reserved (spend doesn't touch reserved)
    });
  });

  test('concurrent reservations cannot overspend', async () => {
    const pool = new Pool({ connectionString: CONNECTION_STRING });
    const c1 = await pool.connect();
    const c2 = await pool.connect();
    await c1.query("SET request.jwt.claim.role = 'service_role'");
    await c2.query("SET request.jwt.claim.role = 'service_role'");

    // Each connection tries to reserve 60 from 100 balance.
    // Row-level FOR UPDATE lock serializes them: second sees reserved=60, spendable=40 < 60.
    const [r1, r2] = await Promise.all([
      callRpc(c1, 'reserve_credits', [userId, 60, 'key-conc-1', 'Concurrent 1', '{}']),
      callRpc(c2, 'reserve_credits', [userId, 60, 'key-conc-2', 'Concurrent 2', '{}']),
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
      const successId = (r1.success ? r1 : r2).reservation_id;
      await callRpc(client, 'release_credits', [userId, 60, successId]);
    });
  });

  test('reserve then release restores full spendable balance', async () => {
    await withClient(async (client) => {
      const reserve = await callRpc(client, 'reserve_credits', [userId, 30, 'key-release-full', 'Release full', '{}']);
      expect(reserve.success).toBe(true);

      const { reserved: r1 } = await getBalance(client, userId);
      expect(r1).toBe(30);

      const release = await callRpc(client, 'release_credits', [userId, 30, reserve.reservation_id]);
      expect(release.success).toBe(true);

      const { balance, reserved } = await getBalance(client, userId);
      expect(balance).toBe(100);
      expect(reserved).toBe(0);

      // Now can reserve full 100 again
      const reserve2 = await callRpc(client, 'reserve_credits', [userId, 100, 'key-release-full-2', 'Reserve full after release', '{}']);
      expect(reserve2.success).toBe(true);

      // Cleanup
      await callRpc(client, 'release_credits', [userId, 100, reserve2.reservation_id]);
    });
  });
});

describe('LOCI-01 reservation identity and amount conservation', () => {
  const owner = 'loci-reservation-owner';
  beforeEach(() => withClient(c => setupUser(c, owner)));
  const hold = (amount = 20, key = 'loci-hold', metadata = '{}') =>
    withClient(c => callRpc(c, 'reserve_credits', [owner, amount, key, 'test', metadata]));

  test('replay with changed amount or intent is a conflict, even on another connection', async () => {
    const [a, b] = await Promise.all([hold(), hold()]);
    expect(a.success && b.success).toBe(true);
    expect(a.reservation_id).toBe(b.reservation_id);
    expect((await hold(30)).success).toBe(false);
    expect((await hold(20, 'loci-hold', '{"other":true}')).success).toBe(false);
    expect(await withClient(c => getBalance(c, owner))).toEqual({ balance: 100, reserved: 20 });
  });

  test('release uses the owned amount and is replay-safe without creating a new hold', async () => {
    const { reservation_id: id } = await hold();
    await withClient(async c => {
      for (const amount of [10, 30, -1, null]) {
        expect((await callRpc(c, 'release_credits', [owner, amount, id])).success).toBe(false);
      }
      expect((await callRpc(c, 'release_credits', ['foreign', 20, id])).success).toBe(false);
      expect(await getBalance(c, owner)).toEqual({ balance: 100, reserved: 20 });
      expect((await callRpc(c, 'release_credits', [owner, 20, id])).success).toBe(true);
      expect((await callRpc(c, 'release_credits', [owner, 20, id])).duplicate).toBe(true);
      expect((await hold()).success).toBe(false);
      expect(await getBalance(c, owner)).toEqual({ balance: 100, reserved: 0 });
    });
  });

  test('settlement key belongs to one reservation and reports actual spendable credits', async () => {
    const a = await hold();
    const b = await hold(10, 'another-hold');
    await withClient(async c => {
      const settle = (id: string, amount: number) => callRpc(c, 'settle_credits', [owner, amount, id, 'loci-settle']);
      expect((await settle(a.reservation_id, 20)).remaining_spendable).toBe(70);
      expect((await settle(a.reservation_id, 20)).duplicate).toBe(true);
      expect((await settle(a.reservation_id, 10)).success).toBe(false);
      expect((await settle(b.reservation_id, 10)).success).toBe(false);
      expect((await hold()).success).toBe(false);
      expect(await getBalance(c, owner)).toEqual({ balance: 80, reserved: 10 });
    });
  });

  test('competing release and settlement have one winner', async () => {
    const { reservation_id: id } = await hold();
    const [released, settled] = await Promise.all([
      withClient(c => callRpc(c, 'release_credits', [owner, 20, id])),
      withClient(c => callRpc(c, 'settle_credits', [owner, 20, id, 'loci-race'])),
    ]);
    expect([released, settled].filter(r => r.success)).toHaveLength(1);
    expect(await withClient(c => getBalance(c, owner))).toEqual({ balance: settled.success ? 80 : 100, reserved: 0 });
  });

  test('no unkeyed reservation or negative legacy spend', async () => {
    expect((await hold(20, ' ')).success).toBe(false);
    await withClient(async c => {
      expect((await callRpc(c, 'spend_credits', [owner, -10, 'invalid'])).success).toBe(false);
      expect(await getBalance(c, owner)).toEqual({ balance: 100, reserved: 0 });
    });
  });
});
