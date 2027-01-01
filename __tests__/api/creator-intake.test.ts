import { GET, POST } from '@/app/api/referral/apply/route';
import { GET as pending, PATCH } from '@/app/api/admin/referrals/applications/route';
import { requireAuth } from '@/lib/security/apiAuth';
import { limitApiEndpoint } from '@/lib/security/rateLimit';
import { supabaseAdmin } from '@/lib/supabaseClient';
import { env } from '@/lib/env';
jest.mock('@/lib/env', () => ({ env: {} }));
jest.mock('@/lib/security/apiAuth', () => ({requireAuth:jest.fn(),handleAuthError:()=>new Response(null,{status:401}),getClientIP:()=> '127.0.0.1'}));
jest.mock('@/lib/security/rateLimit', () => ({limitApiEndpoint:jest.fn()}));
jest.mock('@/lib/supabaseClient', () => ({supabaseAdmin:{from:jest.fn()}}));
const id='a34f1111-3333-4333-8333-111111111111';
const receipt={id, status:'pending',created_at:'2026-12-24T12:00:00.000Z'};
const application={creatorName:'Sample Creator',email:'example@example.org',primaryPlatform:'Video',audienceSize:'10',pitch:'Private example text'};
const request=(value:object=application) => new Request('https://app.test/', {method:'POST', headers:{'content-type':'application/json'}, body:JSON.stringify(value)});
const chain=()=>jest.fn().mockReturnThis();
const q={insert:chain(),select:chain(),eq:chain(),neq:chain(),order:chain(),limit:jest.fn(),update:chain(),single:jest.fn(),maybeSingle:jest.fn()};
const reviewer=()=> (requireAuth as jest.Mock).mockResolvedValue({userId:'user_Review'});
beforeEach(()=>{
  jest.clearAllMocks();
  (requireAuth as jest.Mock).mockResolvedValue({userId:'user_Applicant'});
  (limitApiEndpoint as jest.Mock).mockResolvedValue({success:true});
  (supabaseAdmin!.from as jest.Mock).mockReturnValue(q);
  env.CREATOR_REVIEWER_IDS='user_Review';
});
test('no anonymous submission, unconfigured intake or rate bypass',async()=>{
  (requireAuth as jest.Mock).mockRejectedValueOnce(new Error());
  expect((await POST(request())).status).toBe(401);
  (limitApiEndpoint as jest.Mock).mockResolvedValueOnce({success:false});
  expect((await POST(request())).status).toBe(429);
  env.CREATOR_REVIEWER_IDS='';
  expect((await POST(request())).status).toBe(503);
  expect(q.insert).not.toHaveBeenCalled();
});
test.each([{user_id:'other'},{status:'approved'},{email:'invalid'},{pitch:'x'.repeat(18000)}])('invalid or privileged fields fail before storage',async extra=>{
  expect((await POST(request({...application,...extra}))).status).toBe(400);
  expect(q.insert).not.toHaveBeenCalled();
});
test('owner comes only from session and return data is limited to receipt',async()=>{
  q.single.mockResolvedValueOnce({data:{...receipt,application}});
  const r=await POST(request());
  expect(r.status).toBe(201);
  expect(await r.json()).toEqual({receipt,existing:false});
  expect(q.insert).toHaveBeenCalledWith({user_id:'user_Applicant',application});
  expect(r.headers.get('cache-control')).toContain('no-store');
});
test('duplicate reads original receipt without replacing content',async()=>{
  q.single.mockResolvedValueOnce({error:{code:'23505'}});
  q.maybeSingle.mockResolvedValueOnce({data:receipt});
  expect(await (await POST(request())).json()).toEqual({receipt,existing:true});
  expect(q.eq).toHaveBeenCalledWith('user_id','user_Applicant');
  expect(q.update).not.toHaveBeenCalled();
});
test('missing receipt or database errors cannot simulate success',async()=>{
  q.single.mockResolvedValueOnce({data:null}).mockResolvedValueOnce({error:{message:application.pitch}});
  expect((await POST(request())).status).toBe(503);
  const r=await POST(request());
  expect(r.status).toBe(503);
  expect(await r.text()).not.toContain(application.pitch);
});
test('account retrieval uses only the caller',async()=>{
  q.maybeSingle.mockResolvedValueOnce({data:receipt});
  const r=await GET(new Request('https://app.test/?user_id=foreign'));
  expect((await r.json()).receipt).toEqual(receipt);
  expect(q.eq).toHaveBeenCalledWith('user_id','user_Applicant');
});
test('reviewers require exact server allowlist membership',async()=>{
  env.CREATOR_REVIEWER_IDS='user_Applicant2';
  expect((await pending(request())).status).toBe(403);
  expect((await PATCH(request({id,status:'approved'}))).status).toBe(403);
  expect(supabaseAdmin!.from).not.toHaveBeenCalled();
});
test('bounded queue, no self-review and a single decision',async()=>{
  reviewer();
  q.limit.mockResolvedValueOnce({data:[{...receipt,application}]});
  expect((await (await pending(request())).json()).applications).toEqual([{...receipt,application}]);
  q.maybeSingle.mockResolvedValueOnce({data:{...receipt,status:'approved'}}).mockResolvedValueOnce({data:null});
  expect((await PATCH(request({id,status:'approved'}))).status).toBe(200);
  expect((await PATCH(request({id,status:'declined'}))).status).toBe(409);
  expect(q.neq).toHaveBeenCalledWith('user_id','user_Review');
  expect(q.eq).toHaveBeenCalledWith('status','pending');
  expect(q.update).toHaveBeenCalledWith(expect.objectContaining({reviewed_by:'user_Review'}));
});
