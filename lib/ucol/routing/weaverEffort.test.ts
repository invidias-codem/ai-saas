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
