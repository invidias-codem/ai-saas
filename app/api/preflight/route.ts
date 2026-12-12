import { NextResponse } from "next/server";
import { env } from "@/lib/env";
import { createClient } from "@supabase/supabase-js";
import { resolveSupabaseBackendCredential } from "@/lib/supabaseBackendCredential";
import { audit } from "@/lib/security/auditLog";
import { checkLicense } from "@/lib/api/license";
import { timingSafeEqual } from "crypto";

export const dynamic = 'force-dynamic';

// Helper to safely represent env presence without leaking values
function configured(value: unknown): boolean {
  return Boolean(value);
}

// Timing-safe credential comparison. Returns false for missing or length-mismatched
// inputs without leaking timing information about the secret content.
function timingSafeCredentialCompare(got: string | null, expected: string): boolean {
  if (got === null) return false;
  const abuf = Buffer.from(got, "utf8");
  const bbuf = Buffer.from(expected, "utf8");
  if (abuf.length !== bbuf.length) return false;
  return timingSafeEqual(abuf, bbuf);
}

export async function GET(request: Request) {
  // Authentication exclusively through Authorization Bearer header.
  // Query-string (?secret=) authentication is rejected.
  const authHeader = request.headers.get("authorization");
  const bearerToken = authHeader?.startsWith("Bearer ") ? authHeader.slice(7) : null;

  // Protect the route — deny before any privileged database access.
  if (!env.PREFLIGHT_SECRET || bearerToken === null) {
    return new NextResponse("Unauthorized", { status: 401, headers: { "Cache-Control": "no-store" } });
  }

  if (!timingSafeCredentialCompare(bearerToken, env.PREFLIGHT_SECRET)) {
    return new NextResponse("Unauthorized", { status: 401, headers: { "Cache-Control": "no-store" } });
  }

  const credential = resolveSupabaseBackendCredential(env);
  const required_env = {
    NEXT_PUBLIC_SUPABASE_URL: configured(env.NEXT_PUBLIC_SUPABASE_URL),
    SUPABASE_SERVICE_ROLE_KEY: configured(env.SUPABASE_SERVICE_ROLE_KEY),
    SUPABASE_SECRET_KEY: configured(env.SUPABASE_SECRET_KEY),
    NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY: configured(env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY),
    CLERK_SECRET_KEY: configured(env.CLERK_SECRET_KEY),
    GOOGLE_API_KEY: configured(env.GOOGLE_API_KEY),
    LATTICE_INSTANCE_ID: configured(env.LATTICE_INSTANCE_ID),
  };

  const db_configured = !!env.NEXT_PUBLIC_SUPABASE_URL && !!credential;
  const auth_configured = !!env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY && !!env.CLERK_SECRET_KEY;
  const ai_configured = !!env.GOOGLE_API_KEY;

  let db_reachable = false;
  if (db_configured && env.NEXT_PUBLIC_SUPABASE_URL && credential) {
    try {
      const supabase = createClient(env.NEXT_PUBLIC_SUPABASE_URL, credential.key, {
        auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
      });
      // Production catalog verified: service_role may SELECT id; anon/authenticated may not.
      // HEAD returns no row bodies and does not require a non-empty table.
      const { error, status } = await supabase.from('acquisition_requests').select('id', { head: true }).limit(1);
      // A PostgREST authentication/configuration error resolves without throwing.
      // Presence of a client is not proof of a valid service-role key.
      // postgrest-js 2.108.2 can normalize an empty HTTP 404 to 204 with no error.
      // Only the successful SELECT statuses qualify this read-only readiness probe.
      db_reachable = !error && (status === 200 || status === 206);
    } catch (e) {
      db_reachable = false;
    }
  }
  let license_configured = false;
  let license_status: { tier: string; features: string[]; maxSeats: number; maxNodes: number } | null = null;
  if (env.LATTICE_INSTANCE_ID) {
    const license = await checkLicense(env.LATTICE_INSTANCE_ID);
    if (license) {
      license_configured = true;
      license_status = {
        tier: license.tier,
        features: license.featureGates,
        maxSeats: license.maxSeats,
        maxNodes: license.maxNodes,
      };
    }
  }

  const isHealthy = db_configured && auth_configured && ai_configured && db_reachable;

  const status = {
    mode_a_active: env.DEPLOYMENT_MODE === "A",
    db_configured,
    auth_configured,
    ai_configured,
    db_reachable,
    db_credential_source: credential?.source ?? null,
    license_configured,
    license_status,
    required_env,
    timestamp: new Date().toISOString(),
  };

  void audit('preflight.check', 'system', {
    healthy: isHealthy,
    db_configured,
    auth_configured,
    license_configured,
  });

  return NextResponse.json(status, {
    status: isHealthy ? 200 : 503,
    headers: { 'Cache-Control': 'no-store' },
  });
}
