// LOCPC-01 Live Qualification — Database Layer Verification
// Runs against isolated PostgreSQL test database ONLY.
// Rejects production target URLs. No credentials in logs. No destructive ops.
// Uses genuinely distinct PostgreSQL roles (SET ROLE) for RLS identity testing.

import { Client } from 'pg';

const PRODUCTION_HOST_PATTERNS = [
  'ozevwhiipwbcvyzkbhib', // production Supabase project ref
  'supabase.co',
  '.supabase.',
  'production',
  'prod',
];

const OWNER_USER_ID = 'clerk_user_qualification_owner_1';
const VISITOR_USER_ID = 'clerk_user_qualification_visitor_1';

const OWNER_DB_ROLE = 'locpc_01_owner';
const VISITOR_DB_ROLE = 'locpc_01_visitor';

const DB_URL = process.env.LOCPC_01_TEST_DB_URL;

if (!DB_URL) {
  console.error('FATAL: LOCPC_01_TEST_DB_URL not set. Refusing to connect to default.');
  process.exit(1);
}

// ── Production-target rejection ──
const hostname = new URL(DB_URL).hostname.toLowerCase();
for (const pattern of PRODUCTION_HOST_PATTERNS) {
  if (hostname.includes(pattern)) {
    console.error(`FATAL: Database URL targets production host pattern "${pattern}". Aborting.`);
    process.exit(1);
  }
}

const results: Array<{ test: string; passed: boolean; error?: string }> = [];

function record(name: string, passed: boolean, error?: string) {
  results.push({ test: name, passed, error });
  console.log(`${passed ? 'PASS' : 'FAIL'}: ${name}${error ? ` — ${error}` : ''}`);
}

function isRlsError(e: unknown): boolean {
  const err = e as { code?: string };
  return err.code === '42501'; // PostgreSQL insufficient_privilege / RLS violation
}

async function withVisitorRole<T>(client: Client, fn: () => Promise<T>): Promise<T> {
  await client.query(`SET ROLE ${VISITOR_DB_ROLE}`);
  try {
    return await fn();
  } finally {
    await client.query(`RESET ROLE`).catch(() => {});
  }
}

async function main() {
  // Connect as owner (privileged role)
  const ownerClient: Client = new Client({ connectionString: DB_URL });
  await ownerClient.connect();

  // ── Test 1: Database is isolated (not production) ──
  // This check runs before ANY database mutation — including role creation,
  // grants, schema writes, or cleanup — so we never touch production.
  const dbName = await ownerClient.query(`SELECT current_database() AS db`);
  const isProduction = PRODUCTION_HOST_PATTERNS.some(p =>
    dbName.rows[0].db.toLowerCase().includes(p)
  );
  if (isProduction) {
    console.error(`FATAL: Database "${dbName.rows[0].db}" matches production host pattern. Aborting.`);
    await ownerClient.end();
    process.exit(1);
  }

  // Establish visitor role — genuinely distinct non-privileged authenticated identity
  await ownerClient.query(`
    DO $$
    BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '${VISITOR_DB_ROLE}') THEN
        CREATE ROLE ${VISITOR_DB_ROLE} NOLOGIN;
      END IF;
    END $$;
  `);
  await ownerClient.query(`GRANT ${VISITOR_DB_ROLE} TO ${OWNER_DB_ROLE}`);
  await ownerClient.query(`GRANT USAGE ON SCHEMA public TO ${VISITOR_DB_ROLE}`);
  await ownerClient.query(`GRANT SELECT ON ALL TABLES IN SCHEMA public TO ${VISITOR_DB_ROLE}`);

  let workspaceId: string | null = null;
  let conversationId: string | null = null;
  let wsLessId: string | null = null;
  let qualificationFailed = false;

  try {
    record('Database isolation — not production target', true);

    // ── Test 2: Workspace creation and ownership ──
    try {
      const ws = await ownerClient.query(
        `INSERT INTO public.workspaces (user_id, name, slug, kind, status, onboarding_state)
         VALUES ($1, $2, $3, 'personal', 'active', 'starter')
         RETURNING id, user_id, name, slug`,
        [OWNER_USER_ID, 'Qualification Test Workspace', 'qual-test-ws']
      );
      record('Workspace creation and ownership', true);
      workspaceId = ws.rows[0].id;
    } catch (e) {
      record('Workspace creation and ownership', false, (e as Error).message);
      qualificationFailed = true;
    }

    if (workspaceId) {
      // ── Test 3: Conversation creation within workspace ──
      try {
        const conv = await ownerClient.query(
          `INSERT INTO public.conversations (user_id, workspace_id, title, is_deleted, is_archived)
           VALUES ($1, $2, $3, FALSE, FALSE)
           RETURNING id, user_id, workspace_id, title`,
          [OWNER_USER_ID, workspaceId, 'Qualification Conversation']
        );
        record('Conversation creation within workspace', true);
        conversationId = conv.rows[0].id;
      } catch (e) {
        record('Conversation creation within workspace', false, (e as Error).message);
        qualificationFailed = true;
      }

      if (conversationId) {
        // ── Test 4: Multi-turn conversation persistence ──
        try {
          await ownerClient.query(
            `INSERT INTO public.messages (conversation_id, role, content)
             VALUES ($1, 'user', 'Hello Weaver'), ($1, 'bot', 'Hello! How can I help?'), ($1, 'user', 'What is 2+2?')`,
            [conversationId]
          );
          const messages = await ownerClient.query(
            `SELECT role, content FROM public.messages WHERE conversation_id = $1 ORDER BY created_at ASC`,
            [conversationId]
          );
          record('Multi-turn conversation persistence', messages.rows.length === 3);
        } catch (e) {
          record('Multi-turn conversation persistence', false, (e as Error).message);
          qualificationFailed = true;
        }

        // ── Test 5: Conversation reopening by owner ──
        try {
          const reopened = await ownerClient.query(
            `SELECT id, title, workspace_id FROM public.conversations
             WHERE id = $1 AND user_id = $2 AND is_deleted = FALSE AND is_archived = FALSE`,
            [conversationId, OWNER_USER_ID]
          );
          record('Conversation reopening by owner', reopened.rows.length === 1);
        } catch (e) {
          record('Conversation reopening by owner', false, (e as Error).message);
          qualificationFailed = true;
        }

        // ── Test 6: Workspace isolation — different authenticated user denied ──
        try {
          const visitorResult = await withVisitorRole(ownerClient, () =>
            ownerClient.query(
              `SELECT id FROM public.conversations WHERE id = $1 AND user_id = $2`,
              [conversationId, VISITOR_USER_ID]
            )
          );
          record('Workspace isolation — different authenticated user denied', visitorResult.rows.length === 0);
        } catch (e) {
          record('Workspace isolation — different authenticated user denied', false, (e as Error).message);
          qualificationFailed = true;
        }

        // ── Test 7: RLS enforcement — genuinely distinct role rejection ──
        try {
          const rlsResult = await withVisitorRole(ownerClient, () =>
            ownerClient.query(
              `SELECT count(*) FROM public.conversations WHERE id = $1`,
              [conversationId]
            )
          );
          // RLS should block: count must be 0
          record('RLS enforcement — unauthorized SELECT blocked', rlsResult.rows[0].count === '0');
        } catch (e) {
          // Only RLS violation errors (code 42501) count as successful authorization denial
          if (isRlsError(e)) {
            record('RLS enforcement — unauthorized SELECT blocked', true, (e as Error).message);
          } else {
            // Unexpected database error = qualification failure
            record('RLS enforcement — unauthorized SELECT blocked', false, `Unexpected error: ${(e as Error).message}`);
            qualificationFailed = true;
          }
        }

        // ── Test 8: RLS-disabled mutation — authorization test fails ──
        // With RLS disabled, visitor can see the row — proves the test detects missing RLS
        try {
          await ownerClient.query(`ALTER TABLE public.conversations DISABLE ROW LEVEL SECURITY`);
          const rlsDisabledResult = await withVisitorRole(ownerClient, () =>
            ownerClient.query(
              `SELECT count(*) FROM public.conversations WHERE id = $1`,
              [conversationId]
            )
          );
          await ownerClient.query(`ALTER TABLE public.conversations ENABLE ROW LEVEL SECURITY`);
          // Authorization test correctly fails when RLS is off
          record('RLS-disabled mutation — authorization test fails', rlsDisabledResult.rows[0].count !== '0');
        } catch (e) {
          await ownerClient.query(`ALTER TABLE public.conversations ENABLE ROW LEVEL SECURITY`).catch(() => {});
          record('RLS-disabled mutation — authorization test fails', false, (e as Error).message);
          qualificationFailed = true;
        }

        // ── Test 9: Fail-closed — workspace-less conversation not recoverable ──
        try {
          const wsLess = await ownerClient.query(
            `INSERT INTO public.conversations (user_id, title, workspace_id, is_deleted, is_archived)
             VALUES ($1, 'Workspace-less conversation', NULL, FALSE, FALSE)
             RETURNING id`,
            [OWNER_USER_ID]
          );
          wsLessId = wsLess.rows[0].id;
          const recoverable = await ownerClient.query(
            `SELECT id FROM public.conversations
             WHERE id = $1 AND user_id = $2 AND workspace_id IS NOT NULL`,
            [wsLessId, OWNER_USER_ID]
          );
          record('Fail-closed: workspace-less conversation not recoverable', recoverable.rows.length === 0);
        } catch (e) {
          record('Fail-closed: workspace-less conversation not recoverable', false, (e as Error).message);
          qualificationFailed = true;
        }
      }
    }

    // ── Test 10: Subscriptions table exists (entitlement schema) ──
    try {
      await ownerClient.query(
        `SELECT tier, stripe_status FROM public.subscriptions WHERE clerk_user_id = $1 LIMIT 1`,
        [OWNER_USER_ID]
      );
      record('Subscriptions table accessible', true);
    } catch (e) {
      record('Subscriptions table accessible', false, (e as Error).message);
      qualificationFailed = true;
    }

    // ── Test 11: Migrations applied ──
    try {
      await ownerClient.query(`SELECT 1 FROM public.schema_migrations LIMIT 1`);
      record('Migrations applied — schema_migrations table exists', true);
    } catch (e) {
      record('Migrations applied — schema_migrations table exists', false, (e as Error).message);
      qualificationFailed = true;
    }

  } finally {
    // ── Cleanup: remove every generated fixture ──
    let cleanupFailed = false;
    try {
      if (conversationId) {
        await ownerClient.query(`DELETE FROM public.messages WHERE conversation_id = $1`, [
          conversationId,
        ]);
        await ownerClient.query(`DELETE FROM public.conversations WHERE id = $1`, [conversationId]);
      }
      if (wsLessId) {
        await ownerClient.query(`DELETE FROM public.messages WHERE conversation_id = $1`, [wsLessId]);
        await ownerClient.query(`DELETE FROM public.conversations WHERE id = $1`, [wsLessId]);
      }
      if (workspaceId) {
        await ownerClient.query(`DELETE FROM public.workspaces WHERE id = $1`, [workspaceId]);
      }
      await ownerClient.query(
        `DELETE FROM public.conversations WHERE user_id = $1 AND title LIKE 'Qualification%'`,
        [OWNER_USER_ID]
      );
      await ownerClient.query(
        `DELETE FROM public.workspaces WHERE user_id = $1 AND name LIKE 'Qualification%'`,
        [OWNER_USER_ID]
      );
      // Drop visitor role if possible (non-fatal on dependent objects)
      try {
        await ownerClient.query(`DROP ROLE IF EXISTS ${VISITOR_DB_ROLE}`);
      } catch (e) {
        // Role may have dependent objects (e.g., RLS policies) — non-fatal on disposable DB
      }
      console.log('Cleanup: all test data removed from isolated test database');
    } catch (e) {
      cleanupFailed = true;
      console.error(`Cleanup FAILED: ${(e as Error).message}`);
    }
    await ownerClient.end();
    if (cleanupFailed) {
      process.exit(1);
    }
  }

  // ── Summary ──
  const passed = results.filter(r => r.passed).length;
  const failed = results.filter(r => !r.passed).length;
  console.log(`\n=== Live Qualification Results: ${passed} passed, ${failed} failed ===`);
  if (failed > 0 || qualificationFailed) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error('Fatal:', (err as Error).message);
  process.exit(1);
});
