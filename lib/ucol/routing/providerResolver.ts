import type { AgentMode, LLMProvider } from '@/lib/llm/types';
import { GeminiProvider } from '@/lib/llm/providers/gemini';
import { NvidiaNimProvider } from '@/lib/llm/providers/nvidiaNim';
import { GEMINI_FALLBACK, geminiFallbackFor, NIM_MODEL_LIGHTNING, NIM_MODEL_NEMOTRON_ULTRA, NIM_MODEL_SUPER_VL, alternateNemotron } from '@/lib/llm/weaverModels';
import { googleInferenceKey } from '@/lib/env';
import type { UcolProviderPlan } from './types';
import type { ProviderApiKeys } from '@/lib/userProviderKeys';
import type { PersonaSession } from '@/lib/consultant/personaSession';

/** Rank order for model tiers — higher = more capable */
const TIER_RANK: Record<PersonaSession['minimumModelTier'], number> = {
  fast: 0,
  quality: 1,
  reasoning: 2,
};

export type ProviderResolutionInput = {
  mode: AgentMode;
  hasAttachments?: boolean;
  requiresGemini?: boolean;
  providerKeys?: ProviderApiKeys;
  /** Optional persona session — enforces minimum model tier */
  personaSession?: PersonaSession;
};

export type ProviderResolution = {
  providerId: 'gemini' | 'nvidia-nim';
  execution: {
    provider: LLMProvider;
    modelId: string;
  };
  routing: UcolProviderPlan;
  reason: string;
  /** True when persona minimum tier overrode the requested mode */
  personaOverride?: boolean;
};

// Apply the persona floor without ever dropping an input modality.
export function resolveProviderForMode(input: ProviderResolutionInput): ProviderResolution {
  const { mode, hasAttachments = false, providerKeys = {}, personaSession } = input;

  let resolution = resolveBaseProvider(mode, hasAttachments, providerKeys, input.requiresGemini);

  if (personaSession) {
    const personaTier = personaSession.minimumModelTier;
    const personaTierRank = TIER_RANK[personaTier];
    const requestedTierRank = getModeTierRank(mode);

    if (personaTierRank > requestedTierRank) {
      const upgraded = resolveBaseProvider(
        personaTier === 'reasoning' ? 'reasoning' : 'quality',
        hasAttachments,
        providerKeys, input.requiresGemini
      );
      resolution = {
        ...upgraded,
        reason: `[Persona override] ${personaSession.personaId} requires ${personaTier} tier — upgraded from ${mode}`,
        personaOverride: true,
      };
    }
  }

  return resolution;
}

function getModeTierRank(mode: AgentMode): number {
  switch (mode) {
    case 'fast':
      return TIER_RANK.fast;
    case 'quality':
      return TIER_RANK.quality;
    case 'reasoning':
    case 'agentic':
      return TIER_RANK.reasoning;
    default:
      return TIER_RANK.fast;
  }
}

function resolveBaseProvider(
  mode: AgentMode,
  hasAttachments: boolean,
  providerKeys: ProviderApiKeys,
  requiresGemini = false,
): ProviderResolution {
  const modelId = requiresGemini ? GEMINI_FALLBACK : hasAttachments ? NIM_MODEL_SUPER_VL
    : mode === 'fast' ? NIM_MODEL_LIGHTNING : NIM_MODEL_NEMOTRON_ULTRA;
  const providerId = requiresGemini ? 'gemini' : 'nvidia-nim';
  const googleKey = googleInferenceKey(providerKeys.google);
  const alternate = alternateNemotron(modelId);
  return {
    providerId,
    execution: {
      provider: requiresGemini ? new GeminiProvider(googleKey, true) : new NvidiaNimProvider(),
      modelId,
    },
    routing: {
      selectionStrategy: 'single_model',
      preferredModelRefs: [modelId],
      fallbackModelRefs: [
        ...(alternate ? [alternate] : []),
        ...(!requiresGemini && googleKey ? [geminiFallbackFor(modelId)] : []),
      ],
      embeddingLanePreference: ['primary_768', 'secondary_3072'],
    },
    reason: `${hasAttachments ? 'media' : mode} via ${providerId} (${modelId})`,
  };
}
