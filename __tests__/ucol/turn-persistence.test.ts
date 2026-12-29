import { runPostGenerationPipeline } from '@/lib/ucol/postGenerationPipeline';
import { captureMemory } from '@/lib/ragMemory';
import { trackAIGeneration } from '@/lib/analytics/track';

const mockInsert = jest.fn();
jest.mock('@/lib/supabaseClient', () => ({ supabaseAdmin: {
  from: (table: string) => ({ insert: table === 'messages' ? mockInsert : jest.fn() }),
} }));
jest.mock('@/lib/ragMemory', () => ({
  captureMemory: jest.fn(async () => ({ success: true })), estimateTokenCount: () => 1,
  generateSummary: () => 'summary', extractTags: () => [],
}));
jest.mock('@/lib/logger', () => ({ logger: { info: jest.fn(), error: jest.fn(), warn: jest.fn() } }));
jest.mock('@/lib/memory/vectorStore', () => ({}));
jest.mock('@/lib/memory/graphStore', () => ({}));
jest.mock('@/lib/gcp/fileResolver', () => ({}));
jest.mock('@/lib/analytics/track', () => ({ trackAIGeneration: jest.fn(), trackCreditsDeducted: jest.fn() }));
jest.mock('@/lib/ucol/routing/backgroundOptimizer', () => ({ runBackgroundOptimization: jest.fn() }));

const options = {
  userId: 'owner', conversationId: 'conversation', workspaceId: 'space', requestId: 'request',
  userQuery: 'again', responseText: 'answer two', modelId: 'test', featureType: 'chat' as const,
  history: [{ role: 'user', text: 'again' }, { role: 'bot', text: 'answer one' }],
  userContext: { fullName: '', email: '' }, persistUserMessage: true, intelligentFacts: [],
};

beforeEach(() => {
  jest.clearAllMocks();
  mockInsert.mockResolvedValue({ error: null });
});

it('inserts one pair together while preserving repeated historical turns', async () => {
  await runPostGenerationPipeline(options);
  expect(mockInsert).toHaveBeenCalledTimes(1);
  expect(mockInsert).toHaveBeenCalledWith([
    expect.objectContaining({ role: 'user', content: 'again', conversation_id: 'conversation' }),
    expect.objectContaining({ role: 'bot', content: 'answer two', conversation_id: 'conversation' }),
  ]);
  const history = (captureMemory as jest.Mock).mock.calls[0][4];
  expect(history.map((m: {content: string}) => m.content)).toEqual(['again','answer one','again','answer two']);
});

it('does not append another user when the caller already persisted it', async () => {
  await runPostGenerationPipeline({ ...options, persistUserMessage: false });
  expect(mockInsert).toHaveBeenCalledWith([expect.objectContaining({ role: 'bot' })]);
});

it('does not attempt a second insert or report success on rejected storage', async () => {
  mockInsert.mockResolvedValueOnce({ error: { code: 'fixture' } });
  await runPostGenerationPipeline(options);
  expect(mockInsert).toHaveBeenCalledTimes(1);
  expect(trackAIGeneration).not.toHaveBeenCalled();
});
