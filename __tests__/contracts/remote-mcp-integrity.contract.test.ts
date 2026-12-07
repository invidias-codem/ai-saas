import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// Static source contract; executable transport/authorization tests remain required.
describe('remote MCP integrity containment', () => {
  const adapter = readFileSync(join(process.cwd(), 'packages/lattice-mcp-remote/src/server.ts'), 'utf8');


  it('does not attest success for an unimplemented remote host check', () => {
    const preflight = adapter.split("case 'preflight.run':")[1].split("case 'license.validate_key':")[0];
    expect(preflight).toContain("status: 'unavailable'");
    expect(preflight).toContain('isError: true');
    expect(preflight).not.toContain("status: 'ok'");
  });

  it('does not echo the submitted license key on successful validation', () => {
    const license = adapter.split("case 'license.validate_key':")[1].split("case 'license.validate_payload':")[0];
    expect(license).toContain('JSON.stringify({ valid: true }');
    expect(license).not.toContain('key: parseResult.data');
  });
});

jest.mock('@clerk/nextjs/server', () => ({ auth: jest.fn() }));
jest.mock('@/lib/security/apiAuth', () => ({ getClientIP: () => '127.0.0.1' }));
jest.mock('@/lib/security/rateLimit', () => ({ limitApiEndpoint: jest.fn() }));
jest.mock('@lattice-os/mcp-remote', () => ({ handleRequest: jest.fn() }), { virtual: true });

import { auth } from '@clerk/nextjs/server';
import { limitApiEndpoint } from '@/lib/security/rateLimit';
import { handleRequest } from '@lattice-os/mcp-remote';
import { GET, POST } from '@/app/api/v1/mcp/[[...path]]/route';
import type { NextRequest } from 'next/server';

const mockAuth = auth as unknown as jest.Mock;
const rate = limitApiEndpoint as jest.Mock;
const transport = handleRequest as jest.Mock;
const req = (method: 'GET' | 'POST', body = '{}') =>
  new Request('https://lattice.test/api/v1/mcp', {
    method, ...(method === 'POST' ? { body, headers: { 'Content-Type': 'application/json' } } : {}),
  }) as NextRequest;

describe('remote MCP HTTP boundary (controlled transport fixture)', () => {
  beforeEach(() => {
    jest.resetAllMocks();
    mockAuth.mockResolvedValue({ userId: 'test-user' });
    rate.mockResolvedValue({ success: true });
  });

  it.each([GET, POST])('rejects anonymous requests before transport', async handler => {
    mockAuth.mockResolvedValue({ userId: null });
    expect((await handler(req(handler === GET ? 'GET' : 'POST'))).status).toBe(401);
    expect(transport).not.toHaveBeenCalled();
    expect(rate).not.toHaveBeenCalled();
  });

  it('rejects rate-limited requests before transport', async () => {
    rate.mockResolvedValue({ success: false, limit: 1, remaining: 0, reset: Date.now() + 1000 });
    expect((await POST(req('POST'))).status).toBe(429);
    expect(transport).not.toHaveBeenCalled();
  });

  it('rejects malformed JSON before transport', async () => {
    expect((await POST(req('POST', '{'))).status).toBe(400);
    expect(transport).not.toHaveBeenCalled();
  });

  it.each([GET, POST])('sanitizes transport exceptions', async handler => {
    transport.mockRejectedValue(new Error('synthetic-secret-marker'));
    const res = await handler(req(handler === GET ? 'GET' : 'POST'));
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: 'MCP transport error' });
    expect(res.headers.get('cache-control')).toBe('no-store');
  });

  it('preserves completed response status, headers and body', async () => {
    transport.mockImplementation(async (_req, res) => {
      res.writeHead(201, { 'Content-Type': 'application/json', 'Mcp-Session-Id': 'synthetic-id' });
      res.write('{"ok":');
      res.end('true}');
    });
    const res = await POST(req('POST'));
    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({ ok: true });
    expect(res.headers.get('mcp-session-id')).toBe('synthetic-id');
    expect(res.headers.get('cache-control')).toBe('no-store');
  });

  it('preserves a completed no-content response', async () => {
    transport.mockImplementation(async (_req, res) => { res.statusCode = 204; res.end(); });
    const res = await GET(req('GET'));
    expect(res.status).toBe(204);
    expect(await res.text()).toBe('');
  });

  it('rejects incomplete transport instead of claiming success', async () => {
    transport.mockResolvedValue(undefined);
    const res = await POST(req('POST'));
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: 'MCP transport error' });
  });
});
