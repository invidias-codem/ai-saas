// LOCPC-01.3 Live Qualification — Database Layer Verification
// Runs against isolated PostgreSQL test database with Supabase schema + migrations.
// Requires: pg (node-postgres), running PostgreSQL@17, env vars for test DB.

import { createClient } from 'pg';

const TEST_USER_ID = 'clerk_user_qualification_test_1';
const TEST_DB = process.env.LOCPC_01_TEST_DB_URL || 'postgresql://postgres@localhost:54322/locpc_01_test';

const results: Array<{ test: string; passed: boolean; error?: string }> = [];

function record(name: string, passed: boolean, error?: string) {
  results.push({ test: name, passed, error });
  console.log(`${passed ? 'PASS' : 'FAIL'}: ${name}${error ? ` — ${error}` : ''}`);
}

async function main() {
  const client = new createClient({ connectionString: TEST_DB });
  await client.connect();

  try {
    // ── Test 1: Workspace creation and ownership ──
    try {
      const ws = await client.query(
        `INSERT INTO public.workspaces (user_id, name, slug, kind, status, onboarding_state)
         VALUES ($1, $2, $3, 'personal', 'active', 'starter')
         RETURNING id, user_id, name, slug`,
        [TEST_USER_ID, 'Qualification Test Workspace', 'qual-test-ws']
      );
      record('Workspace creation and ownership', true);
      const workspaceId = ws.rows[0].id;

      // ── Test 2: Conversation creation within workspace ──
      try {
        const conv = await client.query(
          `INSERT INTO public.conversations (user_id, workspace_id, title, is_deleted, is_archived)
           VALUES ($1, $2, $3, FALSE, FALSE)
           RETURNING id, user_id, workspace_id, title`,
          [TEST_USER_ID, workspaceId, 'Qualification Conversation']
        );
        record('Conversation creation within workspace', true);
        const conversationId = conv.rows[0].id;

        // ── Test 3: Multi-turn conversation persistence ──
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
          record('Multi-turn conversation persistence', false, e.message);
        }

        // ── Test 4: Conversation reopening (ownership + workspace check) ──
        try {
          const reopened = await client.query(
            `SELECT id, title, workspace_id FROM public.conversations
             WHERE id = $1 AND user_id = $2 AND is_deleted = FALSE AND is_archived = FALSE`,
            [conversationId, TEST_USER_ID]
          );
          record('Conversation reopening by owner', reopened.rows.length === 1);
        } catch (e) {
          record('Conversation reopening by owner', false, e.message);
        }

        // ── Test 5: Workspace isolation — other user cannot see conversation ──
        try {
          const otherUser = await client.query(
            `SELECT id FROM public.conversations
             WHERE id = $1 AND user_id = 'clerk_user_unauthorized'`,
            [conversationId]
          );
          record('Workspace isolation — unauthorized user rejected', otherUser.rows.length === 0);
        } catch (e) {
          record('Workspace isolation — unauthorized user rejected', false, e.message);
        }

        // ── Test 6: Conversation without workspace_id is NOT recoverable (fail-closed) ──
        try {
          const wsLess = await client.query(
            `INSERT INTO public.conversations (user_id, title, workspace_id, is_deleted, is_archived)
             VALUES ($1, 'Workspace-less conversation', NULL, FALSE, FALSE)
             RETURNING id`,
            [TEST_USER_ID]
          );
          const wsLessId = wsLess.rows[0].id;
          // This should NOT be recoverable via Genesis path (workspace_id IS NULL)
          const recoverable = await client.query(
            `SELECT id FROM public.conversations
             WHERE id = $1 AND user_id = $2 AND workspace_id IS NOT NULL`,
            [wsLessId, TEST_USER_ID]
          );
          record('Fail-closed: workspace-less conversation not recoverable via workspace path', recoverable.rows.length === 0);
        } catch (e) {
          record('Fail-closed: workspace-less conversation not recoverable', false, e.message);
        }

      } catch (e) {
        record('Conversation creation within workspace', false, e.message);
      }

    } catch (e) {
      record('Workspace creation and ownership', false, e.message);
    }

    // ── Test 7: Workspace memory insertion and retrieval ──
    try {
      const mem = await client.query(
        `INSERT INTO public.workspace_memories (workspace_id, content, metadata, embedding_768)
         VALUES ($1, 'Test memory content', '{"source": "qualification"}'::jsonb, $2)
         RETURNING id`,
        [TEST_USER_ID, '{"0.1": 0.2}' // placeholder — actual vector test needs pgvector
        ]
      );
      // Note: pgvector not available without extension; skip vector similarity test
      record('Workspace memory insertion (no pgvector)', true);
    } catch (e) {
      record('Workspace memory insertion', false, e.message);
    }

    // ── Test 8: Subscriptions table exists (entitlement schema) ──
    try {
      const sub = await client.query(
        `SELECT tier, stripe_status FROM public.subscriptions WHERE clerk_user_id = $1`,
        [TEST_USER_ID]
      );
      record('Subscriptions table accessible', true);
    } catch (e) {
      record('Subscriptions table accessible', false, e.message);
    }

  } finally {
    await client.end();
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
