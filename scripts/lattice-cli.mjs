#!/usr/bin/env node
'use strict';
import https from 'node:https';
import http from 'node:http';

function printHelpAndExit() {
  console.log(`usage:
  node scripts/lattice-cli.mjs resume <conversation-id> <run-id> [event-sequence]
  node scripts/lattice-cli.mjs doctor
`);
  process.exit(0);
}

function requireEnv(name) {
  const value = process.env[name];
  if (!value) {
    console.error(`missing env var: ${name}`);
    process.exit(1);
  }
  return value;
}

function parseCliEnv() {
  const LATTICE_API_URL = requireEnv('LATTICE_API_URL');
  const authHeader = process.env.LATTICE_CLI_TOKEN || process.env.LATTICE_TOKEN || '';
  const bypassSecret = process.env.LATTICE_BYPASS_SECRET || '';
  const trimmed = LATTICE_API_URL.replace(/\/$/, '');
  const url = new URL(trimmed);
  const isHttps = url.protocol === 'https:';
  const headers = {};
  if (bypassSecret) {
    headers['x-vercel-protection-bypass'] = bypassSecret;
    headers['x-vercel-set-bypass-cookie'] = 'true';
  }
  return {
    host: url.hostname,
    port: url.port || (isHttps ? '443' : '80'),
    protocol: isHttps ? 'https' : 'http',
    apiBase: `${isHttps ? 'https' : 'http'}://${url.host}${url.pathname ? url.pathname : ''}`,
    authHeader,
    bypassSecret,
    headers,
  };
}

function makeHttpRequest({ host, port, protocol, pathname, method, headers = {}, payload }) {
  const mod = protocol === 'https' ? https : http;
  const options = {
    host,
    port: Number(port),
    path: pathname,
    method,
    headers: {
      'Content-Type': 'application/json',
      Accept: 'text/event-stream',
      ...headers,
    },
  };

  return new Promise((resolve, reject) => {
    const req = mod.request(options, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => {
        const raw = Buffer.concat(chunks).toString('utf8');
        resolve({ status: res.statusCode, raw });
      });
    });
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

async function runDoctor() {
  const env = parseCliEnv();

  const health = await makeHttpRequest({
    ...env,
    pathname: "/api/health",
    method: "GET",
    headers: env.headers,
    payload: null,
  });
  console.log(`health: ${health.status}`);
  // Only surface a bounded slice of the raw response; never log secrets.
  console.log(health.raw.slice(0, 200));
  if (env.bypassSecret) {
    console.log("vercel-bypass=enabled");
  }
}

async function resume([conversationId, runId, cursor = '0']) {
  const env = parseCliEnv();
  if (!env.authHeader || !conversationId || !runId || !/^(0|[1-9][0-9]*)$/.test(cursor)) {
    throw new Error('Use an account-scoped CLI key and supply conversation ID, run ID and optional event sequence.');
  }
  const url = new URL('/api/cli/stream', env.apiBase);
  if (url.protocol !== 'https:') throw new Error('CLI history requires HTTPS.');
  url.search = new URLSearchParams({ conversation_id: conversationId, run_id: runId, last_event_id: cursor });
  const response = await fetch(url, {
    headers: { ...env.headers, Authorization: `Bearer ${env.authHeader}`, Accept: 'text/event-stream' },
    redirect: 'error', signal: AbortSignal.timeout(30000),
  });
  if (!response.ok || !response.headers.get('content-type')?.startsWith('text/event-stream')) {
    throw new Error(`Run history unavailable (${response.status})`);
  }
  // Bounded status snapshot. Reissuing resume uses the returned cursor.
  process.stdout.write(await response.text());
}

async function main() {
  const args = process.argv.slice(2);
  if (!args.length) {
    printHelpAndExit();
  }
  const sub = args[0];
  const rest = args.slice(1);

  if (sub === 'doctor') {
    await runDoctor();
    return;
  }

  if (sub === 'resume') return resume(rest);
  if (sub === 'prompt') throw new Error('CLI execution is unavailable pending authorized admission.');

  console.error(`unknown command: ${sub}`);
  printHelpAndExit();
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
