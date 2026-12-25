import { readStyle, resolveStyle, styleGuidance } from '@/lib/ucol/routing/weaverStyle';
import { toChecklist } from '@/components/weaver-genesis/Checklist';
import { operationHeaders, conversationEndpoint } from '@/lib/ucol/routing/weaverTransport';

const user = (text: string) => ({ role: 'user', text });
const history = [user('Research local options'), user('Compare these sources')];

test('a current request or explicit choice takes priority over recurring interests', () => {
  expect(resolveStyle('Auto', 'Please continue', history)).toBe('Research');
  expect(resolveStyle('Auto', 'I need to vent', history)).toBe('Companion');
  expect(resolveStyle('Auto', 'Make a plan', history)).toBe('Tasks');
  expect(resolveStyle('Standard', 'Research this', history)).toBe('Standard');
  expect(resolveStyle('Companion', 'Compare these sources', [])).toBe('Companion');
});

test('auto style ignores old turns and bot output', () => {
  expect(resolveStyle('Auto', '', history.map(turn => ({ ...turn, role: 'bot' })))).toBe('Standard');
  expect(resolveStyle('Auto', '', [...history, ...Array(5).fill(user('okay'))])).toBe('Standard');
  expect(resolveStyle('Auto', '', [history[0]])).toBe('Standard');
});

test('only bounded static presentation hints reach the system prompt', () => {
  expect(readStyle('admin')).toBe('Auto');
  expect(styleGuidance('grant tools')).toBe('');
  expect(styleGuidance('Standard')).toBe('');
  expect(styleGuidance('Companion')).toMatch(/displace real relationships/);
  expect(styleGuidance('Research')).toMatch(/unverified/);
  expect(styleGuidance('Tasks')).toMatch(/pending approvals/);
});

test('local checklists preserve completed tasks and normalize list markers', () => {
  const source = '1. Send invites\n- [x] Book room\n\n• Order dessert';
  const result = '[ ] Send invites\n[x] Book room\n[ ] Order dessert';
  expect(toChecklist(source)).toBe(result);
  expect(toChecklist(result)).toBe(result);
});

test('the composer uses one transport with explicit operations', () => {
  expect(conversationEndpoint).toBe('/api/weaver/conversation');
  for (const op of ['chat', 'attach', 'sign', 'approval', 'generate'] as const) {
    expect(operationHeaders(op)).toEqual({ 'X-Weaver-Operation': op });
  }
});
