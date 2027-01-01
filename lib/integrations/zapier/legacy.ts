import { auth } from '@clerk/nextjs/server';

const response = (status: number, error: string) =>
  Response.json({ error }, { status, headers: { 'Cache-Control': 'no-store' } });

// Keep the separate workspace-key adapters isolated from these legacy URLs.
// Never infer an account from an OAuth callback, webhook payload or query string.
export async function unavailableOAuth() {
  const { userId } = await auth();
  if (!userId) return response(401, 'Unauthorized');
  return response(503, 'Zapier OAuth is unavailable. No account has been linked.');
}

export async function retiredWebhook() {
  return response(410, 'This legacy webhook is retired. No action was performed.');
}
