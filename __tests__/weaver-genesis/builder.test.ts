import { POST } from '@/app/api/code-builder/build/route';
import { GET } from '@/app/api/code-builder/stream/route';
import { hasUnlimitedUsageAccess } from '@/lib/credits';
import { createBuild } from '@/lib/code-builder/buildStore';
import { dispatchCodeBuilderToTrigger } from '@/lib/trigger/dispatch';
import { ContextRouter } from '@/lib/ucol/contextRouter';

jest.mock("@/lib/supabaseClient", () => ({ supabaseAdmin: null }));
jest.mock('@/lib/credits', () => ({ hasUnlimitedUsageAccess: jest.fn() }));
jest.mock('@/lib/security/apiAuth', () => ({
  requireAuth: async () => ({ userId: 'owner' }), handleAuthError: () => null, getClientIP: () => '127.0.0.1',
}));
jest.mock('@/lib/security/rateLimit', () => ({ limitApiEndpoint: async () => ({ success: true }) }));
jest.mock('@/lib/ucol/contextRouter', () => ({ ContextRouter: jest.fn() }));
jest.mock('@/lib/userProviderKeys', () => ({ getUserProviderApiKeys: jest.fn() }));
jest.mock('@/lib/code-builder/buildStore', () => ({ createBuild: jest.fn(), markBuildRunning: jest.fn() }));
jest.mock('@/lib/trigger/dispatch', () => ({ dispatchCodeBuilderToTrigger: jest.fn() }));

const plan = hasUnlimitedUsageAccess as jest.Mock;
const build = (mode?: string) => POST(new Request('https://local.test/api/code-builder/build',
  { method: 'POST', body: JSON.stringify({ prompt: 'make a planner', mode }) }));

beforeEach(() => {
  jest.resetAllMocks();
  plan.mockResolvedValue(false);
  (dispatchCodeBuilderToTrigger as jest.Mock).mockResolvedValue('run');
});

test.each(['full', undefined])('direct builder requests gate mode %s before work starts', async mode => {
  const url = 'https://local.test/api/code-builder/stream?prompt=app' + (mode ? '&mode=' + mode : '');
  expect((await GET(new Request(url))).status).toBe(403);
  expect((await build(mode)).status).toBe(403);
  expect(plan).toHaveBeenCalledWith('owner');
  expect(ContextRouter).not.toHaveBeenCalled();
  expect(createBuild).not.toHaveBeenCalled();
  expect(dispatchCodeBuilderToTrigger).not.toHaveBeenCalled();
});

test('Fast stays available and an active subscriber can request Full', async () => {
  expect((await build('fast')).status).toBe(200);
  expect(plan).not.toHaveBeenCalled();
  plan.mockResolvedValue(true);
  expect((await build('full')).status).toBe(200);
  expect(dispatchCodeBuilderToTrigger).toHaveBeenCalledTimes(2);
});
