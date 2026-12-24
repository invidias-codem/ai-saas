import { createHmac, createHash } from 'node:crypto';
import { NextRequest } from 'next/server';
import { env } from '@/lib/env';
import { POST as github } from '@/app/api/webhooks/github/route';
import { POST as archive } from '@/app/api/documents/worker/route';
import { POST as audit } from '@/app/api/documents/audit-worker/route';
import { supabaseAdmin } from '@/lib/supabaseClient';
import { inngest } from '@/lib/inngest/client';
import proxy from '@/proxy';

jest.mock('@clerk/nextjs/server', () => ({
  createRouteMatcher: jest.requireActual('@clerk/nextjs/server').createRouteMatcher,
  clerkMiddleware: (callback: unknown) => callback,
}));
jest.mock('next-intl/middleware', () => ({ __esModule: true, default: () => jest.fn() }));
jest.mock('@/lib/documents/compressor', () => ({}));
jest.mock('@/lib/world-model/delta/DeltaEngine', () => ({}));
jest.mock('@/lib/documents/chunkDocument', () => ({}));
jest.mock('@/lib/supabaseClient', () => ({ supabaseAdmin: { from: jest.fn() } }));
jest.mock('@/lib/inngest/client', () => ({ inngest: { send: jest.fn() } }));

const base = 'https://example.test';
const key = 'fixture-only-secret-32-characters-long';
const auth = jest.fn(async () => ({ userId: null }));
const route = proxy as unknown as (a: typeof auth, req: NextRequest) => Promise<Response>;
const submit = (path: string, body: string, headers: Record<string, string>) =>
  new NextRequest(base + path, { method: 'POST', headers, body });
const gh = '/api/webhooks/github';
const worker = '/api/documents/worker';
const mac = (body: string) => 'sha256=' + createHmac('sha256', key).update(body).digest('hex');
const settings = {
  ENABLE_GITHUB_PUSH_INGRESS: 'true', GITHUB_APP_WEBHOOK_SECRET: key, INNGEST_EVENT_KEY: key,
  ENABLE_DOCUMENT_ARCHIVAL_INGRESS: 'true', QSTASH_CURRENT_SIGNING_KEY: key,
  ENABLE_INNGEST_INGRESS: 'true', INNGEST_SIGNING_KEY: key, NEXT_PUBLIC_APP_URL: base,
};
beforeEach(() => {
  jest.resetAllMocks();
  auth.mockResolvedValue({ userId: null });
  Object.assign(env, settings);
});

it('delegates real signed GitHub bytes, gives redelivery a stable ID and denies changed bytes', async () => {
  const body = JSON.stringify({ repository: { full_name: 'org/repo' }, installation: { id: 7 }, after: 'abc' });
  const headers = { 'x-hub-signature-256': mac(body), 'x-github-event': 'push' };
  const db = { select: () => db, eq: () => db, single: () => ({ data: { user_id: 'owner' } }), upsert: jest.fn() };
  (supabaseAdmin!.from as jest.Mock).mockReturnValue(db);
  for (let i = 0; i < 2; i++) {
    const req = submit(gh, body, headers);
    expect((await route(auth, req)).headers.get('x-middleware-next')).toBe('1');
    expect((await github(req)).status).toBe(200);
  }
  const calls = (inngest.send as jest.Mock).mock.calls;
  expect(calls[0][0].id).toMatch(/^github-push-/);
  expect(calls[0][0].id).toEqual(calls[1][0].id);
  expect((await github(submit(gh, body + ' ', headers))).status).toBe(401);
  expect(inngest.send).toHaveBeenCalledTimes(2);
  expect(auth).not.toHaveBeenCalled();
});

it.each([gh + '/admin', worker + '-other', '/api/documents/audit-worker', '/api/webhooks/paypal',
  '/api/webhooks/clerk', '/api/integrations/zapier/webhooks'])('keeps %s protected', async path => {
  expect((await route(auth, submit(path, '{}', { 'x-hub-signature-256': mac('{}'), 'upstash-signature': key }))).status).toBe(401);
});

it('keeps absent keys, unsigned, disabled and wrong-method ingress behind Clerk', async () => {
  const headers = { 'x-hub-signature-256': mac('{}') };
  expect((await route(auth, new NextRequest(base + gh, { headers }))).status).toBe(401);
  expect((await route(auth, submit(gh, '{}', {}))).status).toBe(401);
  Object.assign(env, { ENABLE_GITHUB_PUSH_INGRESS: undefined });
  expect((await route(auth, submit(gh, '{}', headers))).status).toBe(401);
  Object.assign(env, { ...settings, GITHUB_APP_WEBHOOK_SECRET: undefined, QSTASH_CURRENT_SIGNING_KEY: undefined });
  expect((await route(auth, submit(gh, '{}', headers))).status).toBe(401);
  for (const run of [archive, audit]) expect((await run(submit(worker, '{}', {}))).status).toBe(503);
  expect(supabaseAdmin!.from).not.toHaveBeenCalled();
});

it.each(['GET', 'PUT', 'POST'])('delegates exact Inngest %s only to SDK', async method => {
  const req = new NextRequest(base + '/api/inngest', { method, headers: { 'x-inngest-signature': key } });
  expect((await route(auth, req)).headers.get('x-middleware-next')).toBe('1');
  expect((await route(auth, submit('/api/inngest', '{}', {}))).status).toBe(401);
});

it('uses the QStash verifier with a signed URL, exact body and terminal archive replay', async () => {
  const body = JSON.stringify({ documentId: '12345678-abcd-4567-89ab-123456789abc' });
  const encode = (data: object) => Buffer.from(JSON.stringify(data)).toString('base64url');
  const signingInput = encode({ alg: 'HS256' }) + '.' + encode({
    iss: 'Upstash', sub: base + worker, exp: Math.floor(Date.now()/1000) + 60,
    body: createHash('sha256').update(body).digest('base64url'),
  });
  const headers = { 'upstash-signature': signingInput + '.' + createHmac('sha256', key).update(signingInput).digest('base64url') };
  expect((await archive(submit(worker, body + ' ', headers))).status).toBe(401);
  expect((await audit(submit('/api/documents/audit-worker', body, headers))).status).toBe(401);
  expect(supabaseAdmin!.from).not.toHaveBeenCalled();
  const db = { select: () => db, eq: () => db, single: () => ({ data: { storage_state: 'COLD' } }) };
  (supabaseAdmin!.from as jest.Mock).mockReturnValue(db);
  const req = submit(worker, body, headers);
  expect((await route(auth, req)).headers.get('x-middleware-next')).toBe('1');
  expect((await archive(req)).status).toBe(200);
});
