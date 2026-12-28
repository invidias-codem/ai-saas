#!/usr/bin/env tsx
// Read-only checks. Do not log keys, headers, API responses, account IDs or errors.
// Never create predictions, run a task, send prompts or download user records.
import { z } from 'zod';
import { compatiblePlans, mediaPlans } from './replicateContract';
import { models } from '../lib/ucol/routing/adaptiveGeneration';
import { GEMINI_FALLBACK, GEMINI_FAST, type GeminiFallback, NIM_MODEL_LIGHTNING, NIM_MODEL_NEMOTRON_ULTRA,
  NIM_MODEL_SUPER_VL, NIM_MODEL_OMNI } from '../lib/llm/weaverModels';
import { verifyGeminiAccess } from '../lib/llm/providers/geminiAccess';

const key = z.string().trim().transform(value => value || undefined).optional();
const settings = z.object({
  NVIDIA_API_KEY: key, GOOGLE_API_KEY: key, REPLICATE_API_TOKEN: key,
  REPLICATE_API_TOKEN_MUSIC: key, REPLICATE_API_TOKEN_VIDEO: key, REPLICATE_API_TOKEN_GIF: key,
  TRIGGER_SECRET_KEY: key, UPSTASH_REDIS_REST_URL: key, UPSTASH_REDIS_REST_TOKEN: key,
  WEAVER_ADAPTIVE_GENERATION: key, WEAVER_GENERATION_CREDITS_PER_USD: key,
}).parse(process.env);
const catalogOnly = process.argv.includes('--catalog-only');
const worker = process.argv.includes('--worker');
const check = (name: string, ok: boolean, scope = 'metadata') => {
  console.log(name, scope, ok ? 'OK' : 'UNVERIFIED');
  if (!ok) process.exitCode = 1;
};
async function metadata(url: string, token?: string) {
  const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(15000),
    headers: token ? { Authorization: 'Bearer ' + token } : {} });
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error('Unavailable');
  }
  return response.json();
}
async function checkGoogle(model: GeminiFallback) {
  const google = settings.GOOGLE_API_KEY;
  if (!google) return 'MISSING';
  try {
    await verifyGeminiAccess(google, undefined, model);
    return 'ACCESS_OK';
  } catch (error) {
    const status = (error as { status?: number })?.status;
    if (status === 401 || status === 403) return 'ACCESS_DENIED';
    if (status === 404) return 'MODEL_NOT_FOUND';
    if (status === 429) return 'RATE_LIMITED';
    if (status === 400) return 'REQUEST_REJECTED';
    return 'UNVERIFIED';
  }
}
async function checkGoogleModels() {
  const modelsToCheck: GeminiFallback[] = [GEMINI_FAST, GEMINI_FALLBACK];
  await Promise.all(modelsToCheck.map(async model => {
    const outcome = await checkGoogle(model);
    console.log(model, 'model metadata', outcome);
    if (outcome !== 'ACCESS_OK') process.exitCode = 1;
  }));
}
async function verify() {
  if (process.argv.includes('--gemini-only')) return checkGoogleModels();
  const catalog = await metadata('https://integrate.api.nvidia.com/v1/models').catch(() => null);
  const ids = new Set(z.object({ data: z.array(z.object({ id: z.string() })) })
    .safeParse(catalog).data?.data.map(item => item.id));
  for (const id of [NIM_MODEL_LIGHTNING, NIM_MODEL_NEMOTRON_ULTRA, NIM_MODEL_SUPER_VL, NIM_MODEL_OMNI]) {
    check(id, ids.has(id), 'public catalog');
  }
  if (catalogOnly) return;
  check('NVIDIA_API_KEY', !!settings.NVIDIA_API_KEY, 'presence only');
  check('Trigger.dev', !!settings.TRIGGER_SECRET_KEY, 'presence only');
  check('Redis', !!(settings.UPSTASH_REDIS_REST_URL && settings.UPSTASH_REDIS_REST_TOKEN), 'presence only');
  check('Adaptive media', settings.WEAVER_ADAPTIVE_GENERATION === 'true' &&
    /^[1-9]\d{0,5}$/.test(settings.WEAVER_GENERATION_CREDITS_PER_USD ?? ''), 'flag and rate');
  if (!worker || settings.GOOGLE_API_KEY) {
    await checkGoogleModels();
  }
  const plans = mediaPlans();
  for (const [route, { id }] of Object.entries(models)) {
    if (worker && route === 'music') continue;
    const override = route === 'music' ? settings.REPLICATE_API_TOKEN_MUSIC
      : route === 'reaction' ? settings.REPLICATE_API_TOKEN_GIF
      : route === 'clip' ? settings.REPLICATE_API_TOKEN_VIDEO : undefined;
    const token = override ?? settings.REPLICATE_API_TOKEN;
    const result = token && await metadata('https://api.replicate.com/v1/models/' + id, token).catch(() => null);
    const cases = plans.filter(plan => plan.route === route && plan.model === id);
    const schemas = result?.latest_version?.openapi_schema?.components?.schemas;
    check(id, !!result && result.owner + '/' + result.name === id && compatiblePlans(schemas, cases),
      cases.length + ' schema cases');
  }
}
verify().catch(() => { console.error('Provider preflight could not finish.'); process.exitCode = 1; });
