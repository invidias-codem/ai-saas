import { GET } from '@/app/api/cli/stream/route';
import { auth } from '@clerk/nextjs/server';
import { supabaseAdmin } from '@/lib/supabaseClient';
import { findOwnedWeaverThread } from '@/lib/conversations/weaver';
import { env } from '@/lib/env';

jest.mock('@clerk/nextjs/server', () => ({ auth: jest.fn() }));
jest.mock('@/lib/env', () => ({ env: {} }));
jest.mock('@/lib/security/apiAuth', () => ({ getClientIP: () => '127.0.0.1' }));
jest.mock('@/lib/security/creationPlan', () => ({ requireCreationPlan: jest.fn(), PlanAuthorizationError: class extends Error {} }));
jest.mock('@/lib/security/rateLimit', () => ({ limitApiEndpoint: async () => ({ success: true }) }));
jest.mock('@/lib/conversations/weaver', () => ({ findOwnedWeaverThread: jest.fn() }));
jest.mock('@/lib/supabaseClient', () => ({ supabaseAdmin: { from: jest.fn() } }));

const id = '11111111-3333-4333-8333-111111111111';
const run = '22222222-3333-4333-8333-222222222222';
const key = { isAuthenticated: true, userId: 'owner', orgId: null, scopes: ['cli:read'] };
const call = (extra = '') => GET(new Request('https://example.test/api/cli/stream?conversation_id=' + id +
  '&run_id=' + run + extra, { headers: { authorization: 'Bearer fixture' } }));
const db = {
  select: jest.fn().mockReturnThis(), eq: jest.fn().mockReturnThis(), gt: jest.fn().mockReturnThis(),
  lte: jest.fn().mockReturnThis(), order: jest.fn().mockReturnThis(), limit: jest.fn(), maybeSingle: jest.fn(),
};

beforeEach(() => {
  jest.clearAllMocks();
  Object.assign(env, { ENABLE_CONVERSATION_CONTINUITY: 'true', ENABLE_CLI_RUN_READ: 'true' });
  (auth as unknown as jest.Mock).mockResolvedValue(key);
  (findOwnedWeaverThread as jest.Mock).mockResolvedValue({ workspace: { id: 'space' } });
  (supabaseAdmin!.from as jest.Mock).mockReturnValue(db);
  db.maybeSingle.mockResolvedValue({ data: { status: 'completed', last_event_sequence: 2 } });
  db.limit.mockResolvedValue({ data: [{ event_sequence: 2, event_kind: 'completed', payload: 'private' }] });
});

it('rejects shared, org, missing-scope and disabled requests before lookup', async () => {
  (auth as unknown as jest.Mock).mockResolvedValueOnce({ isAuthenticated: false })
    .mockResolvedValueOnce({ ...key, orgId: 'org' }).mockResolvedValueOnce({ ...key, scopes: [] });
  for (const status of [401, 401, 403]) expect((await call()).status).toBe(status);
  Object.assign(env, { ENABLE_CLI_RUN_READ: undefined });
  expect((await call()).status).toBe(503);
  expect(supabaseAdmin!.from).not.toHaveBeenCalled();
});

it.each(['&prompt=new', '&trace_id=old', '&user_id=b', '&last_event_id=-1', '&last_event_id=' + id, '&run_id=' + run])(
  'refuses ambiguous or legacy inputs %s', async extra => {
    expect((await call(extra)).status).toBe(400);
    expect(supabaseAdmin!.from).not.toHaveBeenCalled();
  });

it('does not leak a run across accounts or workspaces', async () => {
  (auth as unknown as jest.Mock).mockResolvedValueOnce({ ...key, userId: 'b' });
  (findOwnedWeaverThread as jest.Mock).mockResolvedValueOnce(null);
  expect((await call()).status).toBe(404);
  expect(findOwnedWeaverThread).toHaveBeenCalledWith('b', id);
  db.maybeSingle.mockResolvedValueOnce({ data: null });
  expect((await call()).status).toBe(404);
  expect(db.limit).not.toHaveBeenCalled();
});

it('returns closed, bounded status for the exact owner, run, conversation and cursor', async () => {
  const response = await call('&last_event_id=1');
  expect(response.status).toBe(200);
  const body = await response.text();
  expect(body).toContain('id: 2\nevent: progress');
  expect(body).toContain('"more":false');
  expect(body).not.toContain('private');
  for (const pair of [['user_id','owner'],['workspace_id','space'],['conversation_id',id],['id',run],['run_id',run]]) {
    expect(db.eq).toHaveBeenCalledWith(...pair);
  }
  expect(db.gt).toHaveBeenCalledWith('event_sequence', 1);
});

it('rejects skipped or future cursors and persistence outages', async () => {
  expect((await call()).status).toBe(409);
  expect((await call('&last_event_id=3')).status).toBe(409);
  db.limit.mockResolvedValueOnce({ error: {} });
  expect((await call('&last_event_id=1')).status).toBe(503);
});
