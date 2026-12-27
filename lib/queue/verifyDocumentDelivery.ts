import { Receiver } from '@upstash/qstash';
import { env } from '@/lib/env';

export async function verifyDocumentDelivery(req: Request, worker: 'worker' | 'audit-worker') {
  const currentSigningKey = env.QSTASH_CURRENT_SIGNING_KEY;
  const base = env.NEXT_PUBLIC_APP_URL;
  if (!currentSigningKey?.trim() || !base) {
    return Response.json({ error: 'Verification unavailable' }, { status: 503 });
  }
  const deny = () => Response.json({ error: 'Invalid queue signature' }, { status: 401 });
  const signature = req.headers.get('upstash-signature');
  if (!signature) return deny();
  const body = await req.text();
  try {
    const receiver = new Receiver({
      currentSigningKey,
      nextSigningKey: env.QSTASH_NEXT_SIGNING_KEY || currentSigningKey,
    });
    const url = new URL('/api/documents/' + worker, base).href;
    if (!await receiver.verify({ signature, body, url })) return deny();
  } catch {
    return deny();
  }
  try {
    const data = JSON.parse(body);
    if (data && typeof data === 'object' && !Array.isArray(data)) return data as Record<string, unknown>;
  } catch {
    // Reject malformed queue messages without logging document content.
  }
  return Response.json({ error: 'Invalid queue payload' }, { status: 400 });
}
