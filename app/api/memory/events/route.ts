import { requireAuth, handleAuthError, getClientIP } from '@/lib/security/apiAuth';
import { requireWorkspacePermission } from '@/lib/security/workspaceAccess';
import { limitApiEndpoint } from '@/lib/security/rateLimit';
import { audit } from '@/lib/security/auditLog';
import { MemoryEventSchema } from '@/lib/memory/memoryEventSchema';
import { supabaseAdmin } from '@/lib/supabaseClient';

const reply = (value: unknown, status = 200) =>
  Response.json(value, { status, headers: { 'Cache-Control': 'private, no-store' } });
const unavailable = () => reply({ error: 'Memory events unavailable' }, 503);

async function events(req: Request, write: boolean) {
  let user;
  try {
    user = await requireAuth();
  } catch (error) {
    return handleAuthError(error);
  }
  const { userId } = user;
  try {
    const rate = await limitApiEndpoint(userId, getClientIP(req), write ? 'mutation' : 'query');
    if (!rate.success) return reply({ error: 'Too many requests' }, 429);
    if (!supabaseAdmin) return unavailable();
    const query = new URL(req.url).searchParams;

    if (write) {
      const parsed = MemoryEventSchema.strict().safeParse(await req.json().catch(() => null));
      if (!parsed.success) return reply({ error: 'Invalid memory event' }, 400);
      // A delayed event from a different signed-in account must never be reassigned.
      const { userId: sender, workspaceId, createdAt: _createdAt, ...payload } = parsed.data;
      if (!sender || sender !== userId) return reply({ error: 'Invalid account' }, 403);
      if (workspaceId) await requireWorkspacePermission(userId, workspaceId, 'memory:write');
      const { data, error } = await supabaseAdmin.from('memory_events')
        .insert({ ...payload, user_id: userId, workspace_id: workspaceId ?? null })
        .select('id').single();
      if (error?.code === '23505') return reply({ error: 'Event conflict' }, 409);
      if (error || !data?.id || (payload.id && data.id !== payload.id)) return unavailable();
      void audit('memory.event.ingested', userId, { eventId: data.id, source: payload.source }, req);
      return reply({ success: true, eventId: data.id, status: 'success' }, 201);
    }

    // Unscoped views list only personal events. Explicit workspace reads are
    // checked against current membership even for the original author.
    const workspace = MemoryEventSchema.shape.workspaceId.safeParse(query.get('workspaceId'));
    if (!workspace.success) return reply({ error: 'Invalid workspace' }, 400);
    if (workspace.data) await requireWorkspacePermission(userId, workspace.data, 'memory:read');
    const limit = Math.max(1, Math.min(200, parseInt(query.get('limit') || '', 10) || 50));
    const offset = Math.max(0, Math.min(100000, parseInt(query.get('offset') || '', 10) || 0));
    const owned = supabaseAdmin.from('memory_events').select('*').eq('user_id', userId);
    const scoped = workspace.data ? owned.eq('workspace_id', workspace.data) : owned.is('workspace_id', null);
    const { data, error } = await scoped.order('created_at', { ascending: false }).range(offset, offset + limit - 1);
    if (error || !Array.isArray(data)) return unavailable();
    const rows = data.map(row => {
      if (row.user_id !== userId || row.workspace_id !== workspace.data) throw new Error('Scope mismatch');
      const parsed = MemoryEventSchema.parse({ ...row, workspaceId: row.workspace_id, userId });
      return { ...parsed, created_at: row.created_at };
    });
    return reply({ success: true, events: rows, memoryEvents: rows });
  } catch (error) {
    if ((error as {status?: number})?.status === 403) return reply({ error: 'Forbidden' }, 403);
    return unavailable();
  }
}

export const POST = (req: Request) => events(req, true);
export const GET = (req: Request) => events(req, false);
