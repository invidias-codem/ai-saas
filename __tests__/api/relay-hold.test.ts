import { GET as poll } from '@/app/api/relay/poll/route';
import { POST as intent } from '@/app/api/relay/intent/route';
import { POST as result } from '@/app/api/relay/result/route';
import { RelayPoller } from '@/relay-client/src/poller';
import { CommandExecutor } from '@/relay-client/src/executor';
import { requireAuth, AuthenticationError } from '@/lib/security/apiAuth';
import { supabaseAdmin } from '@/lib/supabaseClient';

jest.mock('@/lib/supabaseClient', () => ({ supabaseAdmin: { from: jest.fn() } }));
jest.mock('@/lib/security/apiAuth', () => ({
  ...jest.requireActual('@/lib/security/apiAuth'), requireAuth: jest.fn(),
}));
jest.mock('@/lib/security/rateLimit', () => ({ limitApiEndpoint: async () => ({ success: true }) }));
jest.mock('@/relay-client/src/executor', () => ({ CommandExecutor: jest.fn() }));

it('never schedules a command or creates an executor on duplicate start, stop and reconnect', () => {
  jest.useFakeTimers();
  const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
  try {
    const client = new RelayPoller('https://example.test', 'a', 'device');
    client.start();
    client.start();
    client.stop();
    client.start();
    expect(jest.getTimerCount()).toBe(0);
    expect(CommandExecutor).not.toHaveBeenCalled();
  } finally {
    warn.mockRestore();
    jest.useRealTimers();
  }
});

it.each([['poll', poll], ['intent', intent], ['result', result]] as const)(
  '%s denies missing identity, concurrent delivery and unverified approvals', async (name, run) => {
    const request = () => new Request('https://example.test/api/relay/' + name + '?deviceId=foreign', {
      method: name === 'poll' ? 'GET' : 'POST',
      body: name === 'poll' ? undefined : JSON.stringify({ commandId: 'stale', deviceId: 'foreign',
        query: 'fixture', status: 'success', userApproved: true, requiresApproval: false }),
    });
    jest.mocked(requireAuth).mockRejectedValueOnce(new AuthenticationError()).mockResolvedValue({ userId: 'owner' });
    expect((await run(request())).status).toBe(401);
    for (const res of await Promise.all([run(request()), run(request())])) {
      expect(res.status).toBe(503);
      expect(await res.json()).toEqual({ error: 'Device commands unavailable' });
    }
    expect(supabaseAdmin!.from).not.toHaveBeenCalled();
  });
