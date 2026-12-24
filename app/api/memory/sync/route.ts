import { requireAuth, handleAuthError } from '@/lib/security/apiAuth';

// Legacy vector writes have no durable work receipt or qualified retry path.
// Do not generate placeholder vectors, read user content or schedule detached work.
export async function POST() {
  try {
    await requireAuth();
  } catch (error) {
    return handleAuthError(error);
  }
  return Response.json({ error: 'Memory indexing unavailable' }, {
    status: 503, headers: { 'Cache-Control': 'no-store' },
  });
}
