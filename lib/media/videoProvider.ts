import Replicate from 'replicate';
import { env } from '@/lib/env';

// Persist only this selector. A new override must not redirect an in-flight job.
export type ReactionCredential = 'gif' | 'shared';

export function reactionCredential(): ReactionCredential {
  return env.REPLICATE_API_TOKEN_GIF ? 'gif' : 'shared';
}

export function videoToken(credential?: ReactionCredential | null) {
  switch (credential) {
    case 'gif': return env.REPLICATE_API_TOKEN_GIF;
    case 'shared': return env.REPLICATE_API_TOKEN;
    case undefined:
    case null: return env.REPLICATE_API_TOKEN_VIDEO || env.REPLICATE_API_TOKEN;
    default: throw new Error('Unknown video credential');
  }
}

export function videoProvider(credential?: ReactionCredential | null) {
  const token = videoToken(credential);
  if (!token) throw new Error('Video generation provider is not configured');
  return new Replicate({ auth: token });
}
