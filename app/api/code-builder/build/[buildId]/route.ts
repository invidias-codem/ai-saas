// app/api/code-builder/build/[buildId]/route.ts
// Product-boundary read endpoint for durable Code Builder state.
// The browser reads Lattice's durable build state through this endpoint.
// Do not expose Trigger's run API as the product API.

import { requireAuth, handleAuthError } from '@/lib/security/apiAuth';
import { getBuild } from '@/lib/code-builder/buildStore';
import { hasBuildArtifacts } from '@/lib/code-builder/buildArtifacts';
import type { BuildStatus, BuildPhase } from '@/lib/code-builder/buildStore';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

interface BuildStatusResponse {
  buildId: string;
  status: BuildStatus;
  phase: BuildPhase;
  progress: number;
  error: {
    code: string | null;
    message: string;
  } | null;
  createdAt: string;
  startedAt: string | null;
  completedAt: string | null;
  updatedAt: string | null;
  artifactsMissing: boolean;
  /** Owner-authorized checkpoints, including partial output on failure. */
  plan?: unknown | null;
  files?: unknown | null;
}

export async function GET(
  req: Request,
  { params }: { params: Promise<{ buildId: string }> }
) {
  try {
    const user = await requireAuth();
    const { buildId } = await params;

    if (!buildId) {
      return Response.json({ error: 'Missing buildId' }, { status: 400 });
    }

    const row = await getBuild(buildId, user.userId);

    if (!row) {
      // Do not reveal whether a build exists for another user.
      // Return 404 for both "not found" and "not owned by user".
      return Response.json(
        { error: 'Build not found' },
        { status: 404 }
      );
    }

    // Authorization: user may only retrieve their own build
    if (row.user_id !== user.userId) {
      // Same 404 response to avoid existence disclosure
      return Response.json(
        { error: 'Build not found' },
        { status: 404 }
      );
    }

    // Clients that already hold this artifact version need only the small
    // status DTO. A reload omits the cursor and gets the complete snapshot.
    const artifactVersion = new URL(req.url).searchParams.get('artifactVersion');
    const includeArtifacts = !row.updated_at || artifactVersion !== row.updated_at;
    const response: BuildStatusResponse = {
      buildId: row.build_id,
      status: row.status,
      phase: row.phase,
      progress: row.progress,
      error: row.error_code || row.error_message
        ? {
            code: row.error_code ?? null,
            message: row.error_message || 'Build failed',
          }
        : null,
      createdAt: row.created_at ?? new Date().toISOString(),
      startedAt: row.started_at ?? null,
      completedAt: row.completed_at ?? null,
      updatedAt: row.updated_at ?? null,
      artifactsMissing: row.status === 'completed' && !hasBuildArtifacts(row.plan_json, row.files_json),
      ...(includeArtifacts ? { plan: row.plan_json ?? null, files: row.files_json ?? null } : {}),
    };

    return Response.json(response, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error: any) {
    const authResponse = handleAuthError(error);
    if (authResponse) return authResponse;
    console.error('[UCOL:Build] GET error:', error);
    return Response.json({ error: 'Internal Server Error', details: error?.message }, { status: 500 });
  }
}
