import { NextResponse } from 'next/server';
import { POST } from '@/app/api/code/route';
import { isolatedRunner } from '@/lib/execution/isolatedRunner';
import { durableEngine } from '@/lib/ucol/runtime/durableEngine';
import { setupUcolSession } from '@/lib/ucol/sessionHandler';
import { runRuntimeBridge } from '@/lib/ucol/runtimeBridge';

jest.mock('@/lib/execution/isolatedRunner', () => ({ isolatedRunner: { execute: jest.fn() } }));
jest.mock('@/lib/ucol/runtime/durableEngine', () => ({ durableEngine: { startWorkflow: jest.fn() } }));
jest.mock('@/lib/ucol/sessionHandler', () => ({ setupUcolSession: jest.fn() }));
jest.mock('@/lib/ucol/runtimeBridge', () => ({ runRuntimeBridge: jest.fn() }));
jest.mock('@/lib/llm/codeEngine', () => ({ runCodeEngine: jest.fn() }));
jest.mock('@/lib/llm/codeModels', () => ({ CODE_MODELS: { fast: {} } }));
jest.mock('@/lib/supabaseClient', () => ({ supabaseAdmin: null }));

function submit(body: unknown) {
  return POST(new Request('https://local.test/api/code', {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-lattice-bypass': 'fixture' },
    body: JSON.stringify(body),
  }));
}

beforeEach(() => jest.resetAllMocks());
afterEach(() => {
  jest.restoreAllMocks();
  expect(isolatedRunner.execute).not.toHaveBeenCalled();
  expect(durableEngine.startWorkflow).not.toHaveBeenCalled();
});

it.each(['production', 'development'] as const)('rejects direct and mixed requests in %s', async mode => {
  jest.replaceProperty(process, 'env', { ...process.env, NODE_ENV: mode, LATTICE_CODE_BYPASS_TOKEN: 'fixture' });
  for (const payload of [{ code: 'fixture' }, { code: 'fixture', workflow: true },
    { workflow: true }, { code: null, currentUserPrompt: 'question', workspaceId: 'other' }]) {
    expect((await submit(payload)).status).toBe(403);
  }
  expect(setupUcolSession).not.toHaveBeenCalled();
  expect(runRuntimeBridge).not.toHaveBeenCalled();
});

it.each([401, 403, 429])('propagates the UCOL refusal %i without generation', async status => {
  jest.mocked(setupUcolSession).mockResolvedValue({ errorResponse: new NextResponse(null, { status }) });
  expect((await submit({ currentUserPrompt: 'question' })).status).toBe(status);
  expect(runRuntimeBridge).not.toHaveBeenCalled();
});

it('sends generation through the strict UCOL session exactly once', async () => {
  const body = { currentUserPrompt: 'explain a loop', workspaceId: 'owned' };
  const session = { user: { userId: 'owner' }, body };
  jest.mocked(setupUcolSession).mockResolvedValue(session);
  jest.mocked(runRuntimeBridge).mockResolvedValue(NextResponse.json({ text: 'answer' }));
  expect(await (await submit(body)).json()).toEqual({ text: 'answer' });
  expect(setupUcolSession).toHaveBeenCalledWith(expect.objectContaining({ strictValidation: true, requestBody: body }));
  expect(runRuntimeBridge).toHaveBeenCalledTimes(1);
  expect(runRuntimeBridge).toHaveBeenCalledWith(expect.objectContaining({ session, surface: 'code', body }));
});

it('maps a missing session to 401 even without middleware', async () => {
  const { AuthenticationError } = await import('@/lib/security/apiAuth');
  jest.mocked(setupUcolSession).mockRejectedValue(new AuthenticationError());
  expect((await submit({ currentUserPrompt: 'question' })).status).toBe(401);
  expect(runRuntimeBridge).not.toHaveBeenCalled();
});
