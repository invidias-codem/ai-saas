import { GET, POST } from '@/app/api/memory/events/route';
import { POST as sync } from '@/app/api/memory/sync/route';
import { POST as backfill } from '@/app/api/memory/backfill/route';
import { requireAuth } from '@/lib/security/apiAuth';
import { requireWorkspacePermission } from '@/lib/security/workspaceAccess';
import { audit } from '@/lib/security/auditLog';
import { supabaseAdmin } from '@/lib/supabaseClient';

jest.mock('@/lib/security/apiAuth', () => ({ requireAuth: jest.fn(), handleAuthError: () => new Response(null,{status:401}), getClientIP: () => '127.0.0.1' }));
jest.mock('@/lib/security/workspaceAccess', () => ({ requireWorkspacePermission: jest.fn() }));
jest.mock('@/lib/security/rateLimit', () => ({ limitApiEndpoint: async () => ({success:true}) }));
jest.mock('@/lib/security/auditLog', () => ({ audit: jest.fn() }));
jest.mock('@/lib/supabaseClient', () => ({ supabaseAdmin: { from: jest.fn() } }));
const id = 'a34f1111-3333-4333-8333-111111111111';
const event = {userId:'user_A',source:'genie',latencyMs:1,tokensIn:1,tokensOut:0};
const req = (input: object) => new Request('https://app.test/api/memory/events',{method:'POST',body:JSON.stringify(input)});
const q = { insert:jest.fn().mockReturnThis(), select:jest.fn().mockReturnThis(), eq:jest.fn().mockReturnThis(),
  is:jest.fn().mockReturnThis(), order:jest.fn().mockReturnThis(), range:jest.fn(), single:jest.fn() };

beforeEach(() => {
  jest.clearAllMocks();
  (requireAuth as jest.Mock).mockResolvedValue({userId:'user_A'});
  (supabaseAdmin!.from as jest.Mock).mockReturnValue(q);
});
test.each([sync, backfill])('legacy ingestion has no detached execution',async handler=>{
  expect((await handler()).status).toBe(503);
  (requireAuth as jest.Mock).mockRejectedValueOnce(new Error());
  expect((await handler()).status).toBe(401);
  expect(supabaseAdmin!.from).not.toHaveBeenCalled();
});
test('account switch rejects offline replay',async()=>{
  expect((await POST(req({...event,userId:'user_B'}))).status).toBe(403);
  expect((await POST(req({...event,userId:undefined}))).status).toBe(403);
  expect(q.insert).not.toHaveBeenCalled();
});
test('revoked workspace blocks both operations before storage',async()=>{
  (requireWorkspacePermission as jest.Mock).mockRejectedValueOnce({status:403}).mockRejectedValueOnce({status:403});
  expect((await POST(req({...event,workspaceId:id}))).status).toBe(403);
  expect((await GET(new Request('https://app.test/?workspaceId='+id))).status).toBe(403);
  expect(supabaseAdmin!.from).not.toHaveBeenCalled();
});
test.each([{error:{message:'sensitive'}},{data:null},{data:{}}])('no phantom receipt or retry on write failure',async result=>{
  q.single.mockResolvedValueOnce(result);
  const r = await POST(req(event));
  expect(r.status).toBe(503);
  expect(await r.text()).not.toContain('sensitive');
  expect(audit).not.toHaveBeenCalled();
  expect(q.insert).toHaveBeenCalledTimes(1);
});
test('confirmed id is returned and duplicate is not silently accepted',async()=>{
  q.single.mockResolvedValueOnce({data:{id}}).mockResolvedValueOnce({error:{code:'23505'}});
  const r = await POST(req({...event,workspaceId:id}));
  expect(r.status).toBe(201);
  expect((await r.json()).eventId).toBe(id);
  expect(q.insert).toHaveBeenCalledWith(expect.objectContaining({user_id:'user_A',workspace_id:id}));
  expect((await POST(req({...event,id}))).status).toBe(409);
  expect(audit).toHaveBeenCalledTimes(1);
});
test('a scoped empty list differs from service failure or returned foreign data',async()=>{
  q.range.mockResolvedValueOnce({error:{}}).mockResolvedValueOnce({data:[{user_id:'user_B'}]}).mockResolvedValueOnce({data:[]});
  const read = () => GET(new Request('https://app.test/'));
  expect((await read()).status).toBe(503);
  expect((await read()).status).toBe(503);
  expect((await read()).status).toBe(200);
  expect(q.eq).toHaveBeenCalledWith('user_id','user_A');
  expect(q.is).toHaveBeenCalledWith('workspace_id',null);
});
