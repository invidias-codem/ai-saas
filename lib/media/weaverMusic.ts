import { randomUUID } from 'node:crypto';
import { Redis } from '@upstash/redis';
import Replicate from 'replicate';
import { env } from '@/lib/env';
import { models } from '@/lib/ucol/routing/adaptiveGeneration';

export const MUSICGEN_VERSION =
  "671ac645ce5e552cc63a54a2bbff63fcf798043055d2dac5fc9e36a837eedcfb";

export function musicToken() {
  return env.REPLICATE_API_TOKEN_MUSIC || env.REPLICATE_API_TOKEN;
}

// Use an opaque, owner-scoped handle rather than exposing a provider ID.
// Replicate's temporary audio may expire after an hour.
export async function bindMusic(redis: Redis, owner: string, prediction: string, kind?: 'musicgen') {
  const id = 'wvr_' + randomUUID();
  const stored = await redis.set('weaver:audio:' + owner + ':' + id, { prediction, kind }, { ex: 3600, nx: true });
  if (!stored) throw new Error('Audio binding failed');
  return id;
}

export async function readMusic(owner: string, id: string) {
  const missing = () => Response.json({ error: 'Audio unavailable or expired' }, { status: 404 });
  if (!/^wvr_[a-f0-9-]{36}$/.test(id)) return missing();
  const row = await Redis.fromEnv().get<{ prediction: string; kind?: 'musicgen' }>('weaver:audio:' + owner + ':' + id);
  if (!row?.prediction || !/^[a-zA-Z0-9_-]{1,128}$/.test(row.prediction)) return missing();
  const token = musicToken();
  if (!token) return missing();
  const result = await new Replicate({ auth: token }).predictions.get(row.prediction);
  if (row.kind === 'musicgen' ? result.version !== MUSICGEN_VERSION : result.model !== models.music.id) {
    return missing();
  }
  const output = result.status === 'succeeded' ? result.output : undefined;
  if (result.status === 'succeeded' && !isDeliveryUrl(output)) return missing();
  return Response.json({ status: result.status, output }, { headers: { 'Cache-Control': 'private, no-store' } });
}

export function isDeliveryUrl(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password && !url.port &&
      (url.hostname === 'replicate.delivery' || url.hostname.endsWith('.replicate.delivery'));
  } catch { return false; }
}
