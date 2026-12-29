import { auth } from '@clerk/nextjs/server';
import { z } from 'zod';
import { env } from '@/lib/env';
import { getClientIP } from '@/lib/security/apiAuth';
import { PlanAuthorizationError, requireCreationPlan } from '@/lib/security/creationPlan';
import { limitApiEndpoint } from '@/lib/security/rateLimit';
import { findOwnedWeaverThread } from '@/lib/conversations/weaver';
import { supabaseAdmin } from '@/lib/supabaseClient';

export const dynamic = 'force-dynamic';
const query = z.object({
  conversation_id: z.string().uuid(),
  run_id: z.string().uuid(),
  last_event_id: z.string().regex(/^(0|[1-9][0-9]{0,15})$/).default('0').transform(Number).refine(Number.isSafeInteger),
}).strict();

const failure = (status: number) => Response.json({ error: 'Run history unavailable' },
  { status, headers: { 'Cache-Control': 'private, no-store' } });

// Legacy task and trace IDs were caller-controlled. Only a committed run can
// anchor a resume. Never enter generation or replay raw tool/agent payloads.
export async function GET(req: Request) {
  try {
    if (!/^Bearer \S+$/.test(req.headers.get('authorization') ?? '')) return failure(401);
    const key = await auth({ acceptsToken: 'api_key' });
    if (!key.isAuthenticated || !key.userId || key.orgId) return failure(401);
    if (!key.scopes.includes('cli:read')) return failure(403);
    if (!(await limitApiEndpoint(key.userId, getClientIP(req), 'query')).success) return failure(429);
    if (env.ENABLE_CONVERSATION_CONTINUITY !== 'true' || env.ENABLE_CLI_RUN_READ !== 'true') return failure(503);
    const params = new URL(req.url).searchParams;
    if (new Set(params.keys()).size !== params.size) return failure(400);
    const parsed = query.safeParse(Object.fromEntries(params));
    if (!parsed.success) return failure(400);
    const { conversation_id, run_id, last_event_id } = parsed.data;
    await requireCreationPlan(key.userId);
    const thread = await findOwnedWeaverThread(key.userId, conversation_id);
    if (!thread?.workspace.id) return failure(404);
    if (!supabaseAdmin) return failure(503);
    const run = await supabaseAdmin.from('conversation_runs').select('status,last_event_sequence')
      .eq('user_id', key.userId).eq('workspace_id', thread.workspace.id)
      .eq('conversation_id', conversation_id).eq('id', run_id).maybeSingle();
    if (run.error) return failure(503);
    if (!run.data) return failure(404);
    const end = run.data.last_event_sequence;
    if (!Number.isSafeInteger(end) || last_event_id > end) return failure(409);

    const events = await supabaseAdmin.from('conversation_run_events').select('event_sequence,event_kind')
      .eq('run_id', run_id).gt('event_sequence', last_event_id).lte('event_sequence', end)
      .order('event_sequence', { ascending: true }).limit(100);
    if (events.error || !events.data) return failure(503);
    let cursor = last_event_id;
    const frames: string[] = [];
    for (const row of events.data) {
      if (row.event_sequence !== cursor + 1 || row.event_sequence > end) return failure(409);
      cursor = row.event_sequence;
      frames.push(`id: ${cursor}\nevent: progress\ndata: ${JSON.stringify({ kind: row.event_kind })}\n\n`);
    }
    if (cursor < end && events.data.length < 100) return failure(409);
    // A bounded snapshot always closes. A client must reauthorize each page.
    const page = { runId: run_id, status: run.data.status, cursor, more: cursor < end };
    frames.push(`event: snapshot\ndata: ${JSON.stringify(page)}\n\n`);
    return new Response(frames.join(''), {
      headers: { 'Content-Type': 'text/event-stream', 'Cache-Control': 'private, no-store' },
    });
  } catch (err) {
    return failure(err instanceof PlanAuthorizationError ? 403 : 503);
  }
}
