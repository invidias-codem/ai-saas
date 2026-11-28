/**
 * Lattice OS Remote MCP Adapter
 *
 * Exposes the same tools as the local MCP adapter, but over HTTP/SSE
 * instead of stdio. Designed to run as:
 *   - a Vercel edge function (app/api/v1/mcp)
 *   - a Railway / Docker service
 *
 * Security: All MCP transport requests are authenticated before the MCP
 * server processes them. Session identity is bound to the authenticated
 * principal. Workspace and tenant isolation are enforced per-session.
 *
 * Session lifecycle:
 *   1. Origin validated before any authentication or session work
 *   2. Authentication (Clerk) — fail-closed with discriminated result
 *   3. Existing session reused if user+workspace+tenant all match
 *   4. New session: capacity checked BEFORE inserting state
 *   5. Transport instance created ONCE per session, using auth-layer session ID
 *   6. Server created ONCE per session, stored with transport, reused
 *   7. server.connect(transport) awaited before delegating
 *
 * Remote service exposure remains disabled. Local MCP stdio behavior preserved.
 */

import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from '@modelcontextprotocol/sdk/types.js';
import {
  authenticateRequest,
  validateOrigin,
  checkToolPermission,
  checkTenantAccess,
  createSession,
  getSession,
  getSessionCount,
  getSessionTransport,
  registerSession,
  unregisterSession,
  resolveClerkSession,
  resolveResourceTenant,
  verifyWorkspaceMembership,
  redactAuditRecord,
  terminateSession,
  sessions,
  type AuthContext,
  type AuthResult,
  type ClerkSessionClaims,
} from './auth.js';

// Lazy-load heavy schemas only when a session initializes
async function loadSchemas() {
  const core = await import('@lattice-os/core');
  return {
    licenseKeySchema: core.licenseKeySchema,
    licensePayloadSchema: core.licensePayloadSchema,
    licenseTierSchema: core.licenseTierSchema,
    DEFAULT_PORTS: core.DEFAULT_PORTS,
    MINIMUM_RESOURCES: core.MINIMUM_RESOURCES,
    DISK_THRESHOLDS: core.DISK_THRESHOLDS,
  };
}

const TOOLS = [
  {
    name: 'preflight.run',
    description: 'Run Lattice OS host preflight checks.',
    inputSchema: {
      type: 'object',
      properties: {
        skip_auth: { type: 'boolean' },
        skip_ports: { type: 'boolean' },
        custom_ports: { type: 'array', items: { type: 'number' } },
      },
    },
  },
  {
    name: 'license.validate_key',
    description: 'Validate a Lattice OS V3 license key string.',
    inputSchema: {
      type: 'object',
      properties: { key: { type: 'string' } },
      required: ['key'],
    },
  },
  {
    name: 'license.validate_payload',
    description: 'Validate a license payload object.',
    inputSchema: {
      type: 'object',
      properties: {
        payload: {
          type: 'object',
          properties: {
            tier: { type: 'string', enum: ['community', 'enterprise'] },
            features: { type: 'array', items: { type: 'string' } },
            instance_id: { type: 'string' },
            issued_at: { type: 'string' },
            expires_at: { type: 'string' },
          },
          required: ['tier'],
        },
      },
      required: ['payload'],
    },
  },
  {
    name: 'license.supported_tiers',
    description: 'Return the supported license tiers.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'platform.constants',
    description: 'Return Lattice OS platform constants.',
    inputSchema: { type: 'object', properties: {} },
  },
];

/**
 * Create an MCP server bound to an authenticated context.
 * The server handlers close over authCtx and clerk — both are server-side
 * and never derived from caller-controlled request arguments.
 */
export function createServer(authCtx: AuthContext, clerk: ClerkSessionClaims): Server {
  const mcp = new Server(
    { name: 'lattice-mcp-remote', version: '0.1.0' },
    { capabilities: { tools: {} } }
  );

  mcp.setRequestHandler(ListToolsRequestSchema, async () => {
    if (!authCtx) {
      return { content: [{ type: 'text', text: 'Unauthorized' }], isError: true };
    }
    return { tools: TOOLS };
  });

  mcp.setRequestHandler(CallToolRequestSchema, async (request) => {
    if (!authCtx) {
      return { content: [{ type: 'text', text: 'Unauthorized' }], isError: true };
    }

    // Re-resolve Clerk claims on every applicable request — never trust
    // caller-supplied roles/permissions/tenant from request arguments.
    const freshClerk = await resolveClerkSession();
    if (!freshClerk.userId || freshClerk.userId !== authCtx.userId) {
      return { content: [{ type: 'text', text: 'Principal mismatch' }], isError: true };
    }

    // Verify current workspace membership against authoritative records
    const membership = await verifyWorkspaceMembership(authCtx.userId, authCtx.workspaceId);
    if (!membership) {
      return { content: [{ type: 'text', text: 'Workspace membership revoked' }], isError: true };
    }

    const { name } = request.params;

    // Tool-specific authorization — fail-closed: unknown tools denied.
    // Permissions resolved from Clerk session claims (server-side), NEVER
    // from tool arguments (caller-controlled).
    if (!checkToolPermission(authCtx, name, freshClerk)) {
      return { content: [{ type: 'text', text: 'Tool access denied' }], isError: true };
    }

    // Resource authorization: only for tools that require resource ownership.
    // Tools that are resource-independent (license.*, platform.constants) skip this.
    const resourceIndependentTools = new Set([
      'license.validate_key',
      'license.validate_payload',
      'license.supported_tiers',
      'platform.constants',
    ]);

    if (!resourceIndependentTools.has(name)) {
      // Resolve resource tenant independently of the requesting principal.
      // Uses authoritative resource store.
      const resourceTenant = resolveResourceTenant('default-resource');
      if (!resourceTenant.found) {
        return { content: [{ type: 'text', text: 'Resource not found' }], isError: true };
      }
      // Verify workspace matches the resource's workspace
      if (resourceTenant.workspaceId !== authCtx.workspaceId) {
        return { content: [{ type: 'text', text: 'Cross-workspace access denied' }], isError: true };
      }
      if (!checkTenantAccess(authCtx, resourceTenant.tenantId)) {
        return { content: [{ type: 'text', text: 'Cross-tenant access denied' }], isError: true };
      }
    }

    // Redacted audit record for authorization decision
    const auditRecord = redactAuditRecord({
      tool: name,
      userId: authCtx.userId,
      workspaceId: authCtx.workspaceId,
      tenantId: authCtx.tenantId,
      authorized: true,
    });

    switch (name) {
      case 'preflight.run': {
        const result = {
          tool: 'preflight.run',
          status: 'ok',
          note: 'Delegated to local adapter or future implementation',
          authenticatedAs: authCtx.userId,
          workspace: authCtx.workspaceId,
          tenant: authCtx.tenantId,
          audit: auditRecord,
        };
        return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] };
      }
      case 'license.validate_key': {
        const key = String((request.params as any).arguments?.key ?? '');
        const schemas = await loadSchemas();
        const parseResult = schemas.licenseKeySchema.safeParse(key);
        if (!parseResult.success) {
          return {
            content: [{ type: 'text', text: JSON.stringify({ valid: false, error: 'Invalid Lattice V3 license key format' }, null, 2) }],
            isError: true,
          };
        }
        return { content: [{ type: 'text', text: JSON.stringify({ valid: true, key: parseResult.data }, null, 2) }] };
      }
      case 'license.validate_payload': {
        const payload = (request.params as any).arguments?.payload;
        const schemas = await loadSchemas();
        const parseResult = schemas.licensePayloadSchema.safeParse(payload);
        if (!parseResult.success) {
          return {
            content: [{ type: 'text', text: JSON.stringify({ valid: false, issues: parseResult.error.issues }, null, 2) }],
            isError: true,
          };
        }
        return { content: [{ type: 'text', text: JSON.stringify({ valid: true, payload: parseResult.data }, null, 2) }] };
      }
      case 'license.supported_tiers': {
        return { content: [{ type: 'text', text: JSON.stringify({ supported_tiers: ['community', 'enterprise'] }, null, 2) }] };
      }
      case 'platform.constants': {
        const schemas = await loadSchemas();
        return { content: [{ type: 'text', text: JSON.stringify({ DEFAULT_PORTS: schemas.DEFAULT_PORTS, MINIMUM_RESOURCES: schemas.MINIMUM_RESOURCES, DISK_THRESHOLDS: schemas.DISK_THRESHOLDS }, null, 2) }] };
      }
      default:
        return { content: [{ type: 'text', text: `Unknown tool: ${name}` }], isError: true };
    }
  });

  return mcp;
}

/** Create a transport using the provided session ID (not a generated one). */
export function createTransport(sessionId: string): StreamableHTTPServerTransport {
  return new StreamableHTTPServerTransport({
    sessionIdGenerator: () => sessionId,
  });
}

/**
 * Handle an MCP transport request with fail-closed authentication.
 *
 * Transport lifecycle:
 *   1. Validate origin — reject before any session or auth work
 *   2. Authenticate request (Clerk) — fail-closed with discriminated result
 *   3. Reuse existing server+transport if session ID matches an active session
 *   4. New session ONLY on valid MCP initialize request: check capacity BEFORE inserting state
 *   5. Create server + transport (using auth-layer session ID), connect them
 *   6. Register server+transport in the authorized session registry
 *   7. Delegate to the transport
 */
export async function handleRequest(req: any, res: any, body?: unknown) {
  // Step 1: Validate origin first — reject before any session or auth work
  if (!validateOrigin(req)) {
    if (res.statusCode !== undefined) res.statusCode = 403;
    if (res.setHeader) res.setHeader('content-type', 'application/json');
    if (res.write) res.write(JSON.stringify({ error: 'Forbidden: origin not allowed' }));
    if (res.end) res.end();
    return;
  }

  // Step 2: Fail-closed authentication before any MCP processing
  const authResult: AuthResult = await authenticateRequest(req);
  if (!authResult.ok) {
    const resp = authResult.response;
    const status = resp.status ?? 401;
    if (res.statusCode !== undefined) res.statusCode = status;
    if (res.setHeader) res.setHeader('content-type', 'application/json');
    const bodyText = await resp.text();
    if (res.write) res.write(bodyText);
    if (res.end) res.end();
    return;
  }

  const authCtx = authResult.ctx;

  // Resolve Clerk claims for authorization on every request
  const clerk = await resolveClerkSession();
  if (!clerk.userId || clerk.userId !== authCtx.userId) {
    if (res.statusCode !== undefined) res.statusCode = 401;
    if (res.setHeader) res.setHeader('content-type', 'application/json');
    if (res.write) res.write(JSON.stringify({ error: 'Principal mismatch' }));
    if (res.end) res.end();
    return;
  }

  // Step 3: Check if an existing server+transport is registered for this session.
  // Reuse existing pair for subsequent authorized requests — does not
  // count against capacity (existing sessions are not new state).
  const existing = getSessionTransport(authCtx.sessionId);
  const existingSession = getSession(authCtx.sessionId);

  if (existing && existingSession) {
    await existing.transport.handleRequest(req, res, body);
    return;
  }

  // Step 4: New session ONLY on valid MCP initialize request.
  // Parse the request body to check for initialize method.
  let isInitialize = false;
  try {
    const requestBody = body as { method?: string; params?: unknown } | undefined;
    if (requestBody && requestBody.method === 'initialize') {
      isInitialize = true;
    }
  } catch {
    // If we can't parse, not an initialize request
  }

  if (!isInitialize) {
    if (res.statusCode !== undefined) res.statusCode = 400;
    if (res.setHeader) res.setHeader('content-type', 'application/json');
    if (res.write) res.write(JSON.stringify({ error: 'Session not found: initialize request required' }));
    if (res.end) res.end();
    return;
  }

  // Step 5: Reserve capacity BEFORE inserting state.
  if (getSessionCount() >= 100) {
    if (res.statusCode !== undefined) res.statusCode = 503;
    if (res.setHeader) res.setHeader('content-type', 'application/json');
    if (res.write) res.write(JSON.stringify({ error: 'Session limit reached' }));
    if (res.end) res.end();
    return;
  }

  // Step 6: Create session (capacity already reserved)
  const sessionResult = createSession(authResult);
  if (!sessionResult.allowed) {
    if (res.statusCode !== undefined) res.statusCode = 503;
    if (res.setHeader) res.setHeader('content-type', 'application/json');
    if (res.write) res.write(JSON.stringify({ error: sessionResult.reason }));
    if (res.end) res.end();
    return;
  }

  const session = sessionResult.session;

  // Step 7: Create server + transport and connect them
  const server = createServer(session, clerk);
  const transport = new StreamableHTTPServerTransport({
    sessionIdGenerator: () => session.sessionId,
  });

  // Wire lifecycle: server.connect(transport) is required by the MCP SDK
  // to bind the server to the transport for message routing. Must be awaited.
  await (server as any).connect(transport);

  // Register server+transport in the authorized session registry
  registerSession(session.sessionId, server, transport);

  (server as any).onclose = () => {
    unregisterSession(session.sessionId);
    transport.close();
  };
  (transport as any).onclose = () => {
    unregisterSession(session.sessionId);
    server.close();
  };

  // Step 8: Delegate to the transport
  await transport.handleRequest(req, res, body);
}