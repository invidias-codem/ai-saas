
import { createClient } from '@supabase/supabase-js';
import { resolveSupabaseBackendCredential } from './supabaseBackendCredential';

// Retrieve credentials from environment variables
// Note: In Next.js, use process.env.NEXT_PUBLIC_... for client-side keys if needed, 
// but for RAG/Memory, we prefer server-side operations with the Service Role Key if possible,
// or at least the anon key with proper RLS.
// Retreive credentials
const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
const supabaseServiceKey = resolveSupabaseBackendCredential({
    SUPABASE_SECRET_KEY: process.env.SUPABASE_SECRET_KEY,
    SUPABASE_SERVICE_ROLE_KEY: process.env.SUPABASE_SERVICE_ROLE_KEY,
    NEXT_PUBLIC_SUPABASE_ANON_KEY: supabaseAnonKey,
})?.key;

if (!supabaseUrl || (!supabaseAnonKey && !supabaseServiceKey)) {
    console.warn('⚠️ Supabase credentials missing. RAG features will be disabled.');
}

// Default client (Server-side: uses Service Role if available for full access)
// Client-side: uses Anon key (Service Role is undefined in browser)
const supabaseKey = (typeof window === 'undefined' && supabaseServiceKey)
    ? supabaseServiceKey
    : supabaseAnonKey;

export const supabase = (supabaseUrl && supabaseKey)
    ? createClient(supabaseUrl, supabaseKey)
    : {
        from: () => ({
            select: () => ({ eq: () => ({ single: () => ({ data: null, error: 'Supabase not configured' }), order: () => ({ limit: () => ({ single: () => ({ data: null }) }) }) }) }),
            insert: () => ({ select: () => ({ single: () => ({ data: null, error: 'Supabase not configured' }) }) }),
        }),
        rpc: () => ({ data: [], error: 'Supabase not configured' }),
        channel: () => ({
            on: () => ({ subscribe: () => { } }),
            subscribe: () => { }
        })
    } as any;

// Explicit Admin Client (for clear usage in backend routes)
export const supabaseAdmin = (supabaseUrl && supabaseServiceKey)
  ? createClient(supabaseUrl, supabaseServiceKey, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } })
  : null; // Do not fallback to anon client, as this hides configuration errors and causes RLS issues

// ── Sovereign AI Telemetry dedicated instance (Q3 DECIDED 2026-07-12) ──
// Telemetry is written to a STRICTLY ISOLATED Supabase instance so high-volume
// multi-agent audit writes cannot starve the main transactional DB (auth,
// payments, core logic). Separate env vars; null when not configured.
const telemetryUrl = process.env.SUPABASE_TELEMETRY_URL;
const telemetryServiceKey = typeof window === 'undefined' ? process.env.SUPABASE_TELEMETRY_SERVICE_ROLE : undefined;

export const supabaseTelemetryAdmin = (telemetryUrl && telemetryServiceKey)
  ? createClient(telemetryUrl, telemetryServiceKey)
  : null;


