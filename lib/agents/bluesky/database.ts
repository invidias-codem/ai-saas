import { supabaseAdmin } from '@/lib/supabaseClient';

// Never use the general client here. A public key can return an empty
// history even when RLS is hiding prior actions and their budget usage.
export function requireBlueskyAdmin() {
  if (!supabaseAdmin) {
    throw new Error('Bluesky requires a server-side Supabase credential');
  }
  return supabaseAdmin;
}
