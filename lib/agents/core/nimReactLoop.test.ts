import { z } from 'zod';
import { ToolRegistry } from './registry';
import { runNimReactLoop } from './nimReactLoop';
import type { AgentContext } from './types';
import { registerDurableApproval } from '@/lib/execution/durableApprovalStore';

jest.mock('@/lib/env', () => ({ nvidiaNimConfig: () => ({ apiKey: 'test', baseUrl: 'https://nim.test/v1' }) }));
jest.mock('@/lib/logger', () => ({ logger: { error: jest.fn(), warn: jest.fn() } }));
jest.mock('@/lib/execution/sandboxManager', () => ({ sandboxManager: {} }));
jest.mock('@/lib/ucol/contextFirewall', () => ({ interceptTool: () => ({ decision: 'allow' }) }));
jest.mock('@/lib/execution/durableApprovalStore', () => ({ registerDurableApproval: jest.fn().mockResolvedValue('review') }));

const ctx = { userId: 'owner', workspaceId: 'workspace', sessionId: 'session' } as AgentContext;
const call = (id: string, args: string | undefined, name = 'lookup') =>
  ({ id, type: 'function', function: { name, arguments: args } });
const batch = (...calls: ReturnType<typeof call>[]) => Response.json({
  choices: [{ message: { content: null, tool_calls: calls }, finish_reason: 'tool_calls' }],
});
const stop = (content: string) => Response.json({ choices: [{ message: { content }, finish_reason: 'stop' }] });
const valid = '{"item":{"id":7}}';
function setup() {
  const registry = new ToolRegistry();
  for (const name of ['lookup', 'share']) registry.register({
    name, description: 'fixture', schema: z.object({ item: z.object({ id: z.number() }) }),
    risk: name === 'lookup' ? 'read-only' : 'mutative', requiresApproval: name === 'share', execute: jest.fn(),
  });
  return { registry, http: jest.spyOn(global, 'fetch'), invoke: () => runNimReactLoop('fixture', ctx, registry) };
}
afterEach(() => { jest.restoreAllMocks(); jest.clearAllMocks(); });

test('NIM receives required nested fields and the final answer follows a tool result', async () => {
  const { registry, http, invoke } = setup();
  const execute = jest.spyOn(registry, 'executeTool').mockResolvedValue({ success: true, data: 3 });
  http.mockResolvedValueOnce(batch(call('id', valid))).mockResolvedValueOnce(stop('Count 3'));
  expect(await invoke()).toMatchObject({ status: 'success', answer: 'Count 3' });
  const body = JSON.parse(String(http.mock.calls[0][1]?.body));
  expect(body.tools[0].function.parameters).toMatchObject({
    type: 'object', required: ['item'], properties: { item: { required: ['id'], properties: { id: { type: 'number' } } } },
  });
  expect(execute).toHaveBeenCalledWith('lookup', { item: { id: 7 } }, ctx);
  expect(JSON.parse(String(http.mock.calls[1][1]?.body)).messages.at(-1)).toMatchObject({ role: 'tool', tool_call_id: 'id' });
});

test.each([
  call('b', undefined), call('b', ''), call('b', '[]'), call('b', 'null'), call('b', '{"id":'),
  call('b', '{"item":{"id":7},}'), call('b', '{}', 'share'), call('b', valid, 'unregistered'),
  call('a', valid), { ...call('b', valid), type: 'other' },
])('a malformed batch cannot run even its first valid proposal %#', async invalid => {
  const { registry, http, invoke } = setup();
  const execute = jest.spyOn(registry, 'executeTool');
  http.mockResolvedValueOnce(batch(call('a', valid), invalid));
  expect((await invoke()).status).toBe('error');
  expect(execute).not.toHaveBeenCalled();
  expect(registerDurableApproval).not.toHaveBeenCalled();
});

test('a valid proposal awaiting approval pauses its siblings', async () => {
  const { registry, http, invoke } = setup();
  const execute = jest.spyOn(registry, 'executeTool');
  http.mockResolvedValueOnce(batch(call('a', valid, 'share'), call('b', valid)));
  expect((await invoke()).status).toBe('halted_for_approval');
  expect(execute).toHaveBeenCalledTimes(1);
  expect(registerDurableApproval).toHaveBeenCalledTimes(1);
});

test('a tool result without a visible final answer cannot complete the task', async () => {
  const { registry, http, invoke } = setup();
  jest.spyOn(registry, 'executeTool').mockResolvedValue({ success: true, data: 3 });
  http.mockResolvedValueOnce(batch(call('a', valid))).mockResolvedValueOnce(stop('<think>private</think>'));
  expect((await invoke()).status).toBe('error');
});
