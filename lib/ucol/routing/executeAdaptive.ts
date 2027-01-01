import { createHash } from 'node:crypto';
import { Redis } from '@upstash/redis';
import Replicate from 'replicate';
import { env } from '@/lib/env';
import { spendCreditsAtomic, refundCredits } from '@/lib/credits';
import { trackAIGeneration, trackCreditsDeducted } from '@/lib/analytics/track';
import { getClientIP } from '@/lib/security/apiAuth';
import { limitApiEndpoint } from '@/lib/security/rateLimit';
import { createVideoPrediction, VideoCreditInsufficientError, VideoRequestInProgressError } from '@/lib/media/video';
import { InvalidGifImage } from '@/lib/media/gifImage';
import { videoToken } from '@/lib/media/videoProvider';
import { bindMusic, isDeliveryUrl, musicToken } from '@/lib/media/weaverMusic';
import { restoreMedia } from './generation';
import { saveGeneration } from '@/lib/media/saveGeneration';
import { generationPricing } from './generationPolicy';
import { planGeneration, type AdaptiveRequest, type GenerationPlan } from './adaptiveGeneration';

const fail = (status: number, message: string) => Response.json({ message }, { status });

function configured(plan: GenerationPlan) {
  if (!process.env.UPSTASH_REDIS_REST_URL || !process.env.UPSTASH_REDIS_REST_TOKEN) return false;
  switch (plan.target) {
    case 'video': return !!(env.TRIGGER_SECRET_KEY && videoToken(plan.route === 'reaction' ? 'shared' : undefined));
    case 'music': return !!musicToken();
    case 'image': return !!env.REPLICATE_API_TOKEN;
  }
}

// The caller has already verified the plan and thread ownership. The quote
// is a ceiling the user reviewed, never an instruction to debit that amount.
export async function executeAdaptive(request: Request, owner: string, data: AdaptiveRequest, workspaceId: string) {
  const pricing = await generationPricing(owner);
  if (!pricing) return fail(503, 'Adaptive generation unavailable');
  const plan = planGeneration(data.task, pricing);
  const { quote } = plan;
  if (quote.route !== data.quote.route || quote.credits !== data.quote.credits || quote.micros !== data.quote.micros) {
    return fail(409, 'The quote changed. Reopen the conversation to review it.');
  }
  if (!configured(plan)) return fail(503, 'Provider unavailable');
  if (!(await limitApiEndpoint(owner, getClientIP(request), 'ai')).success) return fail(429, 'Too many requests');

  if (plan.target === 'image') {
    const { enqueueWeaverJob } = await import('@/lib/trigger/weaverJobs');
    const requestId = await enqueueWeaverJob({ kind: 'weaver-image', userId: owner, workspaceId,
      conversationId: data.conversationId, requestId: data.requestId, data });
    if (!requestId) return fail(503, 'Image worker unavailable');
    return Response.json({ requestId }, { status: 202, headers: { 'Cache-Control': 'private, no-store' } });
  }
  return executePlan(owner, data, plan, pricing.creditsPerDollar);
}

// Trigger has already verified the job identity and scope. Recheck the quote
// using current worker settings before authorizing any spend.
export async function executeQueuedImage(owner: string, data: AdaptiveRequest) {
  const pricing = await generationPricing(owner);
  if (!pricing || data.task.format !== 'image') return fail(503, 'Image worker unavailable');
  const plan = planGeneration(data.task, pricing);
  if (!configured(plan) || plan.quote.route !== data.quote.route || plan.quote.credits !== data.quote.credits ||
      plan.quote.micros !== data.quote.micros) return fail(409, 'Review the current price');
  return executePlan(owner, data, plan, pricing.creditsPerDollar);
}

async function executePlan(owner: string, data: AdaptiveRequest, plan: GenerationPlan, rate: number) {
  const { quote } = plan;
  // Also protect included accounts which bypass the atomic spend ledger.
  // Never clear a reservation on ambiguous failures or transcript errors.
  const redis = Redis.fromEnv();
  const key = 'weaver:v1:' + createHash('sha256').update(JSON.stringify([owner, data.requestId])).digest('hex');
  if (!await redis.set(key, 'reserved', { nx: true, ex: 86400 })) return fail(409, 'Already submitted');

  const started = Date.now();
  let status = 503;
  try {
    const response = await submit(owner, key, data, plan, redis, rate);
    status = response.status;
    return response;
  } catch (error) {
    if (error instanceof InvalidGifImage) {
      status = 400;
      return fail(status, error.message);
    }
    status = error instanceof VideoCreditInsufficientError ? 402 : error instanceof VideoRequestInProgressError ? 409 : 503;
    return fail(status, 'Generation unavailable');
  } finally {
    console.info('[WEAVER_GENERATION]', { format: data.task.format, route: quote.route,
      estimatedMicros: quote.micros, status, dispatchMs: Date.now() - started });
  }
}

async function submit(owner: string, key: string, data: AdaptiveRequest, plan: GenerationPlan, redis: Redis, creditsPerDollar: number) {
  const { task, conversationId } = data;
  const { credits, route, micros } = plan.quote;
  const details = { format: task.format, route, micros, credits };
  if (plan.target === 'video') {
    // Shared reservation, billing, worker dispatch and private artifact delivery.
    const input = task.format === 'gif' || task.format === 'meme' ? task : { format: 'video' as const, prompt: task.prompt };
    const result = await createVideoPrediction(input, owner, key, plan);
    const media = restoreMedia({ type: 'video', predictionId: result.predictionId, format: task.format });
    if (!media) return fail(502, 'Could not confirm video submission');
    const summary = task.format === 'gif' ? 'Your GIF will appear here when it’s ready.'
      : task.format === 'meme' ? 'Creating your video meme.' : 'Creating your video.';
    return saveGeneration(conversationId, task.prompt, media, summary, details);
  }

  const provider = new Replicate({ auth: plan.target === 'music' ? musicToken() : env.REPLICATE_API_TOKEN,
    useFileOutput: false });
  const spend = credits ? await spendCreditsAtomic(owner, credits, key, 'Weaver ' + task.format, { ...details }) : null;
  if (spend?.duplicate) return fail(409, 'Duplicate operation');
  if (credits && (!spend || typeof spend.success !== 'boolean' || spend.error)) return fail(503, 'Credit service unavailable');
  if (spend && !spend.success) return fail(402, 'Insufficient credits');
  const debited = !!spend && !spend.bypassed;

  let media;
  let summary;
  let accepted = false;
  try {
    if (plan.target === 'music') {
      const prediction = await provider.predictions.create({ model: plan.model, input: plan.input });
      if (prediction.status === 'failed' || prediction.status === 'canceled') throw new Error('Music rejected');
      accepted = true;
      const predictionId = await bindMusic(redis, owner, prediction.id);
      media = restoreMedia({ type: 'music', predictionId });
      summary = 'Composing your instrumental. Save the audio before the link expires.';
    } else {
      // One output per run for either model. Never silently use a second model.
      const results = await Promise.allSettled(Array.from({ length: plan.count }, async () => {
        const output = await provider.run(plan.model, { input: plan.input });
        const url = Array.isArray(output) ? output[0] : output;
        if (!isDeliveryUrl(url)) throw new Error('Invalid image response');
        return '/api/image-proxy?url=' + encodeURIComponent(url);
      }));
      const urls = results.flatMap(item => item.status === 'fulfilled' ? [item.value] : []);
      if (!urls.length) throw new Error('No images');
      accepted = true;
      media = restoreMedia({ type: 'image', urls });
      summary = 'Created ' + urls.length + ' of ' + plan.count + ' images. Save them before the links expire.';
      if (urls.length < plan.count && debited) {
        const actual = Math.ceil((micros / plan.count) * urls.length * creditsPerDollar / 1_000_000);
        if (credits > actual) {
          const refunded = await refundCredits(owner, credits - actual, 'Partial image batch', { ...details, key }).catch(() => false);
          if (refunded) details.credits = actual;
          else console.error('[WEAVER_REFUND_PENDING]', { key, credits: credits - actual });
        }
      }
    }
  } catch {
    if (!accepted && debited) {
      const refunded = await refundCredits(owner, credits, 'Failed Weaver generation', { ...details, key }).catch(() => false);
      if (!refunded) console.error('[WEAVER_REFUND_PENDING]', { key, credits });
    }
    return fail(502, 'Generation could not be confirmed');
  }
  if (!media) return fail(502, 'Invalid media');
  void trackAIGeneration({ tool: plan.target, model: plan.model, userId: owner, success: true });
  if (debited) void trackCreditsDeducted({ tool: plan.target, credits: details.credits, userId: owner });
  return saveGeneration(conversationId, task.prompt, media, summary, details);
}
