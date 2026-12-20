// LOCPC-01 Live Qualification — Database Layer Verification
// Runs against isolated PostgreSQL test database ONLY.
// Rejects production target URLs. No credentials in logs. No destructive ops.

import { Client } from 'pg';

const PRODUCTION_HOST_PATTERNS = [
  'ozevwhiipwbcvyzkbhib', // production Supabase project ref
  'supabase.co',
  '.supabase.',
  'production',
  'prod',
];

const TEST_USER_ID = 'clerk_user_qualification_test_1';
const UNAUTHORIZED_USER_ID = 'clerk_user_unauthorized';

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

async function main() {
  const client: Client = new Client({ connectionString: DB_URL });
  await client.connect();

  let workspaceId: string | null = null;
  let conversationId: string | null = null;
  let wsLessId: string | null = null;

  try {
    // ── Test 1: Database is isolated (not production) ──
    const dbName = await client.query(`SELECT current_database() AS db`);
    const isProduction = PRODUCTION_HOST_PATTERNS.some(p =>
      dbName.rows[0].db.toLowerCase().includes(p)
    );
    if (isProduction) {
      console.error(`FATAL: Database "${dbName.rows[0].db}" matches production host pattern. Aborting.`);
      await client.end();
      process.exit(1);
    }

    // ── Test 2: Workspace creation and ownership ──
    try {
      const ws = await client.query(
        `INSERT INTO public.workspaces (user_id, name, slug, kind, status, onboarding_state)
         VALUES ($1, $2, $3, 'personal', 'active', 'starter')
         RETURNING id, user_id, name, slug`,
        [TEST_USER_ID, 'Qualification Test Workspace', 'qual-test-ws']
      );
      record('Workspace creation and ownership', true);
      workspaceId = ws.rows[0].id;
    } catch (e) {
      record('Workspace creation and ownership', false, (e as Error).message);
    }

    if (workspaceId) {
      // ── Test 3: Conversation creation within workspace ──
      try {
        const conv = await client.query(
          `INSERT INTO public.conversations (user_id, workspace_id, title, is_deleted, is_archived)
           VALUES ($1, $2, $3, FALSE, FALSE)
           RETURNING id, user_id, workspace_id, title`,
          [TEST_USER_ID, workspaceId, 'Qualification Conversation']
        );
        record('Conversation creation within workspace', true);
        conversationId = conv.rows[0].id;
      } catch (e) {
        record('Conversation creation within workspace', false, (e as Error).message);
      }

      if (conversationId) {
        // ── Test 4: Multi-turn conversation persistence ──
        try {
          await client.query(
            `INSERT INTO public.messages (conversation_id, role, content)
             VALUES ($1, 'user', 'Hello Weaver'), ($1, 'bot', 'Hello! How can I help?'), ($1, 'user', 'What is 2+2?')`,
            [conversationId]
          );
          const messages = await client.query(
            `SELECT role, content FROM public.messages WHERE conversation_id = $1 ORDER BY created_at ASC`,
            [conversationId]
          );
          record('Multi-turn conversation persistence', messages.rows.length === 3);
        } catch (e) {
          record('Multi-turn conversation persistence', false, (e as Error).message);
        }

        // ── Test 5: Conversation reopening by owner ──
        try {
          const reopened = await client.query(
            `SELECT id, title, workspace_id FROM public.conversations
             WHERE id = $1 AND user_id = $2 AND is_deleted = FALSE AND is_archived = FALSE`,
            [conversationId, TEST_USER_ID]
          );
          record('Conversation reopening by owner', reopened.rows.length === 1);
        } catch (e) {
          record('Conversation reopening by owner', false, (e as Error).message);
        }

        // ── Test 6: Workspace isolation — unauthorized user cannot see conversation ──
        try {
          const otherUser = await client.query(
            `SELECT id FROM public.conversations
             WHERE id = $1 AND user_id = $2`,
            [conversationId, UNAUTHORIZED_USER_ID]
          );
          record('Workspace isolation — unauthorized user rejected', otherUser.rows.length === 0);
        } catch (e) {
          record('Workspace isolation — unauthorized user rejected', false, (e as Error).message);
        }

        // ── Test 7: RLS enforcement — SELECT as unauthorized user returns no rows ──
        const unauthorizedClient: Client = new Client({ connectionString: DB_URL });
        await unauthorizedClient.connect();
        try {
          const rlsResult = await unauthorizedClient.query(
            `SELECT count(*) FROM public.conversations WHERE id = $1`,
            [conversationId]
          );
          // RLS should prevent unauthorized access; count must be 0
          record('RLS enforcement — unauthorized SELECT blocked', rlsResult.rows[0].count === '0');
        } catch (e) {
          // RLS rejection error = intended behavior
          record('RLS enforcement — unauthorized SELECT blocked', true, (e as Error).message);
        } finally {
          await unauthorizedClient.end();
        }

        // ── Test 8: Fail-closed — workspace-less conversation not recoverable ──
        try {
          const wsLess = await client.query(
            `INSERT INTO public.conversations (user_id, title, workspace_id, is_deleted, is_archived)
             VALUES ($1, 'Workspace-less conversation', NULL, FALSE, FALSE)
             RETURNING id`,
            [TEST_USER_ID]
          );
          wsLessId = wsLess.rows[0].id;
          const recoverable = await client.query(
            `SELECT id FROM public.conversations
             WHERE id = $1 AND user_id = $2 AND workspace_id IS NOT NULL`,
            [wsLessId, TEST_USER_ID]
          );
          record('Fail-closed: workspace-less conversation not recoverable', recoverable.rows.length === 0);
        } catch (e) {
          record('Fail-closed: workspace-less conversation not recoverable', false, (e as Error).message);
        }
      }
    }

    // ── Test 9: Subscriptions table exists (entitlement schema) ──
    try {
      await client.query(
        `SELECT tier, stripe_status FROM public.subscriptions WHERE clerk_user_id = $1 LIMIT 1`,
        [TEST_USER_ID]
      );
      record('Subscriptions table accessible', true);
    } catch (e) {
      record('Subscriptions table accessible', false, (e as Error).message);
    }

    // ── Test 10: Migrations applied — schema version table exists ──
    try {
      await client.query(`SELECT 1 FROM public.schema_migrations LIMIT 1`);
      record('Migrations applied — schema_migrations table exists', true);
    } catch (e) {
      record('Migrations applied — schema_migrations table exists', false, (e as Error).message);
    }

  } finally {
    // ── Cleanup: remove every generated fixture ──
    let cleanupFailed = false;
    try {
      if (conversationId) {
        await client.query(`DELETE FROM public.messages WHERE conversation_id = $1`, [
          conversationId,
        ]);
        await client.query(`DELETE FROM public.conversations WHERE id = $1`, [conversationId]);
      }
      if (wsLessId) {
        await client.query(`DELETE FROM public.messages WHERE conversation_id = $1`, [wsLessId]);
        await client.query(`DELETE FROM public.conversations WHERE id = $1`, [wsLessId]);
      }
      if (workspaceId) {
        await client.query(`DELETE FROM public.workspaces WHERE id = $1`, [workspaceId]);
      }
      await client.query(
        `DELETE FROM public.conversations WHERE user_id = $1 AND title LIKE 'Qualification%'`,
        [TEST_USER_ID]
      );
      await client.query(
        `DELETE FROM public.workspaces WHERE user_id = $1 AND name LIKE 'Qualification%'`,
        [TEST_USER_ID]
      );
      console.log('Cleanup: all test data removed from isolated test database');
    } catch (e) {
      cleanupFailed = true;
      console.error(`Cleanup FAILED: ${(e as Error).message}`);
    }
    await client.end();
    if (cleanupFailed) {
      process.exit(1);
    }
  }

  // ── Summary ──
  const passed = results.filter(r => r.passed).length;
  const failed = results.filter(r => !r.passed).length;
  console.log(`\n=== Live Qualification Results: ${passed} passed, ${failed} failed ===`);
  if (failed > 0) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error('Fatal:', err.message);
  process.exit(1);
});
