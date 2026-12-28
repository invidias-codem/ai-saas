import { assessWeaverEffort, routeWeaverTurn } from './weaverEffort';
import { buildInitialRoutingDecision } from './decision';
import { NIM_MODEL_LIGHTNING, NIM_MODEL_NEMOTRON_ULTRA } from '@/lib/llm/weaverModels';
import type { UcolResolvedContext, UcolRequestPacket } from './types';

jest.mock('@/lib/logger', () => ({ logger: { warn: jest.fn(), info: jest.fn() } }));
const context = { workspaceBacked: true, workspaceId: 'workspace', allowedMemoryScopes: ['conversation', 'workspace'] } as UcolResolvedContext;
function route(prompt: string, authorizedMode: 'quality' | 'agentic' | 'fast' = 'quality') {
  const plan = routeWeaverTurn({ prompt, authorizedMode });
  const decision = buildInitialRoutingDecision({
    request: { rawInput: prompt, requestId: 'turn' } as UcolRequestPacket, context, agentMode: plan.mode,
    signals: { weaverRoute: plan, hasAttachments: false, messageHistoryCount: 30 },
  });
  return { plan, decision };
}

test.each(['hello', 'How are you?', 'What is deep research?', 'Compare 4 and 6', 'Help me plan a weekend trip', 'How much is $30 in cents?', 'Use simple words',
  'Check my grammar', 'Olá, tudo bem?', 'Help me make a shopping list'])('ordinary turn stays quick in an agent-capable workspace: %s', prompt => {
  const { plan, decision } = route(prompt, 'agentic');
  expect(plan).toEqual({ mode: 'fast', effort: 'quick' });
  expect(decision.providerPlan.preferredModelRefs).toEqual([NIM_MODEL_LIGHTNING]);
  expect(decision.toolPlan.allowed).toBe(false);
  expect(decision.intent.category).not.toBe('agentic_task');
  expect(decision.memoryPlan.useGraphRecall).toBe(false);
});
test.each(['Debug this async race', 'Compare the deductibles and coverage in these quotes',
  'Plan a five-day itinerary on a budget', 'Analise os riscos e compare a cobertura',
  'Plan a 10 day trip to Tokyo and Kyoto under $3500 including flights, food, train tickets and hotels',
  'Plan a trip for under $900', 'Plan a 4-night getaway', 'Planeje uma viagem de 5 dias',
  'Prove the result by induction'])('complex text upgrades without tool authority: %s', prompt => {
  const { plan, decision } = route(prompt, 'fast');
  expect(plan).toEqual({ mode: 'quality', effort: 'complex' });
  expect(decision.providerPlan.preferredModelRefs).toEqual([NIM_MODEL_NEMOTRON_ULTRA]);
  expect(decision.toolPlan.allowed).toBe(false);
});
test('a long report has a non-agent worker, while an authorized tool request uses the agent worker', () => {
  const { plan, decision } = route('Do deep research on the travel options and prepare a comprehensive report');
  expect(plan.worker).toBe('weaver-analysis');
  expect(decision.executionPlan.syncOrAsync).toBe('async');
  expect(decision.toolPlan.allowed).toBe(false);
  const prompt = 'Search my workspace for flight confirmations';
  expect(route(prompt, 'agentic').plan.worker).toBe('agent-loop');
  expect(route(prompt).plan.worker).toBeUndefined();
  expect(routeWeaverTurn({ prompt, authorizedMode: 'agentic', profile: { tool_use_level: 'none' } }).worker).toBeUndefined();
  expect(routeWeaverTurn({ prompt, authorizedMode: 'agentic', profile: { allow_agentic_runs: false } }).worker).toBeUndefined();
});
test('documents never lose their attachment path, regardless of the prompt', () => {
  expect(assessWeaverEffort('Compare these', 2)).toBe('complex');
  expect(routeWeaverTurn({ prompt: 'Search my workspace and write a comprehensive report', files: 2,
    authorizedMode: 'agentic' })).toEqual({ effort: 'complex', mode: 'quality' });
});

test('numbered tasks stay distinct across blank lines and indentation', () => {
  const gap = '\n'.repeat(10000);
  expect(assessWeaverEffort('Hi' + gap + '  1. Read' + gap + '\t2) Respond')).toBe('complex');
  expect(assessWeaverEffort('Hi\n  1. Read\n\t2) Respond')).toBe('complex');
  expect(assessWeaverEffort('Hi\n  1. Read\n\t2) Analyze')).toBe('extended');
});

describe('paired continuation controls', () => {
  const pair = (text: string) => [{ role: 'user', text }, { role: 'bot', text: 'Reviewed.' }];
  const trip = pair('Plan a 10-day trip to Japan for $3500');
  const ask = (prompt: string, history: typeof trip) =>
    routeWeaverTurn({ prompt, history, authorizedMode: 'agentic' });

  test.each(['What if we bring two children?', 'Make it cheaper', 'And do the same for Seoul', 'E se formos em julho?'])(
    'the same follow-up depends on the last task, %s', prompt => {
      expect(ask(prompt, trip)).toEqual({ effort: 'complex', mode: 'quality' });
      expect(ask(prompt, pair('Suggest a snack'))).toEqual({ effort: 'quick', mode: 'fast' });
    });
  test('continuation preserves reasoning without replaying tools or the report queue', () => {
    expect(ask('Continue', [...pair('Search for a comprehensive report'), ...pair('Keep going')]))
      .toEqual({ effort: 'complex', mode: 'quality' });
    expect(ask('Continue', [...trip, ...pair('Tell me a joke')]).mode).toBe('fast');
    expect(ask('Continue', trip.slice(0, 1)).mode).toBe('fast');
    expect(ask('Continue', [{ role: 'user', text: 'Hi' }, { role: 'bot', text: 'Search for a comprehensive report' }]).mode).toBe('fast');
    expect(ask('Thanks!', trip).mode).toBe('fast');
  });
  test.each(['Call me JJ', 'Book recommendations for school', 'Search algorithms explained'])(
    'a discussion is not a tool request, %s', prompt => {
      expect(ask(prompt, trip)).toEqual({ effort: 'quick', mode: 'fast' });
    });
  test.each(['Book a room', 'Search for flight estimates', 'Call the insurance company'])(
    'a new explicit command still needs a scoped agent, %s', prompt => {
      expect(ask(prompt, trip).worker).toBe('agent-loop');
      expect(routeWeaverTurn({ prompt, history: trip, authorizedMode: 'fast' }).worker).toBeUndefined();
    });
});
