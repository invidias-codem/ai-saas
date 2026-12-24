import { AuthenticationError, AuthorizationError, getClientIP, handleAuthError, requireAuth } from './apiAuth';
import { limitApiEndpoint } from './rateLimit';

// A Clerk user is not an enrolled, attested device. Keep legacy clients from
// picking up commands or asserting completion until D14 can verify the issuer,
// device grant, approval revision and an unexpired claim in one transaction.
export async function holdRelayCommand(req: Request, action: 'query' | 'mutation') {
  try {
    const { userId } = await requireAuth();
    const limit = await limitApiEndpoint(userId, getClientIP(req), action);
    if (!limit.success) return Response.json({ error: 'Too many requests' }, { status: 429 });
  } catch (err) {
    if (err instanceof AuthenticationError || err instanceof AuthorizationError) return handleAuthError(err);
    return Response.json({ error: 'Authorization unavailable' }, { status: 503 });
  }
  return Response.json({ error: 'Device commands unavailable' }, {
    status: 503, headers: { 'Cache-Control': 'no-store' },
  });
}
