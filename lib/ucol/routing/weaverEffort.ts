import type { AgentMode } from '@/lib/llm/types';
import type { RuntimeProfileSignals } from '@/lib/workspaces/runtimeMode';
import { queryComplexity } from './queryComplexity';

export type WeaverEffort = 'quick' | 'complex' | 'extended';
export interface WeaverRoute {
  effort: WeaverEffort;
  mode: 'fast' | 'quality' | 'agentic';
  worker?: 'agent-loop' | 'weaver-analysis';
}

// Reuse the World Model's complexity score locally. Routing must not spend
// a token, wait for a second classifier or require a provider credential.
type Turn = { role: string; text: string };

// A short continuation can depend on a previous constraint-heavy problem.
// History is a hint for text effort only. Never inherit a command or a worker.
const continuation = /^(?:(?:please|and|now|ok|okay|então|agora)[, ]+)*(?:continue|go on|keep going|finish (?:it|that)|try again|recalculate|redo (?:it|that)|what (?:if|about)|how about|same (?:thing|plan|analysis)|use (?:that|those|the same)|do the same|compare (?:them|those)|make (?:it|that) cheaper|e se|refaça|recalcule|compare os dois|faça o mesmo)\b/i;

function followsComplexRequest(history: readonly Turn[]): boolean {
  if (!Array.isArray(history)) return false;
  // Look through at most two prior continuations. A fresh request resets effort.
  for (let i = history.length - 1; i >= Math.max(1, history.length - 6); i -= 2) {
    const reply = history[i];
    const previous = history[i - 1];
    if (!['bot', 'assistant', 'model'].includes(reply?.role) || typeof reply.text !== 'string' ||
        !reply.text.slice(0, 4096).trim() || previous?.role !== 'user' || typeof previous.text !== 'string') return false;
    const text = previous.text.slice(0, 4096).trim();
    if (baseEffort(text, 0, 0) !== 'quick') return true;
    if (!continuation.test(text)) return false;
  }
  return false;
}

export function assessWeaverEffort(prompt: string, files = 0, bytes = 0, history: readonly Turn[] = []): WeaverEffort {
  const text = prompt.trim();
  const effort = baseEffort(text, files, bytes);
  if (effort === 'quick' && !files && text.length <= 240 && continuation.test(text) &&
      followsComplexRequest(history)) return 'complex';
  return effort;
}

function baseEffort(prompt: string, files: number, bytes: number): WeaverEffort {
  const text = prompt.toLowerCase();
  // Definitions and translations of task names are ordinary chat.
  if (/^(what (is|does)|define|translate|o que é|traduza)\s/i.test(text) && text.length < 90 &&
      !/\b(then|and|depois)\b/.test(text) && !files) return 'quick';
  const longForm = /\b(deep research|comprehensive (report|audit|analysis)|systematic review|literature review|full (audit|investigation)|pesquisa aprofundada|relatório completo)\b/.test(text);
  const steps = (text.match(/\b(then|after that|finally|next,|em seguida|depois|por fim)\b|(?:^|\n)[ \t]*\d+[.)][ \t]/g) ?? []).length;
  const analysis = /\b(compare|analy[sz]e|evaluate|investigate|research|optimi[sz]e|audit|design|assess|synthesi[sz]e|analise|planeje|investigue|pesquise)\b/.test(text);
  const hard = /\b(prove|derive|debug|diagnose|refactor|implement|root cause|trade[ -]?offs?|multi[ -]?step|architecture review|step[ -]by[ -]step proof|demonstre|diagnostique|causa raiz)\b/.test(text);
  const constraints = /\b(budget|constraints?|itinerary|deductibles?|coverage|quotes?|costs?|evidence|citations?|sources?|alternatives?|risks?|roteiro|orçamento|cobertura|fontes)\b/.test(text) ||
    /[$€£¥]\s*\d|\b\d+(?:[.,]\d+)*[ -]?(?:usd|eur|brl|dollars?|days?|nights?|dias?|noites?)\b/.test(text);
  const score = queryComplexity(text);
  if (longForm || (steps >= 2 && (analysis || hard)) || (text.length > 12000 && (analysis || hard))) return 'extended';
  if (hard || steps >= 2 || (analysis && (constraints || steps > 0 || text.length >= 55)) ||
      (constraints && /\b(plan|planning|recommend|rank|build|create|organize|optimi[sz]e)\b/.test(text)) ||
      score >= 0.45 || text.length > 3000 || files > 1 || bytes > 2 * 1024 * 1024) return 'complex';
  return 'quick';
}

// The server supplies the scoped profile. Classification may narrow authority,
// but complexity by itself can never enable tools or increase the credit tier.
export function routeWeaverTurn(input: {
  prompt: string; authorizedMode: AgentMode; profile?: RuntimeProfileSignals | null;
  files?: number; bytes?: number; history?: readonly Turn[];
}): WeaverRoute {
  const { prompt, authorizedMode, profile, files = 0 } = input;
  const effort = assessWeaverEffort(prompt, files, input.bytes, input.history);
  const command = prompt.trim().replace(/^(?:(?:hey )?weaver[, ]+)?(?:(?:can|could|would|will) you |please |i need you to |i want you to )*/i, '');
  const conversational = /^(?:call me (?!at\b|back\b|on\b|tomorrow\b|today\b)|book (?:reviews?|recommendations?|reports?|clubs?|summar(?:y|ies)|titles?)\b|search (?:algorithms?|engines?|terms?|results?)\b)/i.test(command);
  const toolRequest = /^(search|look up|schedule|book|call|pesquise|procure|agende|envie)\b/i.test(command) ||
    /^(check (my|the) (inbox|calendar|email|agenda)|find (my|the latest)|send (an? |the )?(email|message|invite)|update (my|the)|run (the |my )?(tests?|command|script|workflow)|use (the )?(browser|search|github|calendar))\b/i.test(command);
  if (!files && !conversational && authorizedMode === 'agentic' && profile?.allow_agentic_runs !== false &&
      profile?.tool_use_level !== 'none' && toolRequest) {
    return { mode: 'agentic', effort: 'extended', worker: 'agent-loop' };
  }
  if (!files && effort === 'extended') return { mode: 'quality', effort, worker: 'weaver-analysis' };
  if (effort !== 'quick' || authorizedMode === 'reasoning') return { mode: 'quality', effort: 'complex' };
  return { mode: 'fast', effort };
}
