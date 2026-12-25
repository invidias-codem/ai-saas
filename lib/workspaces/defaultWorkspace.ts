// lib/workspaces/defaultWorkspace.ts
// Shared find-or-create logic for a user's default workspace.
// Consumed by both the API route (app/api/workspaces/default/route.ts)
// and the server-side /dashboard redirect, so behavior stays identical.

import { ensureDefaultOperatingProfile } from '@/lib/workspaces/operatingProfiles';
import { attachOperatingProfiles } from '@/lib/workspaces/query';

export async function getDefaultWorkspace(userId: string) {
  const { supabaseAdmin } = await import('@/lib/supabaseClient');
  if (!supabaseAdmin) {
    // Log only categorical evidence from the actual dashboard server runtime.
    // Never log keys, URL values, user identifiers, or provider response bodies.
    const { resolveSupabaseBackendCredential } = await import('@/lib/supabaseBackendCredential');
    const input = {
      SUPABASE_SECRET_KEY: process.env.SUPABASE_SECRET_KEY,
      SUPABASE_SERVICE_ROLE_KEY: process.env.SUPABASE_SERVICE_ROLE_KEY,
      NEXT_PUBLIC_SUPABASE_ANON_KEY: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
    };
    const modern = input.SUPABASE_SECRET_KEY;
    const source = resolveSupabaseBackendCredential(input)?.source ?? null;
    console.error('[dashboard-db-config]', {
      url_present: Boolean(process.env.NEXT_PUBLIC_SUPABASE_URL),
      modern_present: modern !== undefined,
      modern_nonempty: Boolean(modern),
      modern_format_valid: typeof modern === 'string' && /^sb_secret_[A-Za-z0-9_-]+$/.test(modern),
      modern_matches_public: Boolean(modern && modern === input.NEXT_PUBLIC_SUPABASE_ANON_KEY),
      legacy_present: Boolean(input.SUPABASE_SERVICE_ROLE_KEY),
      browser_guard_active: typeof window !== 'undefined',
      credential_source: source,
      admin_client_initialized: false,
    });
    throw new Error('Database configuration missing');
  }

  const defaultProfile = await ensureDefaultOperatingProfile(userId);

  let { data, error } = await supabaseAdmin
    .from('workspaces')
    .select('*')
    .eq('user_id', userId)
    .eq('is_default', true)
    .maybeSingle();

  if (error) throw error;

  if (!data) {
    const { data: created, error: createError } = await supabaseAdmin
      .from('workspaces')
      .insert({
        user_id: userId,
        name: 'My Workspace',
        slug: 'my-workspace',
        description: 'Your default Tech Genie workspace',
        kind: 'personal',
        status: 'active',
        is_default: true,
        onboarding_state: 'starter',
        default_operating_profile_id: defaultProfile.id,
      })
      .select('*')
      .single();

    if (createError) throw createError;
    data = created;

    await supabaseAdmin.from('workspace_state').upsert({
      workspace_id: data.id,
      last_open_tab: 'overview',
    });
  }

  const [workspace] = await attachOperatingProfiles(userId, [data]);
  return workspace;
}
