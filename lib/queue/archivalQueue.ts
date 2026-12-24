import { Client } from '@upstash/qstash';
import { env } from '@/lib/env';

// Construct before claiming any documents. Only the signed worker in D02
// accepts this transport. No unsigned fallback, including on a developer host.
export function createArchivalQueue() {
  const token = env.QSTASH_TOKEN?.trim();
  const base = env.NEXT_PUBLIC_APP_URL;
  if (!token || !base || !env.QSTASH_CURRENT_SIGNING_KEY?.trim() ||
      env.ENABLE_DOCUMENT_ARCHIVAL_INGRESS !== 'true') return null;
  const origin = new URL(base);
  if (origin.protocol !== 'https:' || origin.username || origin.password) return null;
  const url = new URL('/api/documents/worker', origin).href;
  const qstash = new Client({ token });
  return async (documentId: string) => {
    const receipt = await qstash.publishJSON({ url, body: { documentId }, retries: 3 });
    if (typeof receipt?.messageId !== 'string' || !receipt.messageId.trim()) {
      throw new Error('Missing archival queue receipt');
    }
    return receipt.messageId;
  };
}
