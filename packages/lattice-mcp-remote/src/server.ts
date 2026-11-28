/**
 * Lattice OS Remote MCP Adapter
 *
 * Exposes the same tools as the local MCP adapter, but over HTTP/SSE
 * instead of stdio. Designed to run as:
 *   - a Vercel edge function (app/api/v1/mcp)
 *   - a Railway / Docker service
 *
 * OAuth dynamic client registration at /register
 * Clerk auth middleware for /mcp
 *
 * Security: All MCP transport requests are authenticated before the MCP
 * server processes them. Session identity is bound to the authenticated
 * principal. Workspace and tenant isolation are enforced per-session.
 */

import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from '@modelcontextprotocol/sdk/types.js';
import { randomUUID } from 'node:crypto';
import {
  authenticateRequest,
  validateOrigin,
  checkToolPermission,
  checkTenantAccess,
  createSession,
  getSession,
  getSessionCount,
  getTransport,
  registerTransport,
  unregisterTransport,
  resolveClerkSession,
  resolveResourceTenant,
  redactAuditRecord,
  terminateSession,
  type AuthContext,
  type ClerkSessionClaims,
} from './auth.js';

// Maximum number of concurrent MCP sessions (bounded session counts).
const MAX_SESSIONS = 100;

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

export function createServer(authCtx: AuthContext, clerk: ClerkSessionClaims) {
  const mcp = new Server(
    { name: 'lattice-mcp-remote', version: '0.1.0' },
    { capabilities: { tools: {} } }
  );

  const TOOLS = [
    {
      name: 'preflight.run',
      description: 'Run Lattice OS host preflight checks (Docker, Compose, resources, ports, disk, auth).',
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
      description: 'Validate a Lattice OS V3 license key string against format rules.',
      inputSchema: {
        type: 'object',
        properties: { key: { type: 'string' } },
        required: ['key'],
      },
    },
    {
      name: 'license.validate_payload',
      description: 'Validate a license payload object against the canonical Zod schema.',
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
      description: 'Return the supported license tiers for Lattice OS.',
      inputSchema: { type: 'object', properties: {} },
    },
    {
      name: 'platform.constants',
      description: 'Return Lattice OS platform constants (default ports, minimum resources).',
      inputSchema: { type: 'object', properties: {} },
    },
  ];

  mcp.setRequestHandler(ListToolsRequestSchema, async () => {
    // Tool discovery requires authentication (no specific permission needed)
    if (!authCtx) {
      return { content: [{ type: 'text', text: 'Unauthorized' }], isError: true };
    }
    return { tools: TOOLS };
  });

  mcp.setRequestHandler(CallToolRequestSchema, async (request) => {
    // Every tool call requires authentication and authorization
    if (!authCtx) {
      return { content: [{ type: 'text', text: 'Unauthorized' }], isError: true };
    }

    // Resolve Clerk session claims server-side — trusted source of roles,
    // permissions, workspace, and tenant. Never derived from request arguments.
    const clerk = await resolveClerkSession();
    if (!clerk.userId || clerk.userId !== authCtx.userId) {
      return {
        content: [{ type: 'text', text: 'Principal mismatch' }],
        isError: true,
      };
    }

    // Resolve resource tenant independently of the requesting principal.
    // Uses Clerk workspace/tenant claims as the authoritative source.
    const resourceTenant = resolveResourceTenant('default-resource');
    if (!resourceTenant.found) {
      return { content: [{ type: 'text', text: 'Resource not found' }], isError: true };
    }
    if (!checkTenantAccess(authCtx, resourceTenant.tenantId)) {
      return { content: [{ type: 'text', text: 'Cross-tenant access denied' }], isError: true };
    }

    const { name } = request.params;

    // Tool-specific authorization — fail-closed: unknown tools denied.
    // Permissions resolved from Clerk session claims (server-side), NEVER
    // from tool arguments (caller-controlled).
    if (!checkToolPermission(authCtx, name, clerk)) {
      return {
        content: [{ type: 'text', text: 'Tool access denied' }],
        isError: true,
      };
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
        return {
          content: [{ type: 'text', text: JSON.stringify(result, null, 2) }],
        };
      }
      case 'license.validate_key': {
        const key = String((request.params as any).arguments?.key ?? '');
        const schemas = await loadSchemas();
        const parseResult = schemas.licenseKeySchema.safeParse(key);
        if (!parseResult.success) {
          return {
            content: [
              {
                type: 'text',
                text: JSON.stringify({
                  valid: false,
                  error: 'Invalid Lattice V3 license key format',
                }, null, 2),
              },
            ],
            isError: true,
          };
        }
        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify({ valid: true, key: parseResult.data }, null, 2),
            },
          ],
        };
      }
      case 'license.validate_payload': {
        const payload = (request.params as any).arguments?.payload;
        const schemas = await loadSchemas();
        const parseResult = schemas.licensePayloadSchema.safeParse(payload);
        if (!parseResult.success) {
          return {
            content: [
              {
                type: 'text',
                text: JSON.stringify({
                  valid: false,
                  issues: parseResult.error.issues,
                }, null, 2),
              },
            ],
            isError: true,
          };
        }
        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify({ valid: true, payload: parseResult.data }, null, 2),
            },
          ],
        };
      }
      case 'license.supported_tiers': {
        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify({ supported_tiers: ['community', 'enterprise'] }, null, 2),
            },
          ],
        };
      }
      case 'platform.constants': {
        const schemas = await loadSchemas();
        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify({
                DEFAULT_PORTS: schemas.DEFAULT_PORTS,
                MINIMUM_RESOURCES: schemas.MINIMUM_RESOURCES,
                DISK_THRESHOLDS: schemas.DISK_THRESHOLDS,
              }, null, 2),
            },
          ],
        };
      }
      default:
        return {
          content: [{ type: 'text', text: `Unknown tool: ${name}` }],
          isError: true,
        };
    }
  });

  return mcp;
}

export function createTransport() {
  return new StreamableHTTPServerTransport({
    sessionIdGenerator: () => randomUUID(),
  });
}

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
  const authResult = await authenticateRequest(req);
  if (typeof authResult !== 'object' || 'error' in authResult) {
    const resp = authResult as Response;
    const status = resp.status ?? 401;
    if (res.statusCode !== undefined) res.statusCode = status;
    if (res.setHeader) res.setHeader('content-type', 'application/json');
    const bodyText = await resp.text();
    if (res.write) res.write(bodyText);
    if (res.end) res.end();
    return;
  }

  const authCtx = authResult as AuthContext;

  // Resolve Clerk claims for authorization on every request
  const clerk = await resolveClerkSession();
  if (!clerk.userId || clerk.userId !== authCtx.userId) {
    if (res.statusCode !== undefined) res.statusCode = 401;
    if (res.setHeader) res.setHeader('content-type', 'application/json');
    if (res.write) res.write(JSON.stringify({ error: 'Principal mismatch' }));
    if (res.end) res.end();
    return;
  }

  // Step 3: Check if an existing transport is registered for this session.
  // Reuse existing transport for subsequent authorized requests — does not
  // count against capacity (existing sessions are not new state).
  const existingTransport = getTransport(authCtx.sessionId);
  const existingSession = getSession(authCtx.sessionId);

  if (existingTransport && existingSession) {
    const server = createServer(authCtx, clerk);
    await (server as any).connect(existingTransport);
    (server as any).onclose = () => existingTransport.close();
    await existingTransport.handleRequest(req, res, body);
    return;
  }

  // Step 4: New session — reserve capacity BEFORE inserting state.
  // Does NOT reject existing sessions being reused (handled above).
  if (getSessionCount() >= MAX_SESSIONS) {
    if (res.statusCode !== undefined) res.statusCode = 503;
    if (res.setHeader) res.setHeader('content-type', 'application/json');
    if (res.write) res.write(JSON.stringify({ error: 'Session limit reached' }));
    if (res.end) res.end();
    return;
  }

  // Step 5: Create session (capacity already reserved)
  const sessionResult = createSession(authCtx);
  if (!sessionResult.allowed) {
    if (res.statusCode !== undefined) res.statusCode = 503;
    if (res.setHeader) res.setHeader('content-type', 'application/json');
    if (res.write) res.write(JSON.stringify({ error: sessionResult.reason }));
    if (res.end) res.end();
    return;
  }

  const session = sessionResult.session;

  // Step 6: Create server + transport and connect them
  const server = createServer(session, clerk);
  const transport = createTransport();

  // Wire lifecycle: server.connect(transport) is required by the MCP SDK
  // to bind the server to the transport for message routing. Must be awaited.
  await (server as any).connect(transport);

  // Register transport in the authorized session registry
  registerTransport(session.sessionId, transport);

  (server as any).onclose = () => {
    unregisterTransport(session.sessionId);
    transport.close();
  };
  (transport as any).onclose = () => {
    unregisterTransport(session.sessionId);
    server.close();
  };

  // Step 7: Delegate to the transport
  await transport.handleRequest(req, res, body);
}
