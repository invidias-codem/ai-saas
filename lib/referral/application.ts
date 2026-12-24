import { z } from 'zod';

const field = (size: number) => z.string().trim().max(size).refine(value =>
  !Array.from(value).some(c => c.charCodeAt(0) < 32 && !['\n', '\r', '\t'].includes(c)),
  'Remove control characters');
const handle = z.string().trim().regex(/^(@?[a-zA-Z0-9_.-]{1,64})?$/, 'Enter a handle without a URL').optional();
export const applicationSchema = z.object({
  creatorName: field(100).refine(value => value.length >= 2, 'Enter your name or moniker'),
  email: z.string().trim().max(254).email(),
  tiktokHandle: handle,
  instagramHandle: handle,
  xHandle: handle,
  primaryPlatform: field(64).refine(Boolean, 'Enter a platform'),
  audienceSize: field(40).refine(Boolean, 'Enter your audience size'),
  pitch: field(2000).refine(value => value.length >= 10, 'Tell us a little more'),
}).strict();

export const receiptSchema = z.object({
  id: z.string().uuid(),
  status: z.enum(['pending', 'approved', 'declined']),
  created_at: z.string().datetime({offset:true}),
});
