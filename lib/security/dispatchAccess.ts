import { z } from 'zod';
import { AuthenticationError, AuthorizationError, getClientIP, requireAuth } from './apiAuth';
import { requireCreationPlan, PlanAuthorizationError } from './creationPlan';
import { limitApiEndpoint } from './rateLimit';
import { getWorkspaceAccess } from './workspaceAccess';

const scope = z.object({ workspaceId: z.string().uuid() });

/** Shared preconditions from LOCPC-03.2B.0, also applied to elevated retry.
 * A session, workspace membership and plan do not authorize a global persona.
 */
export async function checkDispatchAccess(request: Request): Promise<Response> {
  const deny = (status: number, error: string) =>
    Response.json({ error }, { status, headers: { 'Cache-Control': 'no-store' } });
  try {
    const ip = getClientIP(request);
    if (!(await limitApiEndpoint(null, ip, 'ai')).success) return deny(429, 'Too many requests');
    const { userId } = await requireAuth();
    if (!(await limitApiEndpoint(userId, ip, 'ai')).success) return deny(429, 'Too many requests');
    await requireCreationPlan(userId);
    const input = scope.safeParse(await request.json().catch(() => null));
    if (!input.success) return deny(400, 'A workspace is required');
    const access = await getWorkspaceAccess(userId, input.data.workspaceId);
    if (!access || access.userId !== userId || access.workspaceId !== input.data.workspaceId ||
        access.role === 'viewer') return deny(403, 'Workspace unavailable');

    // No scoped persona store, server-issued single-use retry receipt or
    // Decision Plane execution grant is available. Do not call the global KV.
    return deny(503, 'Workspace dispatch is temporarily unavailable');
  } catch (err) {
    if (err instanceof AuthenticationError) return deny(401, 'Unauthorized');
    if (err instanceof AuthorizationError || err instanceof PlanAuthorizationError) {
      return deny(403, 'Premium workspace access required');
    }
    return deny(503, 'Authorization unavailable');
  }
}
