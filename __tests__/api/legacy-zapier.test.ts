import { auth } from '@clerk/nextjs/server';
import { GET as start } from '@/app/api/integrations/zapier/auth/route';
import { GET as finish } from '@/app/api/integrations/zapier/callback/route';
import { POST } from '@/app/api/integrations/zapier/webhooks/route';
jest.mock('@clerk/nextjs/server',()=>({auth:jest.fn()}));

afterEach(()=>jest.restoreAllMocks());
test.each([start,finish])('no redirect, state replay or token exchange',async endpoint=>{
  const external=jest.spyOn(globalThis,'fetch').mockRejectedValue(new Error('unexpected'));
  const run: (request:Request)=>Promise<Response> = endpoint;
  const req=new Request('https://app.test/?code=fixture&state=previous&redirect_uri=https://other.test/');
  (auth as unknown as jest.Mock).mockResolvedValueOnce({}).mockResolvedValue({userId:'user_A'});
  expect((await run(req)).status).toBe(401);
  for (let i=0;i<2;i++) {
    const response=await run(req);
    expect(response.status).toBe(503);
    expect(response.headers.has('location')).toBe(false);
    expect(await response.text()).not.toContain('fixture');
  }
  expect(external).not.toHaveBeenCalled();
});
test.each(['create_memory','trigger_conversation','export_memories'])('legacy %s never reads or acknowledges caller data',async action=>{
  const req=new Request('https://app.test/',{method:'POST',body:JSON.stringify({action,userId:'other',text:'sensitive'})});
  const invoke: (request:Request)=>Promise<Response> = POST;
  const response=await invoke(req);
  expect(response.status).toBe(410);
  expect(req.bodyUsed).toBe(false);
  expect(await response.text()).not.toContain('sensitive');
});
