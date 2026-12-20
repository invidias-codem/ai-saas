import { supabaseAdmin } from '@/lib/supabaseClient';
import { requireCreationPlan, PlanAuthorizationError } from '@/lib/security/creationPlan';
import { conversationAccessFilter } from '@/lib/conversations/routing';
import type { Access } from '@/components/weaver-genesis/Continuity';

export async function weaverAccess(userId: string): Promise<Access> {
  try {
    await requireCreationPlan(userId);
    if (!supabaseAdmin) return { kind: 'unavailable' };
    // Only metadata for the picker. Do not load transcripts into Discover.
    const [spaces, recent] = await Promise.all([
      supabaseAdmin.from('workspaces').select('id, name').eq('user_id', userId)
        .order('is_default', { ascending: false }).order('updated_at', { ascending: false }),
      supabaseAdmin.from('conversations').select('id, title, workspace_id')
        .eq('user_id', userId).eq('is_deleted', false).eq('is_archived', false)
        .order('updated_at', { ascending: false }).limit(50),
    ]);
    if (spaces.error || recent.error) return { kind: 'unavailable' };
    const workspaces = (spaces.data ?? []).map(w => ({ id: w.id, name: w.name }));
    const allowed = new Set(workspaces.map(w => w.id));
    const conversations = (recent.data ?? [])
      .filter(c => c.workspace_id && allowed.has(c.workspace_id))
      .map(c => ({ id: c.id, title: c.title || 'Untitled conversation', workspaceId: c.workspace_id }));
    return { kind: 'premium', history: { workspaces, conversations } };
  } catch (error) {
    return { kind: error instanceof PlanAuthorizationError ? 'free' : 'unavailable' };
  }
}

// Call only after requireCreationPlan, including for bookmarked URLs.
//
// Workspace isolation: three conditions are distinguished:
//  1. Owned conversation with a genuinely null workspace_id → not recoverable
//     via Genesis (returns null). Documented usability limitation.
//  2. Owned conversation with a valid, owned workspace → returned normally.
//  3. Conversation referencing a missing or unauthorized workspace → fail closed
//     (returns null) before any model execution, retrieval, generation dispatch
//     or credit consumption can occur.
//
// Workspace-less conversation recovery cannot be safely qualified today and is
// intentionally left as a documented limitation rather than a fail-open path.
export async function findOwnedWeaverThread(userId: string, id: string) {
  const filter = conversationAccessFilter(id, userId);
  if (!filter || !id) return null;
  if (!supabaseAdmin) throw new Error('Conversation service unavailable');
  const { data, error } = await supabaseAdmin.from('conversations')
    .select('id, title, workspace_id, operating_profile_id')
    .eq('id', filter.id).eq('user_id', filter.user_id)
    .eq('is_deleted', false).eq('is_archived', false).maybeSingle();
  if (error) throw new Error('Conversation lookup failed');
  if (!data?.workspace_id) return null;
  const space = await supabaseAdmin.from('workspaces').select('id, name, default_operating_profile_id')
    .eq('id', data.workspace_id).eq('user_id', userId).maybeSingle();
  if (space.error) throw new Error('Workspace lookup failed');
  if (!space.data) return null; // missing or unauthorized workspace — fail closed
  return { id: data.id, title: data.title, workspace: space.data, profileId: data.operating_profile_id ?? space.data.default_operating_profile_id };
}

// A failed title write cannot turn an accepted provider call into a retry.
export async function touchNote(owner: string, thread: { id: string; title: string | null }, prompt: unknown) {
  const filter = conversationAccessFilter(thread.id, owner);
  if (!filter || !supabaseAdmin) return;
  const title = thread.title === 'New note' && typeof prompt === 'string'
    ? Array.from(prompt.replace(/\s+/g, ' ').trim()).slice(0, 72).join('') : '';
  try {
    const update = supabaseAdmin.from('conversations')
      .update({ updated_at: new Date().toISOString(), ...(title ? { title } : {}) })
      .eq('id', filter.id).eq('user_id', filter.user_id).eq('is_deleted', false).eq('is_archived', false);
    // Never overwrite a concurrent rename.
    const { error } = await (title ? update.eq('title', 'New note') : update);
    if (error) console.warn('[Weaver] Note listing could not be refreshed');
  } catch {
    console.warn('[Weaver] Note listing could not be refreshed');
  }
}
