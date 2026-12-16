import { redirect } from 'next/navigation';
import { auth } from '@clerk/nextjs/server';
import { supabaseAdmin } from '@/lib/supabaseClient';
import { requireCreationPlan, PlanAuthorizationError } from '@/lib/security/creationPlan';
import { ensureDefaultOperatingProfile } from '@/lib/workspaces/operatingProfiles';
import { getDefaultWorkspace } from '@/lib/workspaces/defaultWorkspace';
import { resolveWorkspaceForNewConversation } from '@/lib/conversations/routing';

export const dynamic = 'force-dynamic';

/**
 * Fat route handler: creates a fresh, workspace-scoped conversation and
 * redirects into it. Guarantees a blank slate (never reuses last-open),
 * stamps workspace_id + operating_profile_id, and updates the workspace
 * "last open" pointer so the slice-2 resolver chain stays consistent.
 *
 * Supports ?workspaceId=<id> to scope creation to a non-default workspace.
 */
interface RouteContext {
  params: Promise<{ locale: string }>;
}

export async function GET(req: Request, { params }: RouteContext) {
  const { locale } = await params;
  const { userId } = await auth();

  if (!userId) {
    redirect(`/${locale}/sign-in`);
  }
  const { searchParams } = new URL(req.url);
  const weaver = searchParams.get('surface') === 'weaver';
  if (weaver) {
    try {
      await requireCreationPlan(userId);
    } catch (error) {
      if (error instanceof PlanAuthorizationError) redirect(`/${locale}/weaver/genesis#history`);
      throw error;
    }
  }
  if (!supabaseAdmin) {
    if (weaver) redirect(`/${locale}/weaver/genesis#history`);
    console.error('[Conversation:New] Supabase admin not configured');
    redirect(`/${locale}/dashboard`);
  }

  const requestedWorkspaceId = searchParams.get('workspaceId');

  // Resolve target workspace: explicit param (validated for ownership) or default.
  let requestedWorkspaceOwned: { id: string; default_operating_profile_id: string | null } | null = null;

  if (requestedWorkspaceId) {
    const { data } = await supabaseAdmin
      .from('workspaces')
      .select('id, default_operating_profile_id')
      .eq('id', requestedWorkspaceId)
      .eq('user_id', userId)
      .maybeSingle();
    requestedWorkspaceOwned = data;
  }

  // An expired workspace selection must never silently switch a Weaver chat.
  if (weaver && requestedWorkspaceId !== null && !requestedWorkspaceOwned) redirect(`/${locale}/weaver/genesis#history`);
  const defaultWorkspace = requestedWorkspaceOwned
    ? null
    : await getDefaultWorkspace(userId);

  const workspace = resolveWorkspaceForNewConversation({
    requestedWorkspaceId,
    requestedWorkspaceOwned,
    defaultWorkspace,
  });

  if (!workspace) {
    redirect(`/${locale}/onboarding`);
  }

  const profileId = workspace.default_operating_profile_id ||
    (weaver ? (await ensureDefaultOperatingProfile(userId)).id : null);
  const { data: conversation, error } = await supabaseAdmin
    .from('conversations')
    .insert({
      user_id: userId,
      workspace_id: workspace.id,
      operating_profile_id: profileId,
      title: weaver ? 'New note' : 'New Conversation',
      is_deleted: false,
      is_archived: false,
    })
    .select('id')
    .single();

  if (error || !conversation) {
    if (weaver) redirect(`/${locale}/weaver/genesis#history`);
    console.error('[Conversation:New] Error creating conversation:', error);
    redirect(`/${locale}/dashboard`);
  }

  await supabaseAdmin.from('workspace_state').upsert({
    workspace_id: workspace.id,
    last_open_conversation_id: conversation.id,
    last_open_tab: 'conversation',
  });

  if (weaver) redirect(`/${locale}/weaver/genesis/conversation/${conversation.id}`);
  redirect(`/${locale}/conversation/${conversation.id}`);
}
