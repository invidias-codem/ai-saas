import { z } from 'zod';

// Shared by the review form and the server. Prices in millionths of USD.
// Provider IDs and adapter payloads are never read from a network request.
export const models = {
  flux: { id: 'black-forest-labs/flux-schnell', perImage: 3000 },
  poster: { id: 'ideogram-ai/ideogram-v3-turbo', perImage: 30000 },
  reaction: { id: 'wan-video/wan-2.2-5b-fast', perClip: { '480p': 12500, '720p': 25000 } },
  clip: { id: 'google/veo-3.1-fast', perSecond: { sound: 150000, silent: 100000 } },
  music: { id: 'google/lyria-2', perSecond: 2000 },
} as const;

export type Pricing = { creditsPerDollar: number; included: boolean };
const prompt = z.string().trim().min(1).max(5000);
const aspectRatio = z.enum(['9:16', '16:9']);
// The browser resizes the selected photo locally. Never accept arbitrary file URLs.
export const GIF_IMAGE_PREFIX = 'data:image/jpeg;base64,';
export const GIF_IMAGE_BYTES = 900_000;
const gifImage = z.string().refine(value => {
  if (!value.startsWith(GIF_IMAGE_PREFIX) || value.length > GIF_IMAGE_PREFIX.length + GIF_IMAGE_BYTES * 4 / 3) return false;
  const data = value.slice(GIF_IMAGE_PREFIX.length);
  return data.startsWith('/9j/') && data.length % 4 === 0 && /^[A-Za-z0-9+/]+={0,2}$/.test(data);
});
const reactionFields = { prompt, aspectRatio, resolution: z.enum(['480p', '720p']) };
export const gifTask = z.object({ ...reactionFields, format: z.literal('gif'), image: gifImage.optional() }).strict();
export const memeTask = z.object({ ...reactionFields, format: z.literal('meme') }).strict();
export const reactionTask = z.discriminatedUnion('format', [gifTask, memeTask]);
export type ReactionTask = z.infer<typeof reactionTask>;

export function reactionInput(task: ReactionTask) {
  return { prompt: task.prompt, aspect_ratio: task.aspectRatio, resolution: task.resolution,
    num_frames: 81, frames_per_second: 16, go_fast: true,
    ...(task.format === 'gif' && task.image ? { image: task.image } : {}) };
}

export const adaptiveTask = z.discriminatedUnion('format', [
  z.object({
    format: z.literal('image'), prompt, amount: z.enum(['1', '2', '3', '4']),
    resolution: z.enum(['1:1', '16:9', '9:16', '3:4', '4:3', '2:3', '3:2']),
    design: z.enum(['auto', 'illustration', 'typography']),
  }).strict(),
  gifTask, memeTask,
  z.object({
    format: z.literal('video'), prompt, aspectRatio,
    duration: z.enum(['4', '6', '8']), resolution: z.enum(['720p', '1080p']),
    audio: z.enum(['sound', 'silent']),
  }).strict(),
  z.object({
    format: z.literal('music'), prompt: prompt.max(1000), duration: z.literal('30'),
  }).strict(),
]).refine(task => task.format !== 'video' || task.resolution !== '1080p' || task.duration === '8',
  'Choose 8 seconds for 1080p.');

export const adaptiveRequest = z.object({
  conversationId: z.string().uuid(), confirmed: z.literal(true), requestId: z.string().uuid(),
  task: adaptiveTask,
  quote: z.object({
    version: z.literal(1), route: z.enum(['flux', 'poster', 'reaction', 'clip', 'music']),
    micros: z.number().int().positive(), credits: z.number().int().nonnegative(),
  }).strict(),
}).strict();

export type AdaptiveTask = z.infer<typeof adaptiveTask>;
export type AdaptiveRequest = z.infer<typeof adaptiveRequest>;

function adapt(task: AdaptiveTask) {
  const { prompt } = task;
  switch (task.format) {
    case 'image': {
      const lettering = task.design === 'typography' || (task.design === 'auto' &&
        /\b(posters?|invitations?|invites?|flyers?|typography|lettering|slogans?|signage|banners?|headlines?|text reads|with (?:the )?(?:words|text))\b/i.test(prompt));
      const route = lettering ? 'poster' : 'flux';
      const count = Number(task.amount);
      return {
        target: 'image', route, count, micros: models[route].perImage * count,
        input: lettering ? { prompt, aspect_ratio: task.resolution }
          : { prompt, aspect_ratio: task.resolution, output_format: 'jpg', num_outputs: 1 },
      } as const;
    }
    case 'gif':
    case 'meme':
      return {
        target: 'video', route: 'reaction', micros: models.reaction.perClip[task.resolution],
        input: reactionInput(task),
      } as const;
    case 'video':
      return {
        target: 'video', route: 'clip', micros: models.clip.perSecond[task.audio] * Number(task.duration),
        input: { prompt, aspect_ratio: task.aspectRatio, resolution: task.resolution,
          duration: Number(task.duration), generate_audio: task.audio === 'sound' },
      } as const;
    case 'music':
      return {
        target: 'music', route: 'music', micros: models.music.perSecond * 30, input: { prompt },
      } as const;
  }
}

export function planGeneration(task: AdaptiveTask, pricing: Pricing) {
  const plan = adapt(task);
  const credits = pricing.included ? 0 : Math.ceil(plan.micros * pricing.creditsPerDollar / 1_000_000);
  const quote = { version: 1, route: plan.route, micros: plan.micros, credits } as const;
  return { ...plan, quote, model: models[plan.route].id };
}

export type GenerationPlan = ReturnType<typeof planGeneration>;
export type VideoPlan = Extract<GenerationPlan, { target: 'video' }>;
