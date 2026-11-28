/**
 * Remote MCP Authorization — fail-closed authentication and authorization layer.
 *
 * Every MCP transport request is authenticated before the MCP server processes it.
 * Session identity is bound to the authenticated principal. Workspace and tenant
 * isolation are enforced per-session. Tool-specific permissions are checked on
 * every tool call. Security audit records redact credential material.
 *
 * Security model:
 *   - Authentication before initialization (MCP initialize request)
 *   - Authentication on every applicable subsequent request
 *   - Server-generated session identity bound to authenticated principal
 *   - Workspace membership verification (no default fallback)
 *   - Tool-specific discovery and execution permissions (no default allow)
 *   - Origin validation
 *   - Authorized session termination (owner only)
 *   - Cross-tenant access denial (independent tenant resolution)
 *   - Redacted security audit records
 *   - One authoritative session identifier bound to user, tenant, workspace
 *   - Transport instances reused for subsequent authorized requests
 *   - Session capacity reserved before inserting new state
 */

import { auth } from '@clerk/nextjs/server';
import { randomUUID } from 'node:crypto';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';

/** Discriminated authentication result. */
export type AuthResult =
  | { ok: true; ctx: AuthContext }
  | { ok: false; response: Response };

/** Authenticated principal context bound to an MCP session. No raw tokens stored. */
export interface AuthContext {
  userId: string;
  sessionId: string;
  workspaceId: string;
  tenantId: string;
  authenticatedAt: number;
}

/** Clerk session claims — trusted server-side source of roles/permissions. */
export interface ClerkSessionClaims {
  userId: string | null;
  roles: string[];
  permissions: string[];
  workspaceId: string | undefined;
  tenantId: string | undefined;
}

/** Tool-specific required permissions. Fail-closed: unknown tools are denied. */
const TOOL_PERMISSIONS: Record<string, string[]> = {
  'preflight.run': ['workspace:admin'],
  'license.validate_key': ['workspace:read'],
  'license.validate_payload': ['workspace:read'],
  'license.supported_tiers': ['workspace:read'],
  'platform.constants': ['workspace:read'],
};

/** Session store — in-memory for this implementation. Production uses Redis/DB. */
const sessions = new Map<
  string,
  AuthContext & { createdAt: number; lastActivity: number }
>();

/** Session TTL in milliseconds (5 minutes). */
const SESSION_TTL_MS = 300_000;

/** Maximum number of concurrent MCP sessions (bounded session counts). */
const MAX_SESSIONS = 100;

/** Authorized transport session registry — binds MCP sessions to actual transports. */
const transportRegistry = new Map<string, StreamableHTTPServerTransport>();

/** Sensitive header names redacted from audit records. */
const REDACTED_HEADERS = new Set([
  'authorization',
  'x-api-key',
  'api-key',
  'token',
  'cookie',
  'x-clerk-auth-token',
  'x-clerk-client-data',
]);

/**
 * Resolve Clerk session claims server-side. This is the trusted source of
 * the caller's roles, permissions, workspace, and tenant. Never derived from
 * request arguments.
 */
export async function resolveClerkSession(): Promise<ClerkSessionClaims> {
  const clerkAuth = await auth();
  const userId = clerkAuth.userId ?? null;
  const sessionClaims = clerkAuth.sessionClaims as
    | Record<string, unknown>
    | undefined;

  return {
    userId,
    roles: (sessionClaims?.roles as string[]) ?? [],
    permissions: (sessionClaims?.permissions as string[]) ?? [],
    workspaceId: (sessionClaims?.workspace_id as string) ?? undefined,
    tenantId: (sessionClaims?.tenant_id as string) ?? undefined,
  };
}

/**
 * Retrieve an existing session by ID. Returns null if not found or expired.
 * Also cleans up associated transport and server+transport registry on expiry.
 */
export function getSession(sessionId: string): AuthContext | null {
  const session = sessions.get(sessionId);
  if (!session) return null;
  const now = Date.now();
  if (now - session.lastActivity > SESSION_TTL_MS) {
    sessions.delete(sessionId);
    transportRegistry.delete(sessionId);
    sessionRegistry.delete(sessionId);
    return null;
  }
  return session as AuthContext;
}

/**
 * Authenticate an incoming MCP transport request.
 *
 * Fail-closed: any failure returns a discriminated failure result.
 * No session is created before authentication succeeds.
 * Existing sessions are reused only if user, workspace AND tenant all match.
 */
export async function authenticateRequest(req: {
  headers: Record<string, string | undefined> | Headers;
}): Promise<AuthResult> {
  let clerk: ClerkSessionClaims;
  try {
    clerk = await resolveClerkSession();
  } catch {
    return { ok: false, response: new Response(
      JSON.stringify({ error: 'Authentication service unavailable' }),
      { status: 503, headers: { 'Content-Type': 'application/json' } }
    )};
  }

  // Fail closed: no authenticated user
  if (!clerk.userId) {
    return { ok: false, response: new Response(JSON.stringify({ error: 'Unauthorized' }), {
      status: 401,
      headers: { 'Content-Type': 'application/json' },
    })};
  }

  // Fail closed: no workspace or tenant binding (no default fallback)
  if (!clerk.workspaceId || !clerk.tenantId) {
    return { ok: false, response: new Response(
      JSON.stringify({ error: 'No workspace or tenant binding' }),
      { status: 403, headers: { 'Content-Type': 'application/json' } }
    )};
  }

  // Extract or generate MCP session ID
  const headers = req.headers as Record<string, string | undefined> | Headers;
  const getHeader = (name: string): string | undefined => {
    const h = headers as Headers;
    if (typeof h.get === 'function') return h.get(name) ?? undefined;
    return (headers as Record<string, string | undefined>)[name];
  };

  const incomingSessionId = getHeader('mcp-session-id');
  const sessionId = incomingSessionId || randomUUID();

  // Check existing session — enforce ownership of user, workspace AND tenant.
  const now = Date.now();
  const existing = sessions.get(sessionId);
  if (existing) {
    if (now - existing.lastActivity > SESSION_TTL_MS) {
      sessions.delete(sessionId);
      transportRegistry.delete(sessionId);
    } else if (
      existing.userId !== clerk.userId ||
      existing.workspaceId !== clerk.workspaceId ||
      existing.tenantId !== clerk.tenantId
    ) {
      // Session exists but belongs to a different principal/workspace/tenant.
      return { ok: false, response: new Response(JSON.stringify({ error: 'Session ownership mismatch' }), {
        status: 403,
        headers: { 'Content-Type': 'application/json' },
      })};
    } else {
      // Same principal, workspace, tenant — reuse existing session.
      existing.lastActivity = now;
      return { ok: true, ctx: existing as AuthContext };
    }
  }

  // Reject unknown session IDs — no session creation here.
  // Sessions are only created after full authentication + capacity check
  // (see createSession). An incoming session ID that doesn't exist is invalid.
  if (incomingSessionId) {
    return { ok: false, response: new Response(JSON.stringify({ error: 'Unknown session' }), {
      status: 401,
      headers: { 'Content-Type': 'application/json' },
    })};
  }

  // New session ID generated by server — creation deferred to createSession()
  // which performs the capacity check before inserting state.
  return { ok: true, ctx: { userId: clerk.userId, sessionId, workspaceId: clerk.workspaceId, tenantId: clerk.tenantId, authenticatedAt: now } };
}

/**
 * Create a new session after capacity check. Must be called after
 * authenticateRequest returns a pending context for a new session ID.
 * Reserves capacity before inserting state — does not reject existing
 * sessions that are being reused.
 */
export function createSession(
  authResult: AuthResult,
): { session: AuthContext; allowed: boolean; reason?: string } {
  // If auth failed, return error
  if (!authResult.ok) {
    return { session: { userId: '', sessionId: '', workspaceId: '', tenantId: '', authenticatedAt: 0 }, allowed: false, reason: 'Authentication failed' };
  }

  const pendingCtx = authResult.ctx;

  // If this is an existing session being reused (not pending), just return it.
  // Note: The pending check is now handled by the absence of a pending marker.
  // Since we removed the _pending flag, we check if session already exists.
  const existing = sessions.get(pendingCtx.sessionId);
  if (existing) {
    return { session: existing, allowed: true };
  }

  // Reserve capacity before inserting new state.
  if (sessions.size >= MAX_SESSIONS) {
    return {
      session: pendingCtx,
      allowed: false,
      reason: 'Session limit reached',
    };
  }

  const now = Date.now();
  const session: AuthContext & { createdAt: number; lastActivity: number } = {
    ...pendingCtx,
    createdAt: now,
    lastActivity: now,
  };
  sessions.set(pendingCtx.sessionId, session);
  return { session, allowed: true };
}

/**
 * Validate the Origin header for cross-origin request protection.
 * When MCP_ALLOWED_ORIGIN is not set, requests are denied (fail-closed).
 */
export function validateOrigin(req: {
  headers: Record<string, string | undefined> | Headers;
}): boolean {
  const allowedOrigin = process.env.MCP_ALLOWED_ORIGIN;
  if (!allowedOrigin) return false;

  const headers = req.headers as Record<string, string | undefined> | Headers;
  const getHeader = (name: string): string | undefined => {
    const h = headers as Headers;
    if (typeof h.get === 'function') return h.get(name) ?? undefined;
    return (headers as Record<string, string | undefined>)[name];
  };

  const origin = getHeader('origin');
  return origin === allowedOrigin;
}

/**
 * Check if the authenticated principal has permission to call a tool.
 * Permissions resolved from Clerk session claims (server-side), NEVER from
 * tool arguments. Fail-closed: unknown tools denied.
 */
export function checkToolPermission(
  authCtx: AuthContext,
  toolName: string,
  clerk: ClerkSessionClaims,
): boolean {
  const required = TOOL_PERMISSIONS[toolName];
  if (!required) return false; // unknown tool → denied

  return required.some((perm) =>
    clerk.roles.includes(perm) || clerk.permissions.includes(perm),
  );
}

/**
 * Resource store for authoritative resource ownership.
 * In production, this would be backed by a database.
 */
interface ResourceRecord {
  resourceId: string;
  tenantId: string;
  workspaceId: string;
  ownerId: string;
}

/** In-memory resource store — production uses authoritative DB. */
const resourceStore = new Map<string, ResourceRecord>();

/**
 * Register a resource in the authoritative store.
 * Only callable by trusted system components.
 */
export function registerResource(record: ResourceRecord): void {
  resourceStore.set(record.resourceId, record);
}

/**
 * Resolve resource tenant from authoritative server-side resource record.
 * Returns the tenant owning the resource, or not found.
 */
export function resolveResourceTenant(
  resourceId: string,
): { tenantId: string; workspaceId: string; found: boolean } {
  const record = resourceStore.get(resourceId);
  if (!record) {
    return { tenantId: '', workspaceId: '', found: false };
  }
  return { tenantId: record.tenantId, workspaceId: record.workspaceId, found: true };
}

/**
 * Verify current workspace membership against authoritative records.
 * Returns the workspace membership if valid, null if not a member.
 */
export async function verifyWorkspaceMembership(
  userId: string,
  workspaceId: string,
): Promise<{ workspaceId: string; tenantId: string; role: string } | null> {
  // In production, query authoritative workspace membership store
  // For now, return the workspace from Clerk claims if it matches
  const clerk = await resolveClerkSession();
  if (clerk.userId === userId && clerk.workspaceId === workspaceId && clerk.tenantId) {
    return {
      workspaceId: clerk.workspaceId,
      tenantId: clerk.tenantId,
      role: clerk.roles[0] ?? 'member',
    };
  }
  return null;
}

/**
 * Check cross-tenant access. Compares the authenticated principal's tenant
 * against the independently resolved resource tenant.
 */
export function checkTenantAccess(
  authCtx: AuthContext,
  resourceTenantId: string,
): boolean {
  return authCtx.tenantId === resourceTenantId;
}

/**
 * Redact sensitive header values from audit records.
 * Never log credential material.
 */
export function redactAuditRecord(record: unknown): unknown {
  if (typeof record !== 'object' || record === null) return record;

  const redacted: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(record as Record<string, unknown>)) {
    const lowerKey = key.toLowerCase();
    if (REDACTED_HEADERS.has(lowerKey)) {
      redacted[key] = '[REDACTED]';
    } else if (key === 'headers' && typeof value === 'object' && value !== null) {
      redacted[key] = redactAuditRecord(value);
    } else if (key === 'body' && typeof value === 'string') {
      try {
        const parsed = JSON.parse(value);
        redacted[key] = JSON.stringify(redactAuditRecord(parsed));
      } catch {
        redacted[key] = value;
      }
    } else {
      redacted[key] = value;
    }
  }
  return redacted;
}

/**
 * Terminate a session. Only the session owner can terminate their own session.
 * Also removes the session from all registries, invalidating
 * the transport end-to-end.
 */
export function terminateSession(
  authCtx: AuthContext,
  sessionIdToTerminate: string,
): { allowed: boolean; reason?: string } {
  const session = sessions.get(sessionIdToTerminate);
  if (!session) {
    return { allowed: false, reason: 'Session not found' };
  }

  if (session.userId !== authCtx.userId ||
      session.workspaceId !== authCtx.workspaceId ||
      session.tenantId !== authCtx.tenantId) {
    return { allowed: false, reason: 'Session ownership mismatch' };
  }

  sessions.delete(sessionIdToTerminate);
  transportRegistry.delete(sessionIdToTerminate);
  sessionRegistry.delete(sessionIdToTerminate);
  return { allowed: true };
}

/** Current number of active sessions (for bounded session counts). */
export function getSessionCount(): number {
  return sessions.size;
}

/** Register an actual transport instance for a session. */
export function registerTransport(
  sessionId: string,
  transport: StreamableHTTPServerTransport,
): void {
  transportRegistry.set(sessionId, transport);
}

/** Remove a transport from the registry. */
export function unregisterTransport(sessionId: string): void {
  transportRegistry.delete(sessionId);
}

/** Get a registered transport instance by session ID. */
export function getTransport(sessionId: string): StreamableHTTPServerTransport | undefined {
  return transportRegistry.get(sessionId);
}

/** Cancel all transports (deterministic shutdown). */
export function cancelAllTransports(): void {
  for (const transport of transportRegistry.values()) {
    try {
      transport.close();
    } catch {
      // best effort
    }
  }
  transportRegistry.clear();
}

/** Session registry for server+transport pairs. */
const sessionRegistry = new Map<string, { server: any; transport: StreamableHTTPServerTransport }>();

/** Register a server+transport pair for a session. */
export function registerSession(
  sessionId: string,
  server: any,
  transport: StreamableHTTPServerTransport,
): void {
  sessionRegistry.set(sessionId, { server, transport });
}

/** Get a registered server+transport pair by session ID. */
export function getSessionTransport(
  sessionId: string,
): { server: any; transport: StreamableHTTPServerTransport } | undefined {
  return sessionRegistry.get(sessionId);
}

/** Remove a session from the registry. */
export function unregisterSession(sessionId: string): void {
  sessionRegistry.delete(sessionId);
}

/** Access sessions map for external use (e.g. session termination). */
export { sessions };
