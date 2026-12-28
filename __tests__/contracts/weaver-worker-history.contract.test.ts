import { getAgenticContext } from '@/src/trigger/_context';

const mockLimit = jest.fn();
const mockEq = jest.fn().mockReturnThis();
jest.mock('@/lib/supabaseClient', () => ({
  supabaseAdmin: { from: () => ({
    select: jest.fn().mockReturnThis(), eq: mockEq, order: jest.fn().mockReturnThis(), limit: mockLimit,
  }) },
}));
const scope = { userId: 'u', workspaceId: 'ws', conversationId: 'thread' };

it('uses bounded history from the claimed thread without model-private or privileged messages', async () => {
  mockLimit.mockResolvedValueOnce({ data: [
    { role: 'bot', content: 'reply<thought_signature>private</thought_signature>' },
    { role: 'tool', content: 'tool' }, { role: 'system', content: 'unsafe instruction' },
    { role: 'user', content: 'previous question' },
  ] });
  const context = await getAgenticContext(scope);
  expect(mockEq).toHaveBeenCalledWith('conversation_id', 'thread');
  expect(mockLimit).toHaveBeenCalledWith(12);
  expect(context.history).toEqual([
    { role: 'user', content: 'previous question' }, { role: 'assistant', content: 'reply' },
  ]);
});
it('refuses to guess which conversation to continue', async () => {
  await expect(getAgenticContext({ ...scope, conversationId: '' })).rejects.toThrow();
  mockLimit.mockResolvedValueOnce({ error: true });
  await expect(getAgenticContext(scope)).rejects.toThrow('history unavailable');
});
