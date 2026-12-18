// Run with node --test scripts/check-bluesky-hold.mjs from the repo root.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = path => readFileSync(path, 'utf8');

test('Bluesky workflow provides only a manual preview', () => {
  const workflow = read('.github/workflows/bluesky-cron.yml');
  assert.match(workflow, /workflow_dispatch:/);
  assert.match(workflow, /bluesky-post\?dryRun=true/);
  assert.doesNotMatch(workflow, /schedule:|execute=true|bluesky-(engage|discover)/);
});

test('legacy cron callers cannot activate interaction workers', () => {
  for (const route of ['discover', 'engage']) {
    const code = read(`app/api/cron/bluesky-${route}/route.ts`);
    assert.match(code, /requireCronAuth\(req/);
    assert.match(code, /automated_engagement_disabled/);
    assert.doesNotMatch(code, /agents\/bluesky|atproto|\.respond\(|\.like\(/);
  }
  const python = read('functions/vector-agent-python/main.py');
  assert.match(python, /automated_engagement_disabled/);
  assert.doesNotMatch(python, /\.(like_post|reply_to_post)\(/);
});

test('discovery keeps knowledge ingestion without outbound drafts or approvals', () => {
  const feed = read('app/api/cron/bluesky-feed-poll/route.ts');
  assert.match(feed, /await processChunkForKnowledgeGraph/);
  assert.doesNotMatch(feed, /bluesky_reply_queue|notifyPendingApprovals|draftReply/);
  const slack = read('app/api/integrations/slack/interactivity/route.ts');
  assert.match(slack, /if \(action_id === 'bluesky_approve'\) \{[^}]*continue;/);
  assert.match(slack, /handleBlueskyApproval\(false,/);
});
