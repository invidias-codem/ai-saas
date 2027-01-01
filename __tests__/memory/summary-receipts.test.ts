import { captureMemory } from '@/lib/ragMemory';
import { observeMemoryCapture } from '@/lib/memory/captureOutcome';
import { requireWorkspacePermission } from '@/lib/security/workspaceAccess';
import { storeMemory } from '@/lib/memory/vectorStore';
import { logger } from '@/lib/logger';
jest.mock('@/lib/security/workspaceAccess',()=>({requireWorkspacePermission:jest.fn()}));
jest.mock('@/lib/memory/vectorStore',()=>({storeMemory:jest.fn()}));
jest.mock('@/lib/memory/graphStore',()=>({}));
jest.mock('@/lib/supabaseClient',()=>({}));
jest.mock('@/lib/intelligentMemory',()=>({}));
jest.mock('@/lib/logger',()=>({logger:{warn:jest.fn()}}));
const save = (workspaceId: string|null='space') => observeMemoryCapture(captureMemory(
  'user_A','chat','title','summary',[],10,[],{workspaceId,wmrt_summary_tier:'SUPPORTED'}));
beforeEach(()=>{
  jest.clearAllMocks();
  (requireWorkspacePermission as jest.Mock).mockResolvedValue({userId:'user_A',workspaceId:'space'});
});
test('unscoped, revoked and mismatched users never reach storage',async()=>{
  expect(await save(null)).toBe('unavailable');
  (requireWorkspacePermission as jest.Mock).mockRejectedValueOnce({status:403}).mockResolvedValueOnce({userId:'user_B',workspaceId:'space'});
  expect(await save()).toBe('unavailable');
  expect(await save()).toBe('unavailable');
  expect(storeMemory).not.toHaveBeenCalled();
});
test('only workspace-authorized unverified summaries reach storage',async()=>{
  (storeMemory as jest.Mock).mockResolvedValueOnce('receipt');
  expect(await save()).toBe('stored');
  expect(requireWorkspacePermission).toHaveBeenCalledWith('user_A','space','memory:write');
  expect(storeMemory).toHaveBeenCalledWith('user_A','summary','conversation_summary',
    expect.objectContaining({wmrt_summary_tier:'UNVERIFIED'}),
    expect.objectContaining({scope:'workspace',workspaceId:'space'}));
});
test('failed writes and missing IDs have no success signal or leaked exception',async()=>{
  (storeMemory as jest.Mock).mockResolvedValueOnce(null).mockRejectedValueOnce({status:429});
  expect(await save()).toBe('unavailable');
  expect(await save()).toBe('rate_limited');
  expect(await observeMemoryCapture(Promise.resolve({success:true}))).toBe('unavailable');
  expect(await observeMemoryCapture(Promise.reject(new Error('private input')))).toBe('unavailable');
  expect(logger.warn).toHaveBeenCalledTimes(4);
  expect(JSON.stringify((logger.warn as jest.Mock).mock.calls)).not.toContain('private input');
});
