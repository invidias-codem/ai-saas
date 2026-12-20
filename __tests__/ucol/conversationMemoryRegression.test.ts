import { tagMessagesForStorage, tagLLMMessage, extractWMRTMetadata } from '@/lib/world-model/trustTag';

describe('conversation memory capture: no duplicate user turn', () => {
  const assistantModel = 'deepseek-v4-pro';

  function message(role: 'user' | 'assistant', content: string) {
    return { role, content };
  }

  // The production path in conversationEngine.ts:
  //   const taggedHistory = tagMessagesForStorage(rawMessages, actualModelId);
  //   taggedHistory.push(tagLLMMessage(cleanedFullText, actualModelId));
  //
  // rawMessages already includes the current user query as its last element.
  // The assistant response is appended — the user query must NOT be pushed again.
  test('production path: tagMessagesForStorage + tagLLMMessage appends assistant only', () => {
    const rawMessages = [
      message('user', 'Hello'),
      message('assistant', 'Hi there'),
      message('user', 'What is the capital of France?'), // current user query, last element
    ];

    const taggedHistory = tagMessagesForStorage(rawMessages, assistantModel);
    taggedHistory.push(tagLLMMessage("It's Paris.", assistantModel));

    // The current user query appears exactly once (from tagMessagesForStorage)
    const userTurns = taggedHistory.filter((m) => m.role === 'user' && m.content === 'What is the capital of France?');
    expect(userTurns).toHaveLength(1);

    // Total user turns preserved once each
    expect(taggedHistory.filter((m) => m.role === 'user').length).toBe(2);

    // Assistant response appended once
    const assistantTurns = taggedHistory.filter((m) => m.role === 'assistant' && m.content === "It's Paris.");
    expect(assistantTurns).toHaveLength(1);

    // Total: 3 original + 1 assistant = 4
    expect(taggedHistory.length).toBe(4);
  });

  test('production path: trust metadata reflects all assistant turns', () => {
    const rawMessages = [
      message('user', 'Q1'),
      message('assistant', 'A1'),
      message('user', 'Q2'),
    ];

    const taggedHistory = tagMessagesForStorage(rawMessages, assistantModel);
    taggedHistory.push(tagLLMMessage('A2', assistantModel));

    const meta = extractWMRTMetadata(taggedHistory, assistantModel);

    expect(meta.wmrt_tagged).toBe(true);
    expect(meta.wmrt_assistant_model).toBe(assistantModel);
    expect(meta.wmrt_unverified_turns).toBe(2); // A1 + A2
  });

  test('conversationEngine.ts does not push duplicate user turn (mutation guard)', () => {
    const fs = require('fs');
    const path = require('path');
    const sourcePath = path.join(process.cwd(), 'lib/llm/conversationEngine.ts');
    const source = fs.readFileSync(sourcePath, 'utf8');

    // Locate the tagMessagesForStorage call in the production memory-capture path
    const tagMessagesIndex = source.indexOf('tagMessagesForStorage(rawMessages');
    expect(tagMessagesIndex).toBeGreaterThanOrEqual(0);

    const afterTagMessages = source.substring(tagMessagesIndex);

    // Exactly one assistant response push after tagging history
    const tagLLMPushCount = (afterTagMessages.match(/taggedHistory\.push\(tagLLMMessage/g) || []).length;
    expect(tagLLMPushCount).toBe(1);

    // Zero duplicate user turn pushes after tagging history
    const userPushCount = (afterTagMessages.match(/taggedHistory\.push\(\s*\{\s*role:\s*'user'/g) || []).length;
    expect(userPushCount).toBe(0);
  });

  test('historical messages preserved intact (no re-tagging as new turns)', () => {
    const rawMessages = [
      message('user', 'Turn 1 question'),
      message('assistant', 'Turn 1 answer'),
      message('user', 'Turn 2 question'),
    ];

    const taggedHistory = tagMessagesForStorage(rawMessages, assistantModel);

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
