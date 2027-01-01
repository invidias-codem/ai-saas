import { proposeGeneration } from '@/lib/ucol/routing/chatGeneration';
import { confirmProposal } from '@/components/weaver-genesis/deliverGeneration';
import { NvidiaNimProvider } from '@/lib/llm/providers/nvidiaNim';
jest.mock('@/lib/llm/providers/nvidiaNim', () => ({ NvidiaNimProvider: jest.fn() }));
jest.mock('@/lib/telemetry/opikExporter', () => ({ exportTaskTraceToOpik: jest.fn() }));
import { executeAdaptive } from '@/lib/ucol/routing/executeAdaptive';
import { planGeneration } from '@/lib/ucol/routing/adaptiveGeneration';
import { POST } from '@/app/api/weaver/conversation/route';
import { GET as start } from '@/app/[locale]/(dashboard)/(routes)/conversation/new/route';
import { weaverAccess } from '@/lib/conversations/weaver';
import { supabaseAdmin } from '@/lib/supabaseClient';
import { hasUnlimitedUsageAccess } from '@/lib/credits';
import { requireAuth, AuthenticationError } from '@/lib/security/apiAuth';
import { POST as image } from '@/app/api/image/route';
import { POST as video } from '@/app/api/video/route';
import { POST as music } from '@/app/api/music/route';
import { POST as chat } from '@/app/api/chat/route';
import { GET as code } from '@/app/api/code-builder/stream/route';

jest.mock('@/lib/trigger/weaverJobs', () => ({ enqueueFullBuild: jest.fn() }));
jest.mock('@/lib/ucol/routing/executeAdaptive', () => ({ executeAdaptive: jest.fn() }));
jest.mock('@/lib/credits', () => ({ hasUnlimitedUsageAccess: jest.fn() }));
jest.mock('@/lib/supabaseClient', () => ({ supabaseAdmin: { from: jest.fn() } }));
jest.mock('@/lib/security/apiAuth', () => ({
  requireAuth: jest.fn(), AuthenticationError: class extends Error {}, getClientIP: () => '127.0.0.1',
}));
jest.mock('@/lib/security/rateLimit', () => ({ limitApiEndpoint: async () => ({ success: true }) }));
jest.mock('@clerk/nextjs/server', () => ({ auth: async () => ({ userId: 'owner' }) }));
jest.mock('next/navigation', () => ({ redirect: (url: string) => { throw new Error(url); } }));
jest.mock('@/lib/workspaces/defaultWorkspace', () => ({ getDefaultWorkspace: jest.fn() }));
jest.mock('@/app/api/chat/route', () => ({ POST: jest.fn() }));
jest.mock('@/app/api/storage/sign/route', () => ({ POST: jest.fn() }));
jest.mock('@/app/api/analyze-upload/route', () => ({ POST: jest.fn() }));
jest.mock('@/app/api/approval/resume/route', () => ({ POST: jest.fn() }));
jest.mock('@/app/api/image/route', () => ({ POST: jest.fn() }));
jest.mock('@/app/api/video/route', () => ({ POST: jest.fn() }));
jest.mock('@/app/api/music/route', () => ({ POST: jest.fn() }));
jest.mock('@/app/api/code-builder/stream/route', () => ({ GET: jest.fn() }));

const id = '5c8377b6-114c-43a7-a755-47bd6e4cfdca';
const from = supabaseAdmin!.from as jest.Mock;
const plan = hasUnlimitedUsageAccess as jest.Mock;
function query(data: unknown, error: unknown = null) {
  const chain = () => jest.fn().mockReturnThis();
  return { data, error, select: chain(), eq: chain(), maybeSingle: chain(), order: chain(),
    limit: chain(), insert: chain(), update: chain(), single: chain(), upsert: chain() };
}
function request(operation: string, changes = {}) {
  return POST(new Request('https://local.test/api/weaver/conversation?mode=full', {
    method: 'POST', headers: { 'X-Weaver-Operation': operation }, body: JSON.stringify({ conversationId: id, ...changes }),
  }));
}
function open() {
  return start(new Request('https://local.test/en/conversation/new?surface=weaver&workspaceId=w'),
    { params: Promise.resolve({ locale: 'en' }) });
}
function owned() {
  const thread = query({ id, workspace_id: 'w' });
  const workspace = query({ id: 'w', name: 'Private' });
  from.mockReturnValueOnce(thread).mockReturnValueOnce(workspace).mockReturnValue(query(null));
  return { thread, workspace };
}

const originalEnv = process.env;
afterEach(() => { process.env = originalEnv; });
beforeEach(() => {
  process.env = { ...originalEnv, STRIPE_EXPERT_PRICE_ID: '', WEAVER_ADAPTIVE_GENERATION: 'false' };
  jest.resetAllMocks();
  (requireAuth as jest.Mock).mockResolvedValue({ userId: 'owner' });
  plan.mockResolvedValue(true);
});

test('no plan means no history query, transcript or new conversation', async () => {
  plan.mockResolvedValue(false);
  expect(await weaverAccess('owner')).toEqual({ kind: 'free' });
  await expect(open()).rejects.toThrow('/en/weaver/genesis#history');
  expect(from).not.toHaveBeenCalled();
});

test.each(['chat', 'attach', 'sign', 'approval', 'suggest', 'generate'])('deny forged or expired access on %s', async operation => {
  plan.mockResolvedValue(false);
  const result = await request(operation, { tier: 'enterprise', paid: true, userId: 'admin', confirmed: true });
  expect(result.status).toBe(403);
  expect(result.headers.get('X-Weaver-Access')).toBe('premium-required');
  expect(plan).toHaveBeenCalledWith('owner');
  expect(from).not.toHaveBeenCalled();
});

test('fail closed when auth or plan service is unavailable', async () => {
  (requireAuth as jest.Mock).mockRejectedValueOnce(new AuthenticationError());
  expect((await request('generate')).status).toBe(401);
  plan.mockRejectedValue(new Error('offline'));
  expect(await weaverAccess('owner')).toEqual({ kind: 'unavailable' });
  expect((await request('generate')).status).toBe(503);
  expect(from).not.toHaveBeenCalled();
});

test('metadata only, excluding foreign workspaces and private fields', async () => {
  from.mockReturnValueOnce(query([{ id: 'w', name: 'Work', secret: 'hidden' }]))
    .mockReturnValueOnce(query([{ id, title: 'Project', workspace_id: 'w', content: 'hidden' },
      { id: 'other', title: 'foreign', workspace_id: 'other' }]));
  expect(await weaverAccess('owner')).toEqual({ kind: 'premium', history: {
    workspaces: [{ id: 'w', name: 'Work' }], conversations: [{ id, title: 'Project', workspaceId: 'w' }],
  } });
});

test('an invalid workspace never falls back or creates a chat', async () => {
  from.mockReturnValueOnce(query(null));
  await expect(open()).rejects.toThrow('/en/weaver/genesis#history');
  expect(from).toHaveBeenCalledTimes(1);
});

test('thread and workspace must both belong to the caller, and plan is checked again on send', async () => {
  const { thread, workspace } = owned();
  (chat as jest.Mock).mockResolvedValue(new Response('ok'));
  expect((await request('chat')).status).toBe(200);
  for (const q of [thread, workspace]) expect(q.eq).toHaveBeenCalledWith('user_id', 'owner');
  expect(thread.eq).toHaveBeenCalledWith('is_archived', false);
  expect(thread.eq).toHaveBeenCalledWith('is_deleted', false);
  plan.mockResolvedValue(false);
  expect((await request('chat')).status).toBe(403);
  expect(chat).toHaveBeenCalledTimes(1);
});

test('reject unowned thread and missing confirmation before dispatch', async () => {
  from.mockReturnValueOnce(query({ id, workspace_id: 'w' })).mockReturnValueOnce(query(null));
  const task = { format: 'music', duration: '8', prompt: 'song' };
  expect((await request('generate', { confirmed: true, task })).status).toBe(404);
  owned();
  expect((await request('generate', { task })).status).toBe(400);
  expect(music).not.toHaveBeenCalled();
});

test.each(['meme', 'gif', 'video', 'music', 'image', 'code'])('one approved %s dispatch and no chat inference', async format => {
  owned();
  from.mockReturnValueOnce(query(null));
  const prompt = 'test project';
  const options = format === 'image' ? { model: 'sdxl', amount: '2', resolution: '3:4' }
    : format === 'code' ? { mode: 'fast' } : format === 'music' ? { duration: '15' }
    : { duration: '4', resolution: '720p', aspectRatio: '9:16' };
  const target = (format === 'code' ? code : format === 'image' ? image : format === 'music' ? music : video) as jest.Mock;
  target.mockResolvedValue(Response.json({ images: ['/api/image-proxy?url=one'], id: 'job' }));
  const result = await request('generate', { confirmed: true, task: { format, prompt, ...options } });
  expect(result.status).toBe(200);
  expect(target).toHaveBeenCalledTimes(1);
  expect(chat).not.toHaveBeenCalled();
  for (const handler of [code, video, music, image]) if (handler !== target) expect(handler).not.toHaveBeenCalled();
  const forwarded: Request = target.mock.calls[0][0];
  if (format === 'code') {
    expect(Object.fromEntries(new URL(forwarded.url).searchParams)).toEqual({ mode: 'fast', prompt });
  } else {
    expect(await forwarded.json()).toEqual(format === 'music' ? { prompt, duration: 15 } :
      format === 'gif' || format === 'meme' ? { format, prompt, resolution: '720p', aspectRatio: '9:16' } :
      { prompt, ...options });
    expect((await result.json()).saved).toBe(true);
  }
});

test('do not retry a provider after a transcript failure or lose a credit denial', async () => {
  const body = { confirmed: true, task: { format: 'music', duration: '8', prompt: 'gentle piano' } };
  owned();
  from.mockReturnValueOnce(query(null, 'failed'));
  (music as jest.Mock).mockResolvedValueOnce(Response.json({ id: 'job' })).mockResolvedValueOnce(new Response(null, { status: 402 }));
  expect(await (await request('generate', body)).json()).toMatchObject({ saved: false, media: { predictionId: 'job' } });
  expect(music).toHaveBeenCalledTimes(1);
  owned();
  expect((await request('generate', body)).status).toBe(402);
});

test('a new note creates one owned, profiled conversation and enters Weaver', async () => {
  const workspace = query({ id: 'w', default_operating_profile_id: 'p' });
  const conversation = query({ id });
  from.mockReturnValueOnce(workspace).mockReturnValueOnce(conversation).mockReturnValueOnce(query(null));
  await expect(open()).rejects.toThrow('/en/weaver/genesis/conversation/' + id);
  expect(workspace.eq).toHaveBeenCalledWith('user_id', 'owner');
  expect(conversation.insert).toHaveBeenCalledTimes(1);
  expect(conversation.insert).toHaveBeenCalledWith(expect.objectContaining({
    user_id: 'owner', workspace_id: 'w', operating_profile_id: 'p', title: 'New note',
  }));
});

test('new accounts resolve their workspace only on explicit note creation', async () => {
  const { getDefaultWorkspace } = await import('@/lib/workspaces/defaultWorkspace');
  (getDefaultWorkspace as jest.Mock).mockResolvedValue({ id: 'w', default_operating_profile_id: 'p' });
  from.mockReturnValueOnce(query({ id })).mockReturnValueOnce(query(null));
  await expect(start(new Request('https://local.test/es/conversation/new?surface=weaver'),
    { params: Promise.resolve({ locale: 'es' }) })).rejects.toThrow('/es/weaver/genesis/conversation/' + id);
  expect(getDefaultWorkspace).toHaveBeenCalledWith('owner');
});

test('legacy dashboard entry goes directly to localized Weaver without a database write', async () => {
  const { default: dashboard } = await import('@/app/[locale]/(dashboard)/(routes)/dashboard/page');
  await expect(dashboard({ params: Promise.resolve({ locale: 'fr' }) })).rejects.toThrow('/fr/weaver/genesis');
  expect(from).not.toHaveBeenCalled();
});

test('one authorized request binds upload context and reply style to this note', async () => {
  const { POST: analyze } = await import('@/app/api/analyze-upload/route');
  const { AuthorizedConversation } = await import('@/lib/ucol/routing/authorizedConversation');
  owned();
  const record = query(null);
  from.mockReturnValueOnce(record);
  (analyze as jest.Mock).mockResolvedValue(new Response('stream'));
  const res = await POST(new Request('https://local.test/api/weaver/conversation', {
    method: 'POST', headers: { 'X-Weaver-Operation': 'attach', 'X-Weaver-Style': 'Research' },
    body: JSON.stringify({ conversationId: id, workspaceId: 'foreign', userId: 'other', fileData: { name: 'a' } }),
  }));
  expect(await res.text()).toBe('stream');
  const delegated = (analyze as jest.Mock).mock.calls[0][0];
  expect(delegated).toBeInstanceOf(AuthorizedConversation);
  expect(delegated.scope).toMatchObject({ workspaceId: 'w', conversationId: id, owner: 'owner' });
  expect(delegated.style).toBe('Research');
  expect(chat).not.toHaveBeenCalled();
  expect(record.eq).toHaveBeenCalledWith('user_id', 'owner');
});

test('reject an unknown operation before any work', async () => {
  expect((await request('execute')).status).toBe(404);
  expect(from).not.toHaveBeenCalled();
  expect(chat).not.toHaveBeenCalled();
});

test('a first prompt labels only the owned note, respecting a concurrent rename', async () => {
  const { touchNote } = await import('@/lib/conversations/weaver');
  const record = query(null);
  from.mockReturnValueOnce(record);
  await touchNote('owner', { id, title: 'New note' }, '  Research   a topic ');
  expect(record.update).toHaveBeenCalledWith(expect.objectContaining({ title: 'Research a topic' }));
  expect(record.eq).toHaveBeenCalledWith('title', 'New note');
  expect(record.eq).toHaveBeenCalledWith('user_id', 'owner');
  expect(record.eq).toHaveBeenCalledWith('id', id);
});

test('adaptive media requires premium, ownership, a quote and explicit confirmation', async () => {
  process.env.WEAVER_ADAPTIVE_GENERATION = 'true';
  const task = { format: 'music', duration: '30', prompt: 'piano' } as const;
  const quote = planGeneration(task, { creditsPerDollar: 100, included: true }).quote;
  const body = { confirmed: true, requestId: id, task, quote };
  plan.mockResolvedValueOnce(false);
  expect((await request('generate', body)).status).toBe(403);
  from.mockReturnValueOnce(query(null));
  expect((await request('generate', body)).status).toBe(404);
  owned();
  expect((await request('generate', { task, confirmed: true })).status).toBe(400);
  owned();
  expect((await request('generate', { ...body, confirmed: false })).status).toBe(400);
  expect(executeAdaptive).not.toHaveBeenCalled();
  owned();
  (executeAdaptive as jest.Mock).mockResolvedValue(new Response('accepted'));
  expect((await request('generate', body)).status).toBe(200);
  expect(executeAdaptive).toHaveBeenCalledTimes(1);
  expect(executeAdaptive).toHaveBeenCalledWith(expect.any(Request), 'owner', { conversationId: id, ...body }, expect.any(String));
  expect(music).not.toHaveBeenCalled();
  expect(chat).not.toHaveBeenCalled();
});

test('a confirmed full build is scoped and queued, with no inline build on rejection', async () => {
  const { enqueueFullBuild } = await import('@/lib/trigger/weaverJobs');
  const queue = enqueueFullBuild as jest.Mock;
  const buildId = '2113d39a-8af5-4720-b282-f728d016267a';
  queue.mockResolvedValueOnce({ requestId: id, buildId }).mockResolvedValueOnce(null);
  const data = { confirmed: true, requestId: id, task: { format: 'code', mode: 'full', prompt: 'project' } };
  owned();
  const accepted = await request('generate', data);
  expect(accepted.status).toBe(202);
  expect(await accepted.json()).toEqual({ requestId: id, buildId });
  expect(queue).toHaveBeenCalledWith({ userId: 'owner', workspaceId: 'w', conversationId: id, requestId: id }, 'project');
  owned();
  expect((await request('generate', data)).status).toBe(503);
  expect(code).not.toHaveBeenCalled();
});

test('legacy GIF review forwards the photo only to the video handler and keeps a stable retry key', async () => {
  const image = 'data:image/jpeg;base64,/9j/2Q==';
  const task = { format: 'gif', prompt: 'waves', aspectRatio: '9:16', resolution: '480p', image };
  const handler = video as jest.Mock;
  handler.mockResolvedValue(Response.json({ id: 'job' }));
  owned();
  const response = await request('generate', { confirmed: true, requestId: id, task });
  expect(response.status).toBe(200);
  const forwarded = handler.mock.calls[0][0] as Request;
  expect(await forwarded.json()).toEqual(task);
  expect(forwarded.headers.get('idempotency-key')).toBe(`weaver:gif:${id}:${id}`);
  expect(await response.text()).not.toContain(image);
  expect(chat).not.toHaveBeenCalled();
});

test.each([
  ['Generate two 16:9 images of a sunset', image, { amount: '2', resolution: '16:9' }],
  ['Make a video meme about Monday', video, { format: 'meme', resolution: '480p' }],
  ['Create a horizontal 720p GIF of a wave', video, { format: 'gif', aspectRatio: '16:9' }],
  ['Generate a vertical 6-second video of a kite', video, { duration: '6', aspectRatio: '9:16' }],
  ['Compose a 15s piano track', music, { duration: 15 }],
  ['Build a calculator app', code, { mode: 'fast' }],
] as const)('composer request reaches exactly one existing handler for %s', async (input, target, fields) => {
  const proposal = proposeGeneration(input, null);
  if (proposal?.kind !== 'ready') throw new Error('No action');
  owned();
  (target as jest.Mock).mockResolvedValue(Response.json({ images: ['/api/image-proxy?url=one'], id: 'job' }));
  const response = await request('generate', confirmProposal(proposal, id, id));
  expect(response.status).toBe(200);
  const forwarded: Request = (target as jest.Mock).mock.calls[0][0];
  expect(target === code ? Object.fromEntries(new URL(forwarded.url).searchParams) : await forwarded.json())
    .toMatchObject(fields);
  for (const handler of [image, music, video, code, chat, NvidiaNimProvider])
    expect(handler).toHaveBeenCalledTimes(handler === target ? 1 : 0);
});

test('a model can only suggest a format for an owned, unresolved prompt', async () => {
  const prompt = 'Create a watercolor of the coast';
  const chatWithTools = jest.fn();
  (NvidiaNimProvider as jest.Mock).mockImplementation(() => ({ chatWithTools }));
  from.mockReturnValue(query(null));
  expect((await request('suggest', { prompt })).status).toBe(404);
  for (const input of [{ prompt, confirmed: true }, { prompt: 'Generate a GIF of a cat' }, { prompt: 'Hello' }]) {
    owned();
    expect((await request('suggest', input)).status).toBe(400);
  }
  expect(chatWithTools).not.toHaveBeenCalled();
  const tool = (args: object) => ({ function: { name: 'suggest_generation', arguments: JSON.stringify(args) } });
  for (const calls of [[tool({ format: 'image' })], [tool({ format: 'image', amount: '4' })],
    [tool({ format: 'unknown' })], [tool({ format: 'code' }), tool({ format: 'image' })], []]) {
    owned();
    chatWithTools.mockResolvedValueOnce({ toolCalls: calls });
    const response = await request('suggest', { prompt });
    expect(await response.json()).toEqual({ format: chatWithTools.mock.calls.length === 1 ? 'image' : null });
  }
  owned();
  chatWithTools.mockRejectedValueOnce(new Error('timeout'));
  expect(await (await request('suggest', { prompt })).json()).toEqual({ format: null });
  for (const handler of [image, music, video, code, chat]) expect(handler).not.toHaveBeenCalled();
});

test.each(['true', 'false'])('a confirmed HTML request is contained under adaptive=%s', async value => {
  process.env.WEAVER_ADAPTIVE_GENERATION = value;
  process.env.WVR_HTML_GENERATION_ENABLED = 'true';
  owned();
  const response = await request('generate', { confirmed: true, task: { format: 'html', prompt: 'gig generator' } });
  expect(response.status).toBe(503);
  expect(response.headers.get('Cache-Control')).toBe('private, no-store');
  for (const handler of [code, image, video, music, executeAdaptive, chat]) expect(handler).not.toHaveBeenCalled();
});
