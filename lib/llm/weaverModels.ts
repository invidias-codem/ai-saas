// Provider identifiers only. This catalog is also imported by client controls.
export const NIM_MODEL_LIGHTNING = 'nvidia/nemotron-3.5-lightning-30b-a3b';
export const NIM_MODEL_NEMOTRON_ULTRA = 'nvidia/nemotron-3-ultra-550b-a55b';
export const NIM_MODEL_SUPER_VL = 'nvidia/nemotron-3.5-super-vl-120b-a12b';
export const NIM_MODEL_OMNI = 'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning';
export const NIM_MODEL_CODE = NIM_MODEL_NEMOTRON_ULTRA;
export const GEMINI_FALLBACK = 'gemini-3.8-flash';
export const GEMINI_FAST = 'gemini-3.5-flash-lite';
export type GeminiFallback = typeof GEMINI_FAST | typeof GEMINI_FALLBACK;

export function alternateNemotron(model: string): string | undefined {
  switch (model) {
    case NIM_MODEL_NEMOTRON_ULTRA: return NIM_MODEL_LIGHTNING;
    case NIM_MODEL_LIGHTNING: return NIM_MODEL_NEMOTRON_ULTRA;
    case NIM_MODEL_SUPER_VL: return NIM_MODEL_OMNI;
  }
}

export function geminiFallbackFor(nimModel: string): string | undefined {
  switch (nimModel) {
    case NIM_MODEL_LIGHTNING: return GEMINI_FAST;
    case NIM_MODEL_NEMOTRON_ULTRA: return GEMINI_FALLBACK;
    case NIM_MODEL_SUPER_VL: return GEMINI_FALLBACK;
    case NIM_MODEL_OMNI: return GEMINI_FAST;
  }
}

export function supportsNimImage(type: string) {
  return ['image/jpeg', 'image/png', 'image/webp'].includes(type);
}
