import { verifiedAnswer } from '../../scripts/eval/verifiedAnswer';
import type { ConversationEngineResult } from '@/lib/llm/conversationEngine';

const answer = (body: string, overrides: Partial<ConversationEngineResult> = {}) => verifiedAnswer({
  stream: new Response(body).body!, actualModelId: 'served-model', completion: { status: 'completed' }, ...overrides,
});

test('a friendly failure and partial streams are not evaluation candidates', async () => {
  expect(await answer('The AI provider is temporarily unavailable.', { debug: { error: 'all_providers_exhausted' } })).toBeNull();
  expect(await answer('partial', { completion: { status: 'interrupted' } })).toBeNull();
  expect(await answer('partial', { completion: undefined })).toBeNull();
  expect(await answer('partial__PROVIDER_ERROR_EVENT__:{}')).toBeNull();
  expect(await answer('No proof of origin', { actualModelId: undefined })).toBeNull();
  expect(await answer('__MODEL_SWITCH_EVENT__:{}\n')).toBeNull();
});

test('only public text and the actual serving model enter evaluation', async () => {
  expect(await answer('__MODEL_SWITCH_EVENT__:{}\nHello<thought_signature>private</thought_signature>'))
    .toEqual({ text: 'Hello', model: 'served-model' });
});
