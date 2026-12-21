/**
 * Resolve the main database backend credential. Never pass it to browser code.
 * A present but invalid modern key must not silently fall back to the old key.
 * The legacy slot remains compatible with existing deployments and SDK fixtures;
 * actual server authorization is verified by the protected Data API probe.
 */
export function resolveSupabaseBackendCredential(input: {
  SUPABASE_SECRET_KEY?: string;
  SUPABASE_SERVICE_ROLE_KEY?: string;
  NEXT_PUBLIC_SUPABASE_ANON_KEY?: string;
}): { key: string; source: 'secret' | 'legacy' } | null {
  if (typeof window !== 'undefined') return null;
  const modern = input.SUPABASE_SECRET_KEY;
  const legacy = input.SUPABASE_SERVICE_ROLE_KEY;
  const isPublic = (key: string) =>
    key.startsWith('sb_publishable_') || key === input.NEXT_PUBLIC_SUPABASE_ANON_KEY;

  if (modern !== undefined) {
    if (!/^sb_secret_[A-Za-z0-9_-]+$/.test(modern) || isPublic(modern)) return null;
    return { key: modern, source: 'secret' };
  }
  if (!legacy || /\s/.test(legacy) || isPublic(legacy)) return null;
  return { key: legacy, source: 'legacy' };
}
