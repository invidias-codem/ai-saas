import { DELETE } from '@/app/api/sync/devices/[deviceId]/route';
import { auth } from '@clerk/nextjs/server';
import { db } from '@/lib/firebaseAdmin';
import { mergeUserPreferences } from '@/lib/memorySyncUtils';
jest.mock('@clerk/nextjs/server',()=>({auth:jest.fn()}));
jest.mock('@/lib/firebaseAdmin',()=>({db:{collection:jest.fn(),runTransaction:jest.fn()}}));
jest.mock('@/lib/security/apiAuth',()=>({getClientIP:()=> '127.0.0.1'}));
jest.mock('@/lib/security/rateLimit',()=>({limitApiEndpoint:async()=>({success:true})}));
jest.mock('@/lib/memorySyncUtils',()=>({mergeUserPreferences:jest.fn(()=>({merged:true}))}));
const id='device_1700000000000_'+'a'.repeat(32);
const call=(deviceId=id)=>DELETE(new Request('https://app.test/api/sync/devices/'+id+'?userId=other'),
  {params:Promise.resolve({deviceId})});
const tx={get:jest.fn(),delete:jest.fn(),set:jest.fn(),create:jest.fn()};
const collection=(name:string)=>({doc:(key:string)=>name+'/'+key});
beforeEach(()=>{
  jest.clearAllMocks();
  (auth as unknown as jest.Mock).mockResolvedValue({userId:'me'});
  (db.collection as jest.Mock).mockReturnValue({doc:(key:string)=>({collection:(name:string)=>collection(key+'/'+name)})});
  (db.runTransaction as jest.Mock).mockImplementation(fn=>fn(tx));
});
test('anonymous requests and malformed IDs cannot select a record',async()=>{
  (auth as unknown as jest.Mock).mockResolvedValueOnce({});
  expect((await call()).status).toBe(401);
  for(const key of ['devices','other/id','..','',id+'/child']) expect((await call(key)).status).toBe(400);
  expect(db.collection).not.toHaveBeenCalled();
});
test('foreign or already removed device leaves all collections unchanged',async()=>{
  tx.get.mockResolvedValueOnce({exists:false});
  expect((await call()).status).toBe(404);
  expect(tx.get).toHaveBeenCalledWith('me/devices/'+id);
  expect(tx.delete).not.toHaveBeenCalled();
  expect(tx.create).not.toHaveBeenCalled();
});
test('one transaction removes both records and recomputes current preferences',async()=>{
  const docs=[id,'other','orphan'].map(id=>({id,data:()=>({id})}));
  tx.get.mockResolvedValueOnce({exists:true}).mockResolvedValueOnce({docs:docs.slice(0,2)}).mockResolvedValueOnce({docs});
  const r=await call();
  expect((await r.json()).remainingDevices).toBe(1);
  expect(mergeUserPreferences).toHaveBeenCalledWith(new Map([['other',{id:'other'}]]));
  expect(tx.delete.mock.calls).toEqual([['me/devices/'+id],['me/devicePreferences/'+id]]);
  expect(tx.create).toHaveBeenCalledTimes(1);
  expect(tx.set).toHaveBeenCalledTimes(1);
});
test('transaction failure cannot report success',async()=>{
  (db.runTransaction as jest.Mock).mockRejectedValueOnce(new Error('private'));
  expect((await call()).status).toBe(503);
});
