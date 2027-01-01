// lib/media/video.ts
// Shared video-generation core: atomic credit deduction + Replicate video submission.
// Shared by Weaver, the /api/video route and the generate_video agent tool.
import { waitUntil } from '@vercel/functions';
import { watchUndispatchedVideo } from './videoRecovery';
import { createHash, randomUUID } from 'node:crypto';
import { models, reactionInput, type ReactionTask, type VideoPlan } from '@/lib/ucol/routing/adaptiveGeneration';
import { env } from "@/lib/env";
import {
  spendCreditsAtomic,
  refundCredits,
  CREDIT_COSTS,
} from "@/lib/credits";
import { trackAIGeneration, trackCreditsDeducted } from "@/lib/analytics/track";
import { cleanGifImage } from './gifImage';
import { videoProvider } from './videoProvider';
import { reserveVideoJob, attachVideoPrediction, failVideoJob, toVideoPrediction } from './videoStore';
import { dispatchVideoCompletion } from './videoDispatch';
import type { ReplicatePrediction } from '@/components/media/types';

const VEO_MODEL = "google/veo-3-fast";


export interface VideoGenerationInput {
  prompt: string;
  aspectRatio?: string;
  duration?: number;
  resolution?: string;
  format?: 'video';
}

export interface VideoPredictionResult {
  predictionId: string;
  status: string;
  pollUrl: string;
  /** Compatible public prediction shape with owner-scoped application URLs. */
  prediction: ReplicatePrediction;
}

export class VideoCreditInsufficientError extends Error {
  constructor(message: string, public remaining: number) {
    super(message);
    this.name = "VideoCreditInsufficientError";
  }
}

export class VideoRequestInProgressError extends Error {}

/**
 * Deduct credits atomically (idempotent) and submit an asynchronous video
 * prediction. Refunds on a failed submission (unless a duplicate).
 */
export async function createVideoPrediction(
  input: VideoGenerationInput | ReactionTask,
  userId: string,
  idempotencyKey: string | null,
  planned?: VideoPlan,
): Promise<VideoPredictionResult> {
  // Both entry points select the model on the server. Legacy clips retain
  // their existing Veo version, pricing and idempotency hash.
  const reaction = input.format === 'gif' || input.format === 'meme' ? input : undefined;
  const route = reaction ? 'reaction' : 'clip';
  const model = planned || reaction ? models[route].id : VEO_MODEL;
  if (planned && (planned.route !== route || planned.model !== model || planned.quote.route !== route)) {
    throw new Error('Video generation plan mismatch');
  }
  const credential = route === 'reaction' ? 'shared' : undefined;
  const replicate = videoProvider(credential);
  if (!env.TRIGGER_SECRET_KEY) throw new Error('Video completion worker is not configured');
  const cost = planned?.quote.credits ?? CREDIT_COSTS.VIDEO_GENERATION;
  // Rebuild Wan inputs from the validated task. Keep raw photos out of the
  // ledger, worker payload and history. Hash the final bytes for safe replay.
  const providerInput = reaction ? reactionInput(
    reaction.format === 'gif' && reaction.image
      ? { ...reaction, image: await cleanGifImage(reaction.image) } : reaction,
  ) : planned?.input ?? {
    prompt: input.prompt,
    ...(input.aspectRatio && { aspect_ratio: input.aspectRatio }),
    ...('duration' in input && input.duration && { duration: input.duration }),
    ...(input.resolution && { resolution: input.resolution }),
  };
  const operationKey = idempotencyKey || randomUUID();
  const inputHash = createHash('sha256')
    .update(JSON.stringify(planned || reaction ? { model, providerInput } : providerInput)).digest('hex');
  const reservation = await reserveVideoJob(userId, operationKey, inputHash, credential);
  if (!reservation.created) {
    if (!reservation.job.prediction_id) {
      throw new VideoRequestInProgressError('This video request was already submitted. Do not resubmit it with a new key.');
    }
    const prediction = toVideoPrediction(reservation.job);
    // The recovery task owns retries. A replay only reads the original job.
    return { predictionId: prediction.id, status: prediction.status,
      pollUrl: `/api/video/predictions/${prediction.id}`, prediction };
  }

  let spendResult;
  try {
    spendResult = cost === 0 && planned
      ? { success: true, duplicate: false, remaining: 0, bypassed: true }
      : await spendCreditsAtomic(userId, cost, operationKey, 'Video generation');
  } catch (error) {
    await failVideoJob(reservation.job, 'Unable to authorize video credits.');
    throw error;
  }
  if (planned && (!spendResult || typeof spendResult.success !== 'boolean' || spendResult.error)) {
    await failVideoJob(reservation.job, 'Credit service unavailable.');
    throw new Error('Credit service unavailable');
  }
  if (!spendResult.success && !spendResult.duplicate) {
    await failVideoJob(reservation.job, `You need ${cost} credits for this request.`);
    throw new VideoCreditInsufficientError(`You need ${cost} credits for this request.`, spendResult.remaining);
  }
  if (spendResult.duplicate) {
    await failVideoJob(reservation.job, 'This credit request was previously used.');
    throw new VideoRequestInProgressError('This credit request was previously used.');
  }

  let prediction;
  try {
    prediction = await replicate.predictions.create({
      model,
      input: providerInput,
    });
  } catch (error) {
    try {
      if (!spendResult.bypassed) await refundCredits(userId, cost, 'Refund for failed video generation start');
    } finally {
      await failVideoJob(reservation.job, 'Unable to start video generation.');
    }
    if (reaction?.format === 'gif' && reaction.image) throw new Error('Unable to submit image to Wan');
    throw error;
  }

  // A successful submission is never refunded on a later persistence failure.
  let job;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      job = await attachVideoPrediction(reservation.job, prediction.id);
      break;
    } catch (error) {
      if (attempt === 2) {
        // Operator reconciliation for the provider-accepted/DB-unavailable gap.
        console.error('[VIDEO_PREDICTION_RECORD_FAILED]', { jobId: reservation.job.id, predictionId: prediction.id });
        throw error;
      }
      await new Promise(resolve => setTimeout(resolve, 250 * (attempt + 1)));
    }
  }
  if (!job) throw new Error('Video prediction could not be recorded');
  // The prediction is already paid for and bound. A dispatch outage must
  // never lose the poll URL or invite the caller to submit a second time.
  let dispatch;
  try {
    dispatch = await dispatchVideoCompletion(job);
  } catch {
    console.warn('[VIDEO_DISPATCH_WRITE_FAILED]');
    dispatch = { dispatched: false };
  }
  if (dispatch?.dispatched === false) {
    waitUntil(watchUndispatchedVideo(userId, job.id));
  }

  void trackAIGeneration({ tool: "video", model, userId, success: true });
  if (!spendResult.bypassed) void trackCreditsDeducted({ tool: "video", credits: cost, userId });

  return {
    predictionId: prediction.id,
    status: prediction.status,
    pollUrl: `/api/video/predictions/${prediction.id}`,
    prediction: toVideoPrediction(job),
  };
}
