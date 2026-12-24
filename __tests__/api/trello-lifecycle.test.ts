import { auth } from '@clerk/nextjs/server';
import { env } from '@/lib/env';
import { db } from '@/lib/firebaseAdmin';
import { GET as begin } from '@/app/api/integrations/trello/auth/route';
import { POST as connect } from '@/app/api/integrations/trello/connect/route';
import { GET as status } from '@/app/api/integrations/trello/status/route';
import { POST as disconnect } from '@/app/api/integrations/trello/disconnect/route';
import { GET as boards } from '@/app/api/integrations/trello/boards/route';
jest.mock('@clerk/nextjs/server',()=>({auth:jest.fn()}));
jest.mock('@/lib/firebaseAdmin',()=>({db:{collection:jest.fn(),runTransaction:jest.fn()}}));
jest.mock('@/lib/security/apiAuth',()=>({getClientIP:()=> '127.0.0.1'}));
jest.mock('@/lib/security/rateLimit',()=>({limitApiEndpoint:async()=>({success:true})}));
jest.mock('@/lib/env',()=>({env:{}}));
jest.mock('@/lib/encryption',()=>({encrypt:()=> 'ciphertext',decrypt:()=> 'synthetic-token-example'}));
const request=(body={},origin='https://app.test')=>new Request('https://app.test/test',{
  method:'POST',headers:{origin,'content-type':'application/json'},body:JSON.stringify(body)});
const rows=new Map<string,Record<string,unknown>>();
const record=(id:string)=>({id,get:async()=>({data:()=>rows.get(id)})});
const member={id:'member-id',username:'sample'};
const credential={accessToken:'ciphertext',isConnected:true,memberId:member.id};
const token='synthetic-token-example';
let remote: jest.SpyInstance;
const login=(userId:string|null)=>(auth as unknown as jest.Mock).mockResolvedValue({userId});
beforeEach(()=>{
  rows.clear();
  login('A');
  Object.assign(env,{TRELLO_API_KEY:'key',ENCRYPTION_KEY:'test-only',NEXT_PUBLIC_APP_URL:'https://app.test'});
  (db.collection as jest.Mock).mockReturnValue({doc:(id:string)=>({collection:()=>({doc:()=>record(id)})})});
  (db.runTransaction as jest.Mock).mockImplementation(fn=>fn({
    get:(ref:ReturnType<typeof record>)=>ref.get(),
    set:(ref:{id:string},data:object)=>rows.set(ref.id,{...data}),
    delete:(ref:{id:string})=>rows.delete(ref.id),
    update:(ref:{id:string},data:object)=>rows.set(ref.id,{...rows.get(ref.id),...data}),
  }));
  remote=jest.spyOn(globalThis,'fetch').mockRejectedValue(new Error('unavailable'));
});
afterEach(()=>jest.restoreAllMocks());
async function start() {
  const r=await begin(request());
  const callback=new URL(r.headers.get('location')!).searchParams.get('return_url');
  return new URL(callback!).searchParams.get('state');
}
test('unauthenticated, cross-origin and missing encryption fail before provider',async()=>{
  login(null);
  expect((await disconnect(request())).status).toBe(401);
  login('A');
  expect((await disconnect(request({},'https://other.test'))).status).toBe(403);
  env.ENCRYPTION_KEY='';
  expect((await begin(request())).status).toBe(503);
  expect(remote).not.toHaveBeenCalled();
});
test('authorize, verify, list boards, disconnect and start again',async()=>{
  const state=await start();
  remote.mockResolvedValueOnce(Response.json(member)).mockResolvedValueOnce(Response.json(member))
    .mockResolvedValueOnce(Response.json([{id:'board'}])).mockResolvedValueOnce(new Response(null,{status:204}));
  expect((await connect(request({state,token}))).status).toBe(200);
  expect(rows.get('A')).toMatchObject(credential);
  expect((await connect(request({state,token}))).status).toBe(409);
  expect((await (await status(request())).json()).connected).toBe(true);
  expect(await (await boards()).json()).toEqual([{id:'board'}]);
  expect(remote.mock.calls[0][0]).not.toContain(token);
  expect(remote.mock.calls[0][1].redirect).toBe('error');
  expect((await disconnect(request())).status).toBe(200);
  expect(remote.mock.calls[3][1].method).toBe('DELETE');
  expect(rows.has('A')).toBe(false);
  expect(await start()).not.toEqual(state);
});
test('an expired or foreign authorization cannot be used',async()=>{
  const state=await start();
  login('B');
  expect((await connect(request({state,token}))).status).toBe(409);
  login('A');
  rows.set('A',{state,expiresAt:1});
  expect((await connect(request({state,token}))).status).toBe(409);
  expect(remote).not.toHaveBeenCalled();
});
test('a failed verification cannot persist any token',async()=>{
  const state=await start();
  remote.mockResolvedValueOnce(new Response('invalid token',{status:401}));
  expect((await connect(request({state,token}))).status).toBe(403);
  expect(rows.get('A')?.accessToken).toBeUndefined();
  expect((await connect(request({state,token}))).status).toBe(409);
});
test('expired token and transient outage never display verified',async()=>{
  rows.set('A',credential);
  remote.mockResolvedValueOnce(new Response('invalid token',{status:401}));
  expect((await (await status(request())).json()).connected).toBe(false);
  expect((await status(request())).status).toBe(503);
});
test('failed revocation disables boards, keeps an encrypted retry and never affects B',async()=>{
  rows.set('A',credential);
  rows.set('B',credential);
  expect((await disconnect(request({userId:'B'}))).status).toBe(503);
  expect(rows.get('A')?.revocationPending).toBe(true);
  expect((await boards()).status).toBe(404);
  expect(rows.get('B')).toEqual(credential);
  remote.mockResolvedValueOnce(new Response('invalid token',{status:401}));
  expect((await disconnect(request())).status).toBe(200);
  expect(rows.has('A')).toBe(false);
  expect(rows.get('B')).toEqual(credential);
});
test('late provider success cannot delete a replaced credential',async()=>{
  rows.set('A',credential);
  remote.mockImplementationOnce(async()=>{
    rows.set('A',{...credential,accessToken:'replacement'});
    return new Response(null,{status:204});
  });
  expect((await disconnect(request())).status).toBe(409);
  expect(rows.get('A')?.accessToken).toBe('replacement');
});
