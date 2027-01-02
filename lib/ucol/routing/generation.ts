import { z } from 'zod';
import { gifTask, memeTask } from './adaptiveGeneration';
import type { MediaEnvelope } from '@/lib/media/envelope';

export const formats = ['image', 'meme', 'gif', 'video', 'music', 'code'] as const;
export type Format = typeof formats[number] | 'html';

// Cheap, reversible first pass. Never infer permission to spend from text.
export function suggestFormat(text: string, hasPhoto = false): Format | null {
  const prompt = text.trim().toLowerCase();
  const command = prompt.match(/^\/(image|meme|gif|video|music|code|html)\b/);
  if (command) return command[1] as Format;
  if (!/^(?:(?:hey )?weaver[, ]+)?(?:please )?(?:(?:can|could|would|will) you |i(?: want| need|'d like) (?:you to )?|let's )?(?:please )?(?:make|create|generate|design|draw|paint|illustrate|build|write|compose|turn|convert|animate|produce|render|give me|send me|i want|i need)\b/.test(prompt)) return null;
  if (/\b(?:write|create|make|give me|generate) (?:me )?(?:an? )?(?:\w+ ){0,2}(?:prompts?|tutorials?|storyboards?|scripts?|lyrics|captions?|ideas?)\b/.test(prompt)) return null;
  // Advice, drafts and quoted examples are chat, even when they mention a tool.
  if (/\b(?:how (?:can|do|to)|(?:do not|don['’]t|never) (?:create|make|generate|draw|build|send|render)|instead of|without (?:making|creating|generating)|(?:prompt|tutorial|instructions|ideas?|script|caption|outline|storyboard|description|plan|lyrics|essay|story|poem|list|brief|guide|explanation)s? (?:to|about|on|for|of))\b/.test(prompt)) return null;
  // Explicit standalone output takes precedence over the app's subject.
  if (/\b(?:html|webpages?)\b/.test(prompt) && !/\b(?:image|poster|video|gif|meme) (?:for|of|about)\b/.test(prompt)) return 'html';
  if (/\b(?:build|create|make|design|generate) (?:me )?(?:an? )?(?:[\w-]+ ){0,3}(?:app|website|dashboard|calculator|landing page)\b/.test(prompt) &&
    !/\b(?:poster|image|video|gif|meme|song|picture|photo) (?:for|of|about|showing)\b/.test(prompt)) return 'code';
  // Prefer the requested output over a source noun in "turn X into Y".
  const reaction = prompt.match(/\b(?:into|as) (?:an? )?(?:animated |reaction |video )?(gifs?|memes?)\b/);
  if (reaction) return reaction[1].startsWith('gif') ? 'gif' : 'meme';
  if (/\b(?:into|as) (?:an? )?(?:short |cinematic )?(?:videos?|clips?)\b/.test(prompt)) return 'video';
  if (hasPhoto && /\banimate (?:it|this|the|my|that)\b/.test(prompt) && !/\b(?:video|clip|meme)s?\b/.test(prompt)) return 'gif';
  if (/\bvideo memes?\b/.test(prompt)) return 'meme';
  const match = prompt.match(/\b(music videos?|gifs?|memes?|videos?|clips?|animations?|songs?|music|instrumentals?|tracks?|beats?|soundtracks?|jingles?|code|apps?|websites?|landing page|dashboard|calculators?|images?|banners?|portraits?|artwork|wallpapers?|photos?|posters?|flyers?|illustrations?|logos?|pictures?|invitations?)\b/);
  if (!match) return /^(draw|paint|illustrate) /.test(prompt) ? 'image' : null;
  const noun = match[1];
  if (noun.startsWith('music video')) return 'video';
  if (noun.startsWith('gif')) return 'gif';
  if (noun.startsWith('meme')) return 'meme';
  if (/^(video|clip|animation)/.test(noun)) return 'video';
  if (/^(song|music|instrumental|track|beat|soundtrack|jingle)/.test(noun)) return 'music';
  if (/^(code|app|website|landing|dashboard|calculator)/.test(noun)) return 'code';
  return 'image';
}

const prompt = z.string().trim().min(1).max(5000);
const generation = z.discriminatedUnion('format', [
  z.object({
    format: z.literal('image'), prompt,
    amount: z.enum(['1', '2', '3', '4']),
    resolution: z.enum(['1:1', '16:9', '9:16', '3:4', '4:3', '2:3', '3:2']),
    model: z.enum(['flux-schnell', 'sdxl', 'playground-v2.5']),
  }).strict(),
  // Older review forms included a video duration. Wan has a fixed frame count.
  gifTask.extend({ duration: z.enum(['4', '6', '8']).optional() }),
  memeTask.extend({ duration: z.enum(['4', '6', '8']).optional() }),
  z.object({
    format: z.literal('video'), prompt,
    aspectRatio: z.enum(['16:9', '9:16', '1:1']),
    duration: z.enum(['4', '6', '8']), resolution: z.enum(['720p', '1080p']),
  }).strict(),
  z.object({
    format: z.literal('music'), prompt: prompt.max(1000),
    duration: z.enum(['8', '15', '30']),
  }).strict(),
  z.object({ format: z.literal('html'), prompt }).strict(),
  z.object({ format: z.literal('code'), prompt, mode: z.enum(['fast', 'full']) }).strict(),
]);
export const generationRequest = z.object({
  requestId: z.string().uuid().optional(), conversationId: z.string().uuid(), confirmed: z.literal(true), task: generation,
}).strict();
export type Generation = z.infer<typeof generation>;

export function routeGeneration(task: Generation) {
  const { format, ...settings } = task;
  switch (format) {
    case 'image': return { target: 'image', input: settings } as const;
    case 'music': return { target: 'music', input: { prompt: task.prompt, duration: Number(task.duration) } } as const;
    case 'html': return { target: 'html', input: { prompt: task.prompt } } as const;
    case 'code': return { target: 'code', input: { prompt: task.prompt, mode: task.mode } } as const;
    case 'gif':
    case 'meme': return { target: 'video', input: {
      format, prompt: task.prompt, aspectRatio: task.aspectRatio, resolution: task.resolution,
      ...(task.format === 'gif' && task.image ? { image: task.image } : {}),
    } } as const;
    case 'video': return { target: 'video', input: settings } as const;
  }
}

// Reconstruct only known local paths, never poll arbitrary URLs from stored metadata.
const predictionId = z.string().regex(/^[a-zA-Z0-9_-]{1,128}$/);
const artifact = z.union([
  z.object({ type: z.literal('html'), htmlContent: z.string().min(1).max(500000) }),
  z.object({ type: z.literal('image'), urls: z.array(z.string().startsWith('/api/image-proxy?url=')).min(1).max(4) }),
  z.object({ type: z.literal('video'), format: z.literal('gif'), predictionId }),
  z.object({ type: z.enum(['video', 'music']), predictionId }),
]);

export function restoreMedia(value: unknown): MediaEnvelope | undefined {
  const parsed = artifact.safeParse(value);
  if (!parsed.success) return;
  const data = parsed.data;
  if (data.type === 'image' || data.type === 'html') return { ...data, status: 'succeeded' };
  return { ...data, status: 'pending', pollUrl: '/api/' + data.type + '/predictions/' + data.predictionId };
}
