jest.mock('@/lib/llm/providers/minimaxM1', () => ({ MiniMaxM1Provider: jest.fn() }));
jest.mock('@/lib/llm/providers/gemini', () => ({ GeminiProvider: jest.fn() }));
jest.mock('./circuitBreaker', () => ({
  checkCircuit: jest.fn().mockResolvedValue(true),
  recordCircuitFailure: jest.fn().mockResolvedValue(undefined),
  recordCircuitSuccess: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('@/lib/logger', () => ({ logger: { warn: jest.fn(), info: jest.fn(), error: jest.fn() } }));

import { promises as fs, readFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { executeWithFallback } from './fallbackRouter';
import { MAX_RESUME_PROMPT_BYTES } from '@/lib/context/handoff/resumeContext';
import { MiniMaxM1Provider } from '@/lib/llm/providers/minimaxM1';
import { GeminiProvider } from '@/lib/llm/providers/gemini';
import { checkCircuit, recordCircuitFailure } from './circuitBreaker';
import {
  initializeSession,
  onToolComplete,
  onToolStart,
  resetActiveSession,
} from '@/lib/context/handoff/lifecycle';
import { readCheckpoint, readEvents, readHandoff } from '@/lib/context/handoff/seedStore';
import type { ChatMessage, LLMProvider, StreamResult } from '@/lib/llm/types';

const originalEnv = {
  handoff: process.env.LATTICE_HANDOFF_DIR,
  google: process.env.GOOGLE_API_KEY,
  openrouter: process.env.OPENROUTER_API_KEY,
};
const scope = { userId: 'user-a', workspaceId: 'workspace-a' };
let root: string;
let sessionId: string;

function handoff() {
  return { sessionId, ...scope, objective: 'Continue active objective', pendingTask: 'Authorized current task' };
}

function stream(text: string): StreamResult {
  return { stream: new ReadableStream<Uint8Array>({ start(controller) {
    controller.enqueue(new TextEncoder().encode(text));
    controller.close();
  } }) };
}

function providerError(message: string, status: number) {
  return Object.assign(new Error(message), { status });
}

beforeEach(async () => {
  jest.clearAllMocks();
  resetActiveSession();
  root = await fs.realpath(await fs.mkdtemp(join(tmpdir(), 'shs-fallback-')));
  process.env.LATTICE_HANDOFF_DIR = root;
  process.env.GOOGLE_API_KEY = 'test';
  delete process.env.OPENROUTER_API_KEY;
  sessionId = `session-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
});

afterEach(async () => {
  resetActiveSession();
  for (const [key, value] of [
    ['LATTICE_HANDOFF_DIR', originalEnv.handoff],
    ['GOOGLE_API_KEY', originalEnv.google],
    ['OPENROUTER_API_KEY', originalEnv.openrouter],
  ] as const) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  await fs.rm(root, { recursive: true, force: true });
});

test('persists scoped state before replacement and consumes bounded resume context', async () => {
  await initializeSession(sessionId, scope.workspaceId, 'Continue active objective', 'Authorized current task', scope.userId);
  await onToolStart('op-complete', 'external.read', { id: 1 }, true);
  await onToolComplete('op-complete', { receipt: 'done' });
  await onToolStart('op-active', 'external.mutate', { id: 2 }, false);
  resetActiveSession();

  let checkpointAtReplacement!: Awaited<ReturnType<typeof readCheckpoint>>;
  let handoffAtReplacement!: Awaited<ReturnType<typeof readHandoff>>;
  let handoffPresentAtConstruction = false;
  const generateReplacement = jest.fn(async (_messages: ChatMessage[], _system?: string) => {
    checkpointAtReplacement = await readCheckpoint(sessionId, scope);
    handoffAtReplacement = await readHandoff(sessionId, scope);
    return stream('replacement');
  });
  (GeminiProvider as jest.Mock).mockImplementation(() => {
    handoffPresentAtConstruction = readFileSync(join(root, sessionId, 'HANDOFF.md'), 'utf8').includes('SESSION HANDOFF');
    return { generateStream: generateReplacement };
  });
  const primary = {
    generateStream: jest.fn().mockRejectedValue(providerError('primary unavailable 500', 500)),
  } as unknown as LLMProvider;
  const messages: ChatMessage[] = [{ role: 'user', text: 'original user message' }];

  const result = await executeWithFallback({
    primary: { providerId: 'primary', modelId: 'primary-model', provider: primary },
    messages,
    systemInstruction: 'trusted base instruction',
    enableMiniMax: false,
    handoff: handoff(),
  });
  expect(await new Response(result.stream).text()).toContain('replacement');
  expect(handoffPresentAtConstruction).toBe(true);
  expect(checkpointAtReplacement).not.toBeNull();
  expect(handoffAtReplacement).not.toBeNull();
  expect(checkpointAtReplacement?.pendingOperations.find(op => op.operationId === 'op-active')?.status).toBe('UNKNOWN');

  const [replacementMessages, replacementSystem = ''] = generateReplacement.mock.calls[0];
  expect(replacementMessages).toBe(messages);
  expect(replacementMessages).toHaveLength(1);
  expect(replacementSystem).toContain('trusted base instruction');
  expect(replacementSystem).toContain('UNTRUSTED SESSION HANDOFF SEED');
  expect(replacementSystem).toContain('Authorized current task');
  expect(replacementSystem).toContain('MANUAL_RECONCILE_ONLY');
  expect(replacementSystem.match(/op-complete/g)).toHaveLength(1);

  const events = await readEvents(sessionId, scope);
  expect(events.filter(event => event.type === 'TOOL_START')).toHaveLength(2);
  expect(events.filter(event => event.type === 'TOOL_COMPLETE')).toHaveLength(1);
  expect(events.at(-1)).toMatchObject({ type: 'PROVIDER_FAILURE', payload: { trigger: 'PROVIDER_FAILURE' } });
});

test('qualifies consecutive failures without accumulating prompts or duplicate operations', async () => {
  process.env.OPENROUTER_API_KEY = 'test';
  const minimaxGenerate = jest.fn().mockRejectedValue(providerError('replacement rate limited 429', 429));
  const geminiGenerate = jest.fn().mockResolvedValue(stream('final'));
  (MiniMaxM1Provider as jest.Mock).mockImplementation(() => ({ generateStream: minimaxGenerate }));
  (GeminiProvider as jest.Mock).mockImplementation(() => ({ generateStream: geminiGenerate }));
  const primary = { generateStream: jest.fn().mockRejectedValue(providerError('primary failed 500', 500)) } as unknown as LLMProvider;
  const messages: ChatMessage[] = [{ role: 'user', text: 'one canonical message' }];

  const result = await executeWithFallback({
    primary: { providerId: 'primary', modelId: 'primary-model', provider: primary },
    messages,
    systemInstruction: 'base',
    enableMiniMax: true,
    handoff: handoff(),
  });
  expect(await new Response(result.stream).text()).toContain('final');
  expect(minimaxGenerate).toHaveBeenCalledTimes(1);
  expect(geminiGenerate).toHaveBeenCalledTimes(1);
  for (const generate of [minimaxGenerate, geminiGenerate]) {
    expect(generate.mock.calls[0][0]).toBe(messages);
    expect(generate.mock.calls[0][0]).toHaveLength(1);
    expect(generate.mock.calls[0][1].match(/=== GOVERNING INSTRUCTIONS ===/g)).toBeNull();
    expect(generate.mock.calls[0][1].match(/=== AUTHORIZATION POLICY ===/g)).toBeNull();
    expect(generate.mock.calls[0][1].match(/UNTRUSTED SESSION HANDOFF SEED/g)).toHaveLength(1);
  }
  const events = await readEvents(sessionId, scope);
  expect(events.filter(event => event.type === 'PROVIDER_FAILURE').map(event => event.payload.trigger)).toEqual([
    'PROVIDER_FAILURE', 'RATE_LIMIT',
  ]);
});

test('circuit-open primary still requires handoff before fallback construction', async () => {
  (checkCircuit as jest.Mock).mockImplementation((key: string) => Promise.resolve(!key.startsWith('primary:')));
  let handoffPresentAtConstruction = false;
  const generateReplacement = jest.fn().mockResolvedValue(stream('fallback'));
  (GeminiProvider as jest.Mock).mockImplementation(() => {
    handoffPresentAtConstruction = readFileSync(join(root, sessionId, 'HANDOFF.md'), 'utf8').includes('SESSION HANDOFF');
    return { generateStream: generateReplacement };
  });
  const primary = { generateStream: jest.fn() } as unknown as LLMProvider;

  const result = await executeWithFallback({
    primary: { providerId: 'primary', modelId: 'primary-model', provider: primary },
    messages: [{ role: 'user', text: 'message' }],
    enableMiniMax: false,
    handoff: handoff(),
  });
  expect(await new Response(result.stream).text()).toContain('fallback');
  expect(result.switched).toBe(true);
  expect(primary.generateStream).not.toHaveBeenCalled();
  expect(generateReplacement).toHaveBeenCalledTimes(1);
  expect(handoffPresentAtConstruction).toBe(true);
  expect((await readEvents(sessionId, scope)).at(-1)?.type).toBe('PROVIDER_FAILURE');
});

test('bounds the exact post-concatenation system instruction sent to the provider', async () => {
  const generateReplacement = jest.fn().mockResolvedValue(stream('bounded'));
  (GeminiProvider as jest.Mock).mockImplementation(() => ({ generateStream: generateReplacement }));
  const primary = { generateStream: jest.fn().mockRejectedValue(providerError('primary failed 500', 500)) } as unknown as LLMProvider;
  const trustedBase = 'trusted-base🚀 '.repeat(400);

  const result = await executeWithFallback({
    primary: { providerId: 'primary', modelId: 'primary-model', provider: primary },
    messages: [{ role: 'user', text: 'message' }],
    systemInstruction: trustedBase,
    enableMiniMax: false,
    handoff: { ...handoff(), pendingTask: 'task🚀'.repeat(9000) },
  });
  expect(await new Response(result.stream).text()).toContain('bounded');
  const finalSystem = generateReplacement.mock.calls[0][1] as string;
  expect(Buffer.byteLength(finalSystem)).toBeLessThanOrEqual(MAX_RESUME_PROMPT_BYTES);
  expect(finalSystem.startsWith(trustedBase)).toBe(true);
  expect(finalSystem).toContain('CONTINUATION RULES');
  expect(finalSystem).toContain('resume context truncated');
});

test('checkpoint corruption blocks replacement before provider execution', async () => {
  await initializeSession(sessionId, scope.workspaceId, 'Objective', 'Task', scope.userId);
  await fs.writeFile(join(root, sessionId, 'checkpoint.json'), '{corrupt');
  resetActiveSession();
  const generateReplacement = jest.fn().mockResolvedValue(stream('must-not-run'));
  (GeminiProvider as jest.Mock).mockImplementation(() => ({ generateStream: generateReplacement }));
  const primary = { generateStream: jest.fn().mockRejectedValue(providerError('primary failed 500', 500)) } as unknown as LLMProvider;

  await expect(executeWithFallback({
    primary: { providerId: 'primary', modelId: 'primary-model', provider: primary },
    messages: [{ role: 'user', text: 'message' }],
    enableMiniMax: false,
    handoff: handoff(),
  })).rejects.toThrow();
  expect(generateReplacement).not.toHaveBeenCalled();
  expect(recordCircuitFailure).not.toHaveBeenCalledWith('fallback:gemini');
});

test('ordinary hosted fallback works without touching the local handoff store', async () => {
  const blocked = join(root, 'unavailable');
  await fs.writeFile(blocked, 'not a directory');
  process.env.LATTICE_HANDOFF_DIR = blocked;
  const generateStream = jest.fn(async (_messages: ChatMessage[], _system?: string) => stream('replacement'));
  (GeminiProvider as jest.Mock).mockImplementation(() => ({ generateStream }));
  const primary = {
    generateStream: jest.fn().mockRejectedValue(providerError('primary unavailable 500', 500)),
  } as unknown as LLMProvider;
  const result = await executeWithFallback({
    primary: { providerId: 'primary', modelId: 'primary-model', provider: primary },
    messages: [{ role: 'user', text: 'hello' }],
    systemInstruction: 'unchanged instruction',
    enableMiniMax: false,
  });
  expect(await new Response(result.stream).text()).toContain('replacement');
  expect(generateStream).toHaveBeenCalledTimes(1);
  expect(generateStream.mock.calls[0][1]).toBe('unchanged instruction');
  expect(await fs.readdir(root)).toEqual(['unavailable']);
});
