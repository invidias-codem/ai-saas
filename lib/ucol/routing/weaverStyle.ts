// A presentation preference never selects an execution mode, grants a tool,
// changes a budget, or replaces workspace/persona instructions.
export const styles = ['Auto', 'Research', 'Companion', 'Tasks', 'Standard'] as const;
export type Style = typeof styles[number];
export type ResponseStyle = Exclude<Style, 'Auto'>;
export function readStyle(value: unknown): Style {
  return styles.find(style => style === value) ?? 'Auto';
}

function signal(text: string): ResponseStyle {
  if (/\b(just listen|vent|talk it through|feeling|my day|keep me company|rough day|cheer me up|how are you|chat with me)\b/i.test(text)) return 'Companion';
  if (/\b(research|citations?|cite|evidence|verify|sources?|investigate|papers?|compare|studies|literature review)\b/i.test(text)) return 'Research';
  if (/\b(plan|checklist|schedule|build|tasks?|to-do|organize|steps|draft|implement)\b/i.test(text)) return 'Tasks';
  return 'Standard';
}

// Only recent user turns in this thread. Never infer traits from model output
// or build a hidden cross-conversation profile. Explicit choices win.
export function resolveStyle(choice: Style, prompt: string, turns: { role: string; text: string }[]): ResponseStyle {
  if (choice !== 'Auto') return choice;
  const current = signal(prompt);
  if (current !== 'Standard') return current;
  const recent = turns.filter(turn => turn.role === 'user').slice(-5).reverse();
  const counts = { Research: 0, Tasks: 0, Companion: 0, Standard: 0 };
  for (const turn of recent) {
    const kind = signal(turn.text);
    if (kind !== 'Standard') counts[kind]++;
  }
  const strongest = Math.max(counts.Research, counts.Companion, counts.Tasks);
  if (strongest < 2) return 'Standard';
  return recent.map(turn => signal(turn.text)).find(kind => counts[kind] === strongest) ?? 'Standard';
}

const guidance = {
  Research: 'Give an evidence-led answer. Separate sources, interpretation and uncertainty. Cite only sources actually available to you. Say what remains unverified and offer a useful way to check it.',
  Companion: 'Listen first. Respond warmly and honestly, reflect what the user said, and ask before giving advice. Respect disagreement and boundaries. Do not imply you are human, claim reciprocal feelings, flatter reflexively, demand loyalty, encourage secrecy or displace real relationships. Support the user’s own choices and connections.',
  Tasks: 'Identify the intended result and the next practical step. Separate proposals, pending approvals, and verified outcomes. Never claim an action occurred without a confirming result.',
  Standard: '',
};

export function styleGuidance(value: unknown) {
  const style = readStyle(value);
  if (style === 'Auto' || style === 'Standard') return '';
  return '\n\nResponse preference only. Keep all capability, safety, consent and persona limits. ' + guidance[style];
}
