import type { StreamCompletionState } from './types';

// Text never supplies authority. A completed receipt also needs a visible
// answer after discarding private reasoning and transport metadata.
export function hasVerifiedOutput(text: string | undefined, receipt?: StreamCompletionState): boolean {
  if (receipt?.status !== 'completed' || typeof text !== 'string') return false;
  return Boolean(text
    .replace(/<(thinking|thought|thought_signature)>[\s\S]*?(?:<\/\1>|$)/gi, '')
    .replace(/__(?:MODEL_SWITCH|PROVIDER_ERROR)_EVENT__:[^\n]*\n?/g, '')
    .trim());
}
