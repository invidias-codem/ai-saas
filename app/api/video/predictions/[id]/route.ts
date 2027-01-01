import { auth } from '@clerk/nextjs/server';
import { getOwnedVideoJob, toVideoPrediction } from '@/lib/media/videoStore';
import { limitVideoRead } from '@/lib/media/videoReadAuth';
import { recoverVideoOnce, recoveryState } from '@/lib/media/videoRecovery';

export const maxDuration = 120;
type Context = { params: Promise<{ id: string }> };

export function GET(request: Request, context: Context) {
  return status(request, context, false);
}

export function POST(request: Request, context: Context) {
  if (request.headers.get('X-Video-Recovery') !== '1' ||
      request.headers.get('Origin') !== new URL(request.url).origin) {
    return Response.json({ error: 'Forbidden' }, { status: 403 });
  }
  return status(request, context, true);
}

async function status(request: Request, { params }: Context, recover: boolean) {
  const { userId } = await auth();
  if (!userId) return Response.json({ error: 'Unauthorized' }, { status: 401 });
  const limited = await limitVideoRead(request, userId);
  if (limited) return limited;
  try {
    const { id } = await params;
    if (!/^[a-zA-Z0-9_-]{1,128}$/.test(id)) return Response.json({ error: 'Video not found' }, { status: 404 });
    let job = await getOwnedVideoJob(userId, id);
    if (!job) return Response.json({ error: 'Video not found' }, { status: 404 });
    // GET remains read-only. POST can reconcile one existing prediction only.
    if (recover && recoveryState(job) === 'available') {
      await recoverVideoOnce(job);
      job = await getOwnedVideoJob(userId, id);
      if (!job) return Response.json({ error: 'Video not found' }, { status: 404 });
    }
    return Response.json({ ...toVideoPrediction(job), recovery: recoveryState(job) }, {
      headers: { 'Cache-Control': 'private, no-store', Vary: 'Cookie, Authorization' },
    });
  } catch {
    console.error('[VIDEO_STATUS_READ_FAILED]');
    return Response.json({ error: 'Unable to read video status' }, { status: 503 });
  }
}
