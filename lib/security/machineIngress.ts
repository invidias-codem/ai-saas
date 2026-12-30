import { env } from '@/lib/env';

// The registry only delegates transport. Header presence is never authorization.
// Hold Clerk provisioning, PayPal, Zapier and the delta audit worker until their
// ledger, replay and tenant contracts are qualified.
export function delegatesToMachineVerifier(path: string, req: Request): boolean {
  const { method, headers } = req;
  switch (path) {
    case '/api/webhooks/github':
      return method === 'POST' && env.ENABLE_GITHUB_PUSH_INGRESS === 'true' &&
        !!env.GITHUB_APP_WEBHOOK_SECRET?.trim() && !!env.INNGEST_EVENT_KEY?.trim() &&
        /^sha256=[a-f0-9]{64}$/.test(headers.get('x-hub-signature-256') ?? '');
    case '/api/documents/worker':
      return method === 'POST' && env.ENABLE_DOCUMENT_ARCHIVAL_INGRESS === 'true' &&
        !!env.QSTASH_CURRENT_SIGNING_KEY?.trim() && !!env.NEXT_PUBLIC_APP_URL &&
        !!headers.get('upstash-signature')?.trim();
    case '/api/inngest':
      return env.ENABLE_INNGEST_INGRESS === 'true' && !!env.INNGEST_SIGNING_KEY?.trim() &&
        (method === 'GET' || method === 'PUT' || (method === 'POST' && !!headers.get('x-inngest-signature')));
    default:
      return false;
  }
}
