import { GET } from '@/app/api/cron/archive-sweep/route';
import { env } from '@/lib/env';
import { requireCronAuth } from '@/lib/security/cronAuth';
import { supabaseAdmin } from '@/lib/supabaseClient';
import { Client } from '@upstash/qstash';
jest.mock('@/lib/security/cronAuth',()=>({requireCronAuth:jest.fn()}));
jest.mock('@/lib/supabaseClient',()=>({supabaseAdmin:{from:jest.fn()}}));
jest.mock('@/lib/env',()=>({env:{}}));
jest.mock('@upstash/qstash',()=>({Client:jest.fn()}));
const publishJSON=jest.fn();
const chain=()=>jest.fn().mockReturnThis();
const q={select:chain(),eq:chain(),lt:chain(),order:chain(),limit:jest.fn(),update:chain(),maybeSingle:jest.fn()};
const sweep=()=>GET(new Request('https://app.test/api/cron/archive-sweep'));
beforeEach(()=>{
  jest.clearAllMocks();
  (Client as unknown as jest.Mock).mockImplementation(()=>({publishJSON}));
  (supabaseAdmin!.from as jest.Mock).mockReturnValue(q);
  Object.assign(env,{ENABLE_DOCUMENT_ARCHIVAL_INGRESS:'true',QSTASH_TOKEN:'fixture',
    QSTASH_CURRENT_SIGNING_KEY:'fixture',NEXT_PUBLIC_APP_URL:'https://app.test'});
  q.limit.mockResolvedValue({data:[{id:'one',updated_at:'original'},{id:'two',updated_at:'later'}]});
  q.maybeSingle.mockResolvedValue({data:{id:'one'}});
});
test('authorization is first',async()=>{
  (requireCronAuth as jest.Mock).mockReturnValueOnce(new Response(null,{status:401}));
  expect((await sweep()).status).toBe(401);
  expect(Client).not.toHaveBeenCalled();
});
test.each([{QSTASH_TOKEN:''},{QSTASH_CURRENT_SIGNING_KEY:''},{ENABLE_DOCUMENT_ARCHIVAL_INGRESS:'false'},
  {NEXT_PUBLIC_APP_URL:'http://localhost'}])('invalid configuration cannot claim or send',async options=>{
  Object.assign(env,options);
  expect((await sweep()).status).toBe(503);
  expect(supabaseAdmin!.from).not.toHaveBeenCalled();
  expect(publishJSON).not.toHaveBeenCalled();
});
test('only an unchanged claim followed by provider receipt counts',async()=>{
  q.maybeSingle.mockResolvedValueOnce({data:null}).mockResolvedValueOnce({data:{id:'two'}});
  publishJSON.mockResolvedValueOnce({messageId:'delivery'});
  expect(await (await sweep()).json()).toEqual({queued:1});
  expect(q.eq).toHaveBeenCalledWith('updated_at','later');
  expect(publishJSON).toHaveBeenCalledTimes(1);
  expect(publishJSON).toHaveBeenCalledWith({url:'https://app.test/api/documents/worker',body:{documentId:'two'},retries:3});
});
test.each([{}, {messageId:' '}])('ambiguous acceptance halts the batch',async value=>{
  publishJSON.mockResolvedValueOnce(value);
  const result=await sweep();
  expect(result.status).toBe(503);
  expect(await result.json()).toMatchObject({queued:0,reconciliationRequired:true});
  expect(q.update).toHaveBeenCalledTimes(1);
});
test('partial failure preserves known receipt count without exposing details',async()=>{
  publishJSON.mockResolvedValueOnce({messageId:'first'}).mockRejectedValueOnce(new Error('private'));
  const result=await sweep();
  expect(result.status).toBe(503);
  expect(await result.json()).toEqual({queued:1,reconciliationRequired:true,error:'Archive sweep incomplete'});
});

test('register covers every cron route, exported method and declared UTC schedule',()=>{
  const fs = require('node:fs') as typeof import('node:fs');
  const registry = fs.readFileSync('docs/operations/LOCI-01-schedules.md','utf8');
  const schedules = JSON.parse(fs.readFileSync('vercel.json','utf8')).crons as {path:string;schedule:string}[];
  const routes = fs.readdirSync('app/api/cron').filter(name=>fs.existsSync('app/api/cron/'+name+'/route.ts'));
  const rows = registry.split('\n').filter(line=>/^\| [a-z-]+ \|/.test(line));
  expect(rows).toHaveLength(routes.length);
  for (const name of routes) {
    const src = fs.readFileSync('app/api/cron/'+name+'/route.ts','utf8');
    const methods = Array.from(src.matchAll(/export async function (GET|POST)\(/g), match=>match[1]).sort().join(' ');
    const schedule = schedules.find(item=>item.path==='/api/cron/'+name)?.schedule;
    expect(methods).not.toBe('');
    expect(registry).toContain('| '+name+' | '+methods+' | '+(schedule || '—')+' |');
    if (schedule) expect(methods.split(' ')).toContain('GET');
  }
  for (const item of schedules) expect(routes).toContain(item.path.split('/').pop());
});
