import { tagMessagesForStorage, tagLLMMessage, extractWMRTMetadata } from '@/lib/world-model/trustTag';

describe('conversation memory capture: no duplicate user turn', () => {
  const userId = 'user-regression-1';
  const assistantModel = 'deepseek-v4-pro';

  function message(role: 'user' | 'assistant', content: string) {
    return { role, content };
  }

  test('tags full history once and appends only assistant response — no duplicate user turn', () => {
    // Simulate messages array already containing the current user query as last element
    const messages = [
      message('user', 'Hello'),
      message('assistant', 'Hi there'),
      message('user', 'What is the capital of France?'),
    ];

    const taggedHistory = tagMessagesForStorage(messages, assistantModel);

    // Count user turns with each content
    const userTurns = taggedHistory.filter((m) => m.role === 'user' && m.content === 'What is the capital of France?');
    expect(userTurns).toHaveLength(1);

    // Total user turns preserved once each
    expect(taggedHistory.filter((m) => m.role === 'user').length).toBe(2);

    // Total entries: 3 original + nothing extra yet
    expect(taggedHistory.length).toBe(3);
  });

  test('appending assistant response does not duplicate the user turn', () => {
    const messages = [
      message('user', 'Hello'),
      message('assistant', 'Hi there'),
      message('user', 'Paris'),
    ];

    const taggedHistory = tagMessagesForStorage(messages, assistantModel);
    taggedHistory.push(tagLLMMessage("It's Paris.", assistantModel));

    const userTurns = taggedHistory.filter((m) => m.role === 'user' && m.content === 'Paris');
    expect(userTurns).toHaveLength(1);

    const assistantTurns = taggedHistory.filter((m) => m.role === 'assistant' && m.content === "It's Paris.");
    expect(assistantTurns).toHaveLength(1);

    expect(taggedHistory.length).toBe(4);
  });

  test('trust metadata reflects all assistant turns including the newly appended one', () => {
    const messages = [
      message('user', 'Q1'),
      message('assistant', 'A1'),
      message('user', 'Q2'),
    ];

    const taggedHistory = tagMessagesForStorage(messages, assistantModel);
    taggedHistory.push(tagLLMMessage('A2', assistantModel));

    const meta = extractWMRTMetadata(taggedHistory, assistantModel);

    expect(meta.wmrt_tagged).toBe(true);
    expect(meta.wmrt_assistant_model).toBe(assistantModel);
    // Two assistant turns: A1 and A2, both UNVERIFIED
    expect(meta.wmrt_unverified_turns).toBe(2);
  });

  test('storeMemory path preserves historical messages intact', () => {
    // Historical messages from a prior turn must not be re-tagged as new user turns
    const messages = [
      message('user', 'Turn 1 question'),
      message('assistant', 'Turn 1 answer'),
      message('user', 'Turn 2 question'),
    ];

    const taggedHistory = tagMessagesForStorage(messages, assistantModel);

    // Turn 1 user question appears exactly once
    expect(taggedHistory.filter((m) => m.content === 'Turn 1 question' && m.role === 'user').length).toBe(1);
    // Turn 1 assistant answer preserved
    expect(taggedHistory.filter((m) => m.content === 'Turn 1 answer' && m.role === 'assistant').length).toBe(1);
    // Turn 2 user question appears exactly once
    expect(taggedHistory.filter((m) => m.content === 'Turn 2 question' && m.role === 'user').length).toBe(1);

    // All entries UNVERIFIED at write time (RFC-001)
    for (const m of taggedHistory) {
      expect(m.trust_tier).toBe('UNVERIFIED');
    }
  });
});
