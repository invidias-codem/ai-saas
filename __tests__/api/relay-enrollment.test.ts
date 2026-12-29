import { POST } from '@/app/api/relay/exchange/route';
import { requireAuth, AuthenticationError } from '@/lib/security/apiAuth';
import { supabaseAdmin } from '@/lib/supabaseClient';
jest.mock('@/lib/supabaseClient', () => ({ supabaseAdmin: { from: jest.fn() } }));
jest.mock('@/lib/security/apiAuth', () => ({
  ...jest.requireActual('@/lib/security/apiAuth'), requireAuth: jest.fn(),
}));
jest.mock('@/lib/security/rateLimit', () => ({ limitApiEndpoint: async () => ({success:true}) }));

test('no session exchange, code consumption, token disclosure or device write',async()=>{
  const req = new Request('https://app.test/api/relay/exchange',{method:'POST',
    body:JSON.stringify({code:'fixture',code_verifier:'opaque',device_id:'foreign'})});
  jest.mocked(requireAuth).mockRejectedValueOnce(new AuthenticationError()).mockResolvedValue({userId:'owner'});
  expect((await POST(req)).status).toBe(401);
  const response = await POST(req);
  expect(response.status).toBe(503);
  expect(await response.text()).not.toMatch(/token|fixture|opaque/);
  expect(req.bodyUsed).toBe(false);
  expect(supabaseAdmin!.from).not.toHaveBeenCalled();
});

test('startup shows the pause, exits and never consumes saved tokens or starts monitoring',async()=>{
  const quit=jest.fn(), showMessageBox=jest.fn(async()=>({response:0}));
  const forbidden=jest.fn(()=>{ throw new Error('unexpected background import'); });
  jest.doMock('electron',()=>({app:{whenReady:()=>Promise.resolve(),quit},dialog:{showMessageBox}}),{virtual:true});
  for (const dependency of ['auth','poller','observer','executor']) jest.doMock('@/relay-client/src/'+dependency,forbidden);
  await jest.isolateModulesAsync(async()=>{await import('@/relay-client/src/main');});
  await new Promise(resolve=>setImmediate(resolve));
  expect(showMessageBox).toHaveBeenCalledTimes(1);
  expect(quit).toHaveBeenCalledTimes(1);
  expect(forbidden).not.toHaveBeenCalled();
});
