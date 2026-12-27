import { analyzeTurn } from '@/src/trigger/_analysis';
import { generateConversationReply } from '@/lib/llm/conversationEngine';
import { NIM_MODEL_NEMOTRON_ULTRA } from '@/lib/llm/weaverModels';

jest.mock('@/lib/llm/conversationEngine', () => ({ generateConversationReply: jest.fn() }));
jest.mock('@/lib/consultant/personaSession', () => ({ createPersonaSession: jest.fn() }));
jest.mock('@/lib/budget/redisKillSwitch', () => ({ budgetKillSwitch: { recordSpend: jest.fn(async () => {}) } }));
jest.mock('@/lib/supabaseClient', () => ({
  supabaseAdmin: { from: () => ({ select: jest.fn().mockReturnThis(), eq: jest.fn().mockReturnThis(),
    order: jest.fn().mockReturnThis(), limit: jest.fn().mockReturnThis(), maybeSingle: async () => ({ data: null }) }) },
}));

const resolved = {
  profile: null, ucolContext: { preWorkspace: false, workspaceBacked: true, operatingProfileResolved: true,
    surface: 'background-agent' as const, allowedMemoryScopes: ['workspace' as const] },
};
const mockGenerate = generateConversationReply as jest.Mock;
const job = { userId: 'owner', kind: 'weaver-analysis', conversationId: 'conversation', workspaceId: 'space',
  requestId: 'request', userQuery: 'compare these', style: 'Tasks' } as const;
function respond(text: string, status: string | undefined) {
  mockGenerate.mockResolvedValueOnce({ actualModelId: NIM_MODEL_NEMOTRON_ULTRA, completion: { status },
    stream: new Response(text).body });
}

test('worker keeps the real conversation mode and strips transport metadata before saving', async () => {
  respond('__MODEL_SWITCH_EVENT__:hidden\nanswer<thought_signature>private</thought_signature>', 'completed');
  const output = await analyzeTurn(job, [{ role: 'user', content: 'history' }], resolved);
  expect(output).toEqual({ answer: 'answer', model: NIM_MODEL_NEMOTRON_ULTRA });
  expect(mockGenerate).toHaveBeenCalledWith(expect.objectContaining({
    userId: 'owner', conversationId: 'conversation', request: { workspaceId: 'space', mode: 'quality',
      messages: [{ role: 'user', text: 'history' }, { role: 'user', text: 'compare these' }] },
  }), expect.objectContaining({ weaverEffort: 'extended', disableSideEffects: true,
    memoryPlan: expect.objectContaining({ readScopes: ['workspace'] }) }));
});

test.each([['partial', 'interrupted'], ['partial', undefined], [' ', 'completed'],
  ['__PROVIDER_ERROR_EVENT__:error', 'completed']])('refuses incomplete results for settlement', async (text, status) => {
  respond(text!, status);
  await expect(analyzeTurn(job, [], resolved)).rejects.toThrow('did not finish');
});
