import { appendFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const repo = 'invidias-codem/ai-saas';
const site = 'genie-ai-1ca85';
const api = 'https://firebasehosting.googleapis.com/v1beta1/sites/' + site + '/channels';
const github = 'https://api.github.com/repos/' + repo + '/pulls/';
const resource = /^(?:projects\/(?:431710853984|genie-ai-1ca85)\/)?sites\/genie-ai-1ca85\/channels\/(pr([1-9][0-9]{0,8})-[a-zA-Z0-9.-]{1,20})$/;

// action-hosting-deploy@500ac625 uses the first 20 JS characters of head.ref.
// firebase-tools then converts underscores (including escaped slashes) to dashes.
export function expectedId(number, branch) {
  return 'pr' + number + '-' + branch.slice(0, 20).replace(/[^a-zA-Z0-9.-]/g, '-');
}

function matches(pr, number, id) {
  return pr?.number === number && pr.state === 'closed' && !!pr.closed_at &&
    pr.base?.repo?.full_name === repo && pr.head?.repo?.full_name === repo &&
    typeof pr.head.ref === 'string' && expectedId(number, pr.head.ref) === id;
}

export function client(token, ghToken, send = fetch) {
  if (!token || !ghToken) throw new Error('Missing Hosting or GitHub authorization');
  async function request(url, key, method = 'GET', allowMissing = false) {
    const res = await send(url, { method, redirect: 'error', signal: AbortSignal.timeout(20000),
      headers: { Authorization: 'Bearer ' + key, Accept: 'application/json' } });
    if (allowMissing && res.status === 404) return null;
    if (!res.ok) throw new Error(new URL(url).host + ' ' + method + ' HTTP ' + res.status);
    return method === 'DELETE' ? true : res.json();
  }
  return {
    async list() {
      const all = [];
      const seen = new Set();
      let page = '';
      do {
        const url = new URL(api);
        url.searchParams.set('pageSize', '100');
        if (page) url.searchParams.set('pageToken', page);
        const data = await request(url, token);
        if (!Array.isArray(data.channels ?? [])) throw new Error('Invalid channel list');
        all.push(...(data.channels ?? []));
        page = data.nextPageToken;
        if (page && (typeof page !== 'string' || seen.has(page))) throw new Error('Invalid pagination');
        seen.add(page);
      } while (page);
      return all;
    },
    pull: number => request(github + number, ghToken, 'GET', true),
    read: id => request(api + '/' + id, token, 'GET', true),
    remove: id => request(api + '/' + id, token, 'DELETE', true),
  };
}

export async function cleanup(service, { apply = false, only = null, log = console.log } = {}) {
  if (only !== null && (!Number.isSafeInteger(only) || only <= 0)) throw new Error('Invalid PR filter');
  const channels = await service.list(); // Finish pagination before making changes.
  const stats = { listed: channels.length, eligible: 0, deleted: 0, skipped: 0, failed: 0 };
  const seen = new Set();
  for (const channel of channels) {
    const match = resource.exec(channel.name);
    if (!match || seen.has(match[1]) || !Number.isFinite(Date.parse(channel.expireTime))) {
      stats.skipped++;
      continue;
    }
    const [, id, digits] = match;
    const number = Number(digits);
    seen.add(id);
    if (only !== null && only !== number) { stats.skipped++; continue; }
    try {
      if (!matches(await service.pull(number), number, id)) { stats.skipped++; continue; }
      stats.eligible++;
      if (!apply) { log('Would delete ' + id); continue; }
      // Recheck for a new release, changed expiration or reopened PR before deletion.
      const current = await service.read(id);
      if (!current || current.name !== channel.name || current.updateTime !== channel.updateTime ||
          current.expireTime !== channel.expireTime || current.release?.name !== channel.release?.name ||
          !matches(await service.pull(number), number, id)) {
        stats.skipped++;
        log('Skipped changed or missing ' + id);
        continue;
      }
      if (await service.remove(id)) { stats.deleted++; log('Deleted ' + id); }
      else { stats.skipped++; log('Already gone ' + id); }
    } catch (error) {
      stats.failed++;
      log('Failed ' + id + ' ' + error.message);
    }
  }
  return stats;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { HOSTING_TOKEN, GH_TOKEN, CLOSED_PR, GITHUB_STEP_SUMMARY } = process.env;
  const apply = process.argv[2] === '--apply';
  const report = message => {
    console.log(message);
    if (GITHUB_STEP_SUMMARY) appendFileSync(GITHUB_STEP_SUMMARY, message + '\n\n');
  };
  report('Firebase Hosting · ' + site + (apply ? ' · apply' : ' · dry run'));
  const result = await cleanup(client(HOSTING_TOKEN, GH_TOKEN), {
    apply, only: CLOSED_PR ? Number(CLOSED_PR) : null, log: report,
  });
  report(JSON.stringify(result));
  if (result.failed) process.exitCode = 1;
}
