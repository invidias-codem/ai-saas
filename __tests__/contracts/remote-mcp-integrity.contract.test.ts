import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// Static source contract; executable transport/authorization tests remain required.
describe('remote MCP integrity containment', () => {
  const route = readFileSync(join(process.cwd(), 'app/api/v1/mcp/[[...path]]/route.ts'), 'utf8');
  const adapter = readFileSync(join(process.cwd(), 'packages/lattice-mcp-remote/src/server.ts'), 'utf8');

  it('does not return transport exception details to callers', () => {
    expect(route.match(/error: 'MCP transport error' \\}/g)).toHaveLength(2);
    expect(route).not.toMatch(/detail:\\s*e\\?\\.message/);
    expect(route).toContain("error: 'Invalid JSON request'");
  });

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
