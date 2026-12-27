import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanup, client, expectedId } from './cleanup.mjs';

const repo = { full_name: 'invidias-codem/ai-saas' };
const branch = 'feat/lattice-blog-seo';
const id = 'pr654-feat-lattice-blog-se';
const path = 'sites/genie-ai-1ca85/channels/';
const now = '2026-12-27T01:00:00Z';
const channel = { name: path + id, expireTime: '2026-12-31T01:00:00Z', updateTime: now };
const pull = { number: 654, state: 'closed', closed_at: now, base: { repo }, head: { repo, ref: branch } };
const apply = { apply: true, log() {} };
function fake(overrides = {}) {
  const deleted = [];
  return { deleted, list: async () => [channel], pull: async () => pull, read: async () => channel,
    remove: async key => { deleted.push(key); return true; }, ...overrides };
}

test('matches the channel ID in the #654 Firebase log', () => {
  assert.equal(expectedId(654, branch), id);
  assert.equal(expectedId(3, 'feature/a_b.c'), 'pr3-feature-a-b.c');
});
test('default is a dry run', async () => {
  const svc = fake();
  assert.equal((await cleanup(svc, { log() {} })).eligible, 1);
  assert.deepEqual(svc.deleted, []);
});
test('deletes an expiring, closed PR preview once even if repeated across pages', async () => {
  const svc = fake({ list: async () => [channel, channel] });
  assert.equal((await cleanup(svc, apply)).deleted, 1);
  assert.deepEqual(svc.deleted, [id]);
});
test('handles a project-qualified channel and past expiration', async () => {
  const old = { ...channel, name: 'projects/431710853984/' + channel.name, expireTime: '2025-01-01T00:00:00Z' };
  const svc = fake({ list: async () => [old], read: async () => old });
  assert.equal((await cleanup(svc, apply)).deleted, 1);
});
test('live, manual, wrong-site, permanent and malformed channels never reach the deletion path', async () => {
  const list = ['live', 'staging', 'pr654-wrong/name', 'pr0654-old'].map(key => ({ ...channel, name: path + key }));
  list.push({ ...channel, name: 'projects/42/' + channel.name }, { ...channel, expireTime: null },
    { ...channel, name: 'sites/unrelated/channels/' + id }, { ...channel, expireTime: 'invalid' });
  const svc = fake({ list: async () => list, pull: async () => assert.fail('unexpected lookup') });
  const result = await cleanup(svc, apply);
  assert.equal(result.skipped, list.length);
  assert.equal(result.failed, 0);
});
for (const [label, pr] of Object.entries({
  open: { ...pull, state: 'open' }, missing: null, fork: { ...pull, head: { ref: branch, repo: null } },
  renamed: { ...pull, head: { ref: 'other', repo } }, wrongNumber: { ...pull, number: 65 },
  wrongBase: { ...pull, base: { repo: { full_name: 'other/site' } } },
})) {
  test('preserves ' + label + ' PR', async () => {
    const svc = fake({ pull: async () => pr });
    assert.equal((await cleanup(svc, apply)).skipped, 1);
    assert.deepEqual(svc.deleted, []);
  });
}
test('a close event only processes the matching PR and rejects an invalid number', async () => {
  const svc = fake();
  await cleanup(svc, { ...apply, only: 65 });
  await assert.rejects(cleanup(svc, { ...apply, only: NaN }));
  assert.deepEqual(svc.deleted, []);
});
test('preserves newer previews and reopened PRs', async () => {
  let calls = 0;
  for (const svc of [fake({ read: async () => ({ ...channel, updateTime: 'later' }) }),
    fake({ pull: async () => ++calls === 1 ? pull : { ...pull, state: 'open' } })]) {
    assert.equal((await cleanup(svc, apply)).skipped, 1);
    assert.deepEqual(svc.deleted, []);
  }
});
test('failed verification reports an error and never deletes', async () => {
  const svc = fake({ pull: async () => { throw Error('unavailable'); } });
  assert.equal((await cleanup(svc, apply)).failed, 1);
  assert.deepEqual(svc.deleted, []);
});
test('lists every page first, separates tokens by origin and tolerates deletion races', async () => {
  const calls = [];
  const svc = client('hosting', 'github', async (url, opts) => {
    url = new URL(url);
    calls.push(opts.method + ' ' + url.pathname);
    assert.equal(opts.redirect, 'error');
    assert.equal(opts.headers.Authorization, 'Bearer ' + (url.host === 'api.github.com' ? 'github' : 'hosting'));
    if (url.pathname.endsWith('/channels')) {
      return Response.json(url.searchParams.has('pageToken') ? { channels: [channel] } :
        { channels: [{ name: path + 'live' }], nextPageToken: 'next' });
    }
    if (url.host === 'api.github.com') return Response.json(pull);
    if (opts.method === 'DELETE') return new Response(null, { status: 404 });
    return Response.json(channel);
  });
  assert.equal((await cleanup(svc, apply)).deleted, 0);
  assert.equal(calls.length, 6);
  assert.equal(calls.at(-1), 'DELETE /v1beta1/' + channel.name);
});
test('incomplete inventory aborts before writes', async () => {
  let requests = 0;
  const svc = client('hosting', 'github', async () =>
    ++requests === 1 ? Response.json({ channels: [channel], nextPageToken: 'more' }) : new Response(null, { status: 403 }));
  await assert.rejects(cleanup(svc, apply), /403/);
  assert.equal(requests, 2);
});
