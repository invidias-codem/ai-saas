import { hasUnlimitedUsageAccess } from '@/lib/credits';
import type { Pricing } from './adaptiveGeneration';

export function adaptiveEnabled() {
  return process.env.WEAVER_ADAPTIVE_GENERATION === 'true';
}

// No implicit credit exchange rate. Invalid configuration disables paid
// dispatch without routing an adaptive request to legacy generation.
export async function generationPricing(owner: string): Promise<Pricing | null> {
  if (!adaptiveEnabled()) return null;
  const rate = process.env.WEAVER_GENERATION_CREDITS_PER_USD ?? '';
  if (!/^[1-9]\d{0,5}$/.test(rate)) return null;
  return { creditsPerDollar: Number(rate), included: await hasUnlimitedUsageAccess(owner) };
}
