import { CREDIT_COSTS } from '@/lib/generationCosts';
import { adaptiveTask, planGeneration, type Pricing } from './adaptiveGeneration';
import { generationRequest, suggestFormat, type Format } from './generation';

export const labels = { image: 'Image', video: 'Video', meme: 'Video meme', gif: 'GIF', code: 'Code Builder', html: 'HTML', music: 'Music' };
export const imageUses = {
  'My own style': '',
  Work: 'Use a professional layout with a clear focal point and a clean composition.',
  Education: 'Show the main idea clearly with a simple, uncluttered illustration.',
  Fun: 'Use a playful composition with a surprising visual detail.',
};
export const direction: Partial<Record<Format, string>> = {
  gif: 'Make a short, silent reaction with a seamless loop.',
  meme: 'Make a video meme with a quick setup and an expressive punchline.',
};

export function defaultPurpose(prompt: string): keyof typeof imageUses {
  if (/\b(office|team|work|company|job|client|business)\b/i.test(prompt)) return 'Work';
  if (/\b(learning|education|classroom|lesson|school)\b/i.test(prompt)) return 'Education';
  if (/\b(fun|playful|joke|funny)\b/i.test(prompt)) return 'Fun';
  return 'My own style';
}

// Match the two existing forms, including the legacy 8-second music default.
export function initialOptions(format: Format, prompt: string, adaptive: boolean): Record<string, string> {
  switch (format) {
    case 'image': return {
      amount: '1',
      resolution: /\b(posters?|flyers?)\b/i.test(prompt) || (adaptive && /\binvitations?\b/i.test(prompt)) ? '3:4' : '1:1',
      ...(adaptive ? { design: 'auto' } : { model: 'flux-schnell' }),
    };
    case 'music': return { duration: adaptive ? '30' : '8' };
    case 'gif':
    case 'meme': return { aspectRatio: '9:16', resolution: '480p' };
    case 'video': return { aspectRatio: '16:9', duration: '4', resolution: '720p', ...(adaptive ? { audio: 'sound' } : {}) };
    case 'html': return {};
    case 'code': return { mode: 'fast' };
  }
}

const numbers: Record<string, string> = {
  zero: '0', one: '1', two: '2', three: '3', four: '4', five: '5', six: '6', seven: '7',
  eight: '8', nine: '9', ten: '10', eleven: '11', twelve: '12', fifteen: '15', thirty: '30',
};
const numberWord = '(?:\\d+(?:\\.\\d+)?|' + Object.keys(numbers).join('|') + ')';
const quantitySetting = new RegExp('\\b(?:amount|quantity|image count|number of images)\\s*(?:of|is|:|=)?\\s*(' + numberWord + ')\\b', 'g');
const quantities = new RegExp('\\b(' + numberWord + ')\\s+(?:(?:\\d+:\\d+|square|vertical|horizontal|different|unique|beautiful|colorful|realistic|photorealistic|stylized|distinct|high-quality|portrait|landscape|short|animated|video|cinematic|\\d+p)\\s+){0,4}(?:images?|photos?|posters?|flyers?|logos?|illustrations?|pictures?|portraits?|invitations?|banners?|wallpapers?|variations?|versions?|gifs?|memes?|videos?|clips?|songs?|tracks?|apps?)\\b', 'g');
const seconds = new RegExp('\\b(' + numberWord + ')[ -]?(?:s|secs?|seconds?)\\b', 'g');

function values(text: string, pattern: RegExp) {
  return Array.from(new Set(Array.from(text.matchAll(pattern), m => numbers[m[1]] ?? m[1])));
}

// Only unresolved creative requests qualify for a server-side tool suggestion.
// This predicate is shared with the authenticated endpoint, never run on a file.
export function needsFormatSuggestion(text: string) {
  return text.length <= 5000 && !suggestFormat(text) &&
    /^(?:(?:can|could|would) you )?(?:please )?(?:make|create|generate|design|compose|build|produce|render|animate)\b/i.test(text) &&
    /\b(?:watercolou?r|sketch|art|painting|collage|cover|cinematic|footage|trailer|reel|timelapse|loop|sticker|melody|tune|lo-fi|symphony|portfolio|simulator|prototype|game|widget)\b/i.test(text) &&
    !/\b(?:explain|instructions?|how|ideas?|lyrics|prompts?|scripts?|plans?|tutorials?|don't|not)\b/i.test(text);
}

// A proposal has no authority to dispatch. Only a user action can confirm it.
export function proposeGeneration(input: string, pricing: Pricing | 'unavailable' | null, inferred?: Format) {
  const format = suggestFormat(input) ?? inferred;
  if (!format) return null;
  const prompt = input.trim().replace(/^\/(image|gif|meme|video|music|code|html)\b\s*/i, '').trim();
  const adaptive = !!pricing && format !== 'code';
  const options = initialOptions(format, prompt, adaptive);
  const review = (reason: string) => ({ kind: 'review' as const, format, reason });
  if (format === 'html') return review('Standalone HTML is unavailable. Choose Code Builder only if you want a ZIP project.');
  if (adaptive && pricing === 'unavailable') return review('Pricing is unavailable. Please try later.');
  if (!prompt || /\b(?:previous|last (?:message|joke)|our conversation|attached|above|this (?:photo|file))\b/i.test(prompt))
    return review('Add the source or context before generating.');
  // Exclude quoted poster copy from setting extraction.
  const text = prompt.toLowerCase().replace(/"[^"]*"|“[^”]*”/g, ' ');
  if (/\b(?:and|or|plus|then|also)\s+(?:(?:create|generate|make|build|a|an|some|another|short)\s+)*(?:images?|posters?|gifs?|memes?|videos?|music|songs?|apps?|websites?)\b/.test(text))
    return review('Choose one output at a time.');
  if (/\bhtml\b/.test(text) && format === 'code')
    return review('Code Builder returns a project ZIP. Check the requested file format.');
  // A ratio directly preceding "images" is never an output count.
  const counts = Array.from(new Set([
    ...values(text.replace(/\b\d+:\d+\s*/g, ''), quantities), ...values(text, quantitySetting),
  ]));
  const ratios = values(text, /\b(\d+:\d+)\b/g);
  const lengths = values(text, seconds);
  const qualities = values(text, /\b(\d+p|[248]k)\b/g);
  const unsupported = () => review('Some requested settings conflict or are unavailable. Check them before generating.');
  if ([counts, ratios, lengths, qualities].some(list => list.length > 1)) return unsupported();
  const [count] = counts;
  const [duration] = lengths;
  const [quality] = qualities;
  const vertical = /\b(?:vertical|portrait format|portrait orientation|portrait (?:images?|videos?|gifs?))\b/.test(text);
  const horizontal = /\b(?:horizontal|widescreen|landscape format|landscape (?:images?|videos?|gifs?))\b/.test(text);
  const square = /\bsquare\b/.test(text);
  if (format !== 'code' && format !== 'music' && [vertical, horizontal, square].filter(Boolean).length > 1) return unsupported();
  if (ratios.length) {
    const [w, h] = ratios[0].split(':').map(Number);
    if ((vertical && w >= h) || (horizontal && w <= h) || (square && w !== h)) return unsupported();
  }
  const shape = ratios[0] ?? (square ? '1:1' : vertical ? '9:16' : horizontal ? '16:9' : undefined);
  if (format === 'image' && !count && /\b(?:make|create|generate|design|draw|paint|render) (?:me )?(?:\d+|two|three|four|five|six|seven|eight|nine|ten)\b(?: [\w-]+){1,5} (?:images|pictures|photos|posters|flyers|logos)\b/.test(text)) return unsupported();
  if (count && format !== 'image' && count !== '1') return unsupported();
  if (/\b\d+\s*(?:min(?:ute)?s?|hours?)\b/.test(text) && format !== 'code') return unsupported();
  if (format === 'image') {
    if (duration || quality) return unsupported();
    if (shape) options.resolution = shape;
    if (count) options.amount = count;
    const model = text.match(/\b(sdxl|flux-schnell|playground-v2\.5)\b/)?.[1];
    if (model && adaptive) return unsupported();
    if (model) options.model = model;
    if (adaptive && /\btypography\b/.test(text)) options.design = 'typography';
    else if (adaptive && /\billustration only\b/.test(text)) options.design = 'illustration';
  } else if (format === 'video' || format === 'gif' || format === 'meme') {
    if (shape) options.aspectRatio = shape;
    if (quality) options.resolution = quality;
    const silent = /\b(?:silent|muted|(?:no|without) (?:sound|audio))\b/.test(text);
    const sound = /\bwith (?:sound|audio)\b/.test(text);
    if (format === 'video') {
      if ((silent && sound) || (!adaptive && silent)) return unsupported();
      if (silent) options.audio = 'silent';
      if (duration) options.duration = duration;
      else if (adaptive && quality === '1080p') options.duration = '8';
    } else if (sound || (duration && duration !== '5')) return unsupported();
  } else if (format === 'music') {
    if (quality || ratios.length) return unsupported();
    if (duration) options.duration = duration;
  } else if (/\b(?:full build|full mode|review loop)\b/.test(text)) options.mode = 'full';

  const guidance = format === 'image' ? imageUses[defaultPurpose(prompt)] : direction[format];
  const task = { format, prompt: [prompt, guidance].filter(Boolean).join('\n'), ...options };
  const label = format === 'image' ? options.amount + (options.amount === '1' ? ' image' : ' images') : labels[format];
  const details = [format === 'gif' || format === 'meme' ? '~5s silent' : format === 'music' && adaptive ? 'Instrumental' : '',
    options.aspectRatio, options.resolution, options.duration && options.duration + 's',
    options.audio, options.mode, options.model, options.design !== 'auto' && options.design].filter(Boolean).join(' · ');
  const common = { kind: 'ready' as const, format, options, label, details };
  if (adaptive && pricing && pricing !== 'unavailable') {
    const parsed = adaptiveTask.safeParse(task);
    if (!parsed.success) return unsupported();
    const { quote } = planGeneration(parsed.data, pricing);
    return { ...common, task: parsed.data, quote, cost: quote.credits, adaptive: true as const };
  }
  const parsed = generationRequest.shape.task.safeParse(task);
  if (!parsed.success) return unsupported();
  const cost = format === 'code' ? 0 : format === 'image' ? Number(options.amount) * CREDIT_COSTS.IMAGE_GENERATION :
    format === 'music' ? CREDIT_COSTS.MUSIC_GENERATION : CREDIT_COSTS.VIDEO_GENERATION;
  return { ...common, task: parsed.data, cost, adaptive: false as const };
}

export type Proposal = Extract<ReturnType<typeof proposeGeneration>, { kind: 'ready' }>;
