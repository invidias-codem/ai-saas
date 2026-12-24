import { POST as dispatch } from '@/app/api/weaver/dispatch/route';
import { POST as retry } from '@/app/api/weaver/retry/route';
import { requireAuth, AuthenticationError } from '@/lib/security/apiAuth';
import { requireCreationPlan, PlanAuthorizationError } from '@/lib/security/creationPlan';
import { limitApiEndpoint } from '@/lib/security/rateLimit';
import { getWorkspaceAccess } from '@/lib/security/workspaceAccess';
import { createStateKV } from '@/lib/state/kv';

jest.mock('@/lib/security/apiAuth', () => ({
  requireAuth: jest.fn(), getClientIP: () => '127.0.0.1',
  AuthenticationError: class extends Error {}, AuthorizationError: class extends Error {},
}));
jest.mock('@/lib/security/rateLimit', () => ({ limitApiEndpoint: jest.fn() }));
jest.mock('@/lib/security/creationPlan', () => ({
  requireCreationPlan: jest.fn(), PlanAuthorizationError: class extends Error {},
}));
jest.mock('@/lib/security/workspaceAccess', () => ({ getWorkspaceAccess: jest.fn() }));
jest.mock('@/lib/state/kv', () => ({ createStateKV: jest.fn() }));

const workspaceId = '832a5ad7-ac85-496e-a09b-905a923a429b';
const owner = { userId: 'a', workspaceId, role: 'owner' };
describe.each([['dispatch', dispatch], ['retry', retry]] as const)('%s', (_, post) => {
  const call = async (workspace: string | null = workspaceId) => (await post(new Request('https://test.invalid', {
    method: 'POST', headers: { authorization: 'Bearer obsolete' },
    body: JSON.stringify({ userId: 'b', workspaceId: workspace, interceptNonce: workspaceId }),
  }))).status;
  beforeEach(() => {
    jest.resetAllMocks();
    (limitApiEndpoint as jest.Mock).mockResolvedValue({ success: true });
    jest.mocked(requireAuth).mockResolvedValue({ userId: 'a' });
    (getWorkspaceAccess as jest.Mock).mockResolvedValue(owner);
  });
  afterEach(() => expect(createStateKV).not.toHaveBeenCalled());
  it('limits IP and user before checking the plan', async () => {
    (limitApiEndpoint as jest.Mock).mockResolvedValueOnce({ success: false });
    expect(await call()).toBe(429);
    expect(requireAuth).not.toHaveBeenCalled();
    (limitApiEndpoint as jest.Mock).mockResolvedValueOnce({ success: true }).mockResolvedValueOnce({ success: false });
    expect(await call()).toBe(429);
    expect(requireCreationPlan).not.toHaveBeenCalled();
  });
  it('requires an authenticated Premium identity and fails closed on outage', async () => {
    jest.mocked(requireAuth).mockRejectedValueOnce(new AuthenticationError());
    expect(await call()).toBe(401);
    jest.mocked(requireCreationPlan).mockRejectedValueOnce(new PlanAuthorizationError()).mockRejectedValueOnce(new Error());
    expect(await call()).toBe(403);
    expect(await call()).toBe(503);
    expect(getWorkspaceAccess).not.toHaveBeenCalled();
  });
  it('rejects absent, foreign, revoked and read-only scope', async () => {
    expect(await call(null)).toBe(400);
    for (const access of [null, { ...owner, userId: 'b' }, { ...owner, role: 'viewer' }]) {
      (getWorkspaceAccess as jest.Mock).mockResolvedValueOnce(access);
      expect(await call()).toBe(403);
      expect(getWorkspaceAccess).toHaveBeenCalledWith('a', workspaceId);
    }
  });
  it('does not treat membership or repeated nonces as execution approval', async () => {
    expect(await call()).toBe(503);
    expect(await call()).toBe(503);
  });
});
