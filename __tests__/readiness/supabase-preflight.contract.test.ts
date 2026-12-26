import { createClient } from '@supabase/supabase-js';
import { GET } from '@/app/api/preflight/route';
import { env } from '@/lib/env';
import { envSchema } from '../../packages/lattice-core/src/schemas/env';
import { resolveSupabaseBackendCredential } from '@/lib/supabaseBackendCredential';

jest.mock('@supabase/supabase-js', () => ({ createClient: jest.fn() }));
jest.mock('@/lib/env', () => ({
  env: {
    PREFLIGHT_SECRET: 'test-preflight-secret',
    NEXT_PUBLIC_SUPABASE_URL: 'https://example.supabase.co',
    SUPABASE_SERVICE_ROLE_KEY: 'test-server-only-key',
    NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY: 'pk_test_fixture',
    CLERK_SECRET_KEY: 'sk_test_fixture',
    GOOGLE_API_KEY: 'test-fixture',
    LATTICE_INSTANCE_ID: undefined,
    DEPLOYMENT_MODE: 'A',
  },
}));
jest.mock('@/lib/security/auditLog', () => ({ audit: jest.fn().mockResolvedValue(undefined) }));
jest.mock('@/lib/api/license', () => ({ checkLicense: jest.fn() }));

const mockCreateClient = createClient as jest.Mock;

function clientWithError(error: { message: string } | null, status = error ? 401 : 200) {
  const limit = jest.fn().mockResolvedValue({ data: null, error, status });
  mockCreateClient.mockReturnValue({
    from: jest.fn().mockReturnValue({
      select: jest.fn().mockReturnValue({ limit }),
    }),
  });
  return limit;
}

function authorizedRequest() {
  return new Request('https://gen1e.xyz/api/preflight', {
    headers: { Authorization: 'Bearer test-preflight-secret' },
  });
}

describe('Supabase preflight API-key readiness', () => {
  const fixture = env as { SUPABASE_SECRET_KEY?: string; SUPABASE_SERVICE_ROLE_KEY?: string };
  beforeEach(() => {
    mockCreateClient.mockReset();
    delete fixture.SUPABASE_SECRET_KEY;
    fixture.SUPABASE_SERVICE_ROLE_KEY = 'test-server-only-key';
  });
  afterEach(() => {
    delete fixture.SUPABASE_SECRET_KEY;
    fixture.SUPABASE_SERVICE_ROLE_KEY = 'test-server-only-key';
  });

  it('uses only the modern key when configured and reads a service-only table with HEAD', async () => {
    fixture.SUPABASE_SECRET_KEY = 'sb_secret_test_fixture';
    const limit = clientWithError(null);
    const response = await GET(authorizedRequest());
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(body.db_credential_source).toBe('secret');
    expect(mockCreateClient).toHaveBeenCalledWith('https://example.supabase.co', 'sb_secret_test_fixture', expect.any(Object));
    const db = mockCreateClient.mock.results[0].value;
    expect(db.from).toHaveBeenCalledWith('acquisition_requests');
    expect(db.from.mock.results[0].value.select).toHaveBeenCalledWith('id', { head: true });
    expect(limit).toHaveBeenCalledWith(1);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(JSON.stringify(body)).not.toContain('sb_secret_test_fixture');
  });

  it('accepts modern-key-only configuration', async () => {
    fixture.SUPABASE_SECRET_KEY = 'sb_secret_test_fixture';
    delete fixture.SUPABASE_SERVICE_ROLE_KEY;
    clientWithError(null);
    const response = await GET(authorizedRequest());
    expect(response.status).toBe(200);
    expect((await response.json()).db_credential_source).toBe('secret');
  });

  it.each(['', 'sb_publishable_wrong', 'malformed'])('fails closed for invalid modern configuration: %s', async modern => {
    fixture.SUPABASE_SECRET_KEY = modern;
    const response = await GET(authorizedRequest());
    expect(response.status).toBe(503);
    expect((await response.json()).db_configured).toBe(false);
    expect(mockCreateClient).not.toHaveBeenCalled();
  });

  it('reports non-success when the HEAD probe throws', async () => {
    mockCreateClient.mockImplementation(() => { throw new Error('synthetic sensitive error'); });
    const response = await GET(authorizedRequest());
    expect(response.status).toBe(503);
    const body = await response.json();
    expect(body.db_reachable).toBe(false);
    expect(JSON.stringify(body)).not.toContain('synthetic sensitive error');
  });

  it('fails readiness when Supabase resolves with an unregistered-key error', async () => {
    const limit = clientWithError({ message: 'Unregistered API key' });
    const response = await GET(authorizedRequest());
    const json = await response.json();

    expect(limit).toHaveBeenCalledWith(1);
    expect(response.status).toBe(503);
    expect(json.db_configured).toBe(true);
    expect(json.db_reachable).toBe(false);
    expect(JSON.stringify(json)).not.toContain('test-server-only-key');
  });

  it('reports reachable only after a successful Supabase result', async () => {
    clientWithError(null);
    const response = await GET(authorizedRequest());
    const json = await response.json();

    expect(response.status).toBe(200);
    expect(json.db_reachable).toBe(true);
  });

  it.each([0, 204, 301, 401, 403, 404, 500])('rejects non-SELECT status %i even without an SDK error', async status => {
    clientWithError(null, status);
    const response = await GET(authorizedRequest());
    expect(response.status).toBe(503);
    expect((await response.json()).db_reachable).toBe(false);
  });

  it('accepts a successful partial SELECT response', async () => {
    clientWithError(null, 206);
    const response = await GET(authorizedRequest());
    expect(response.status).toBe(200);
  });

  it.each([404, 401, 403, 200])('qualifies actual SDK HEAD transport status %i correctly', async status => {
    const actual = jest.requireActual<typeof import('@supabase/supabase-js')>('@supabase/supabase-js');
    const fetchFixture = jest.fn(async () => new Response(null, { status }));
    mockCreateClient.mockImplementation((url, key, options) => actual.createClient(url, key, {
      ...options, global: { ...options.global, fetch: fetchFixture },
    }));
    const response = await GET(authorizedRequest());
    expect(fetchFixture).toHaveBeenCalledTimes(1);
    expect(response.status).toBe(status === 200 ? 200 : 503);
    expect((await response.json()).db_reachable).toBe(status === 200);
  });

  it('requires the preflight secret before probing Supabase', async () => {
    const response = await GET(new Request('https://gen1e.xyz/api/preflight'));
    expect(response.status).toBe(401);
    expect(mockCreateClient).not.toHaveBeenCalled();
  });

  it('rejects query-string-only authentication', async () => {
    const response = await GET(
      new Request('https://gen1e.xyz/api/preflight?secret=test-preflight-secret'),
    );
    expect(response.status).toBe(401);
    expect(mockCreateClient).not.toHaveBeenCalled();
  });

  it('rejects conflicting query-string and bearer credentials', async () => {
    const response = await GET(
      new Request('https://gen1e.xyz/api/preflight?secret=wrong-secret', {
        headers: { Authorization: 'Bearer wrong-bearer' },
      }),
    );
    expect(response.status).toBe(401);
    expect(mockCreateClient).not.toHaveBeenCalled();
  });

  it('accepts valid bearer authentication with query string present but ignored', async () => {
    fixture.SUPABASE_SECRET_KEY = 'sb_secret_test_fixture';
    const limit = clientWithError(null);
    const response = await GET(
      new Request('https://gen1e.xyz/api/preflight?secret=ignored-query-secret', {
        headers: { Authorization: 'Bearer test-preflight-secret' },
      }),
    );
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(body.db_credential_source).toBe('secret');
    expect(limit).toHaveBeenCalledWith(1);
  });
});

describe('AUTH-R1 credential compatibility', () => {
  it('rejects the public key in the legacy slot', () => {
    expect(resolveSupabaseBackendCredential({ SUPABASE_SERVICE_ROLE_KEY: 'sb_publishable_fixture' })).toBeNull();
    expect(resolveSupabaseBackendCredential({
      SUPABASE_SERVICE_ROLE_KEY: 'same-public-fixture',
      NEXT_PUBLIC_SUPABASE_ANON_KEY: 'same-public-fixture',
    })).toBeNull();
  });

  it('does not resolve a backend credential in a browser', () => {
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'window');
    Object.defineProperty(globalThis, 'window', { configurable: true, value: {} });
    try {
      expect(resolveSupabaseBackendCredential({ SUPABASE_SECRET_KEY: 'sb_secret_test_fixture' })).toBeNull();
    } finally {
      if (descriptor) Object.defineProperty(globalThis, 'window', descriptor);
      else Reflect.deleteProperty(globalThis, 'window');
    }
  });

  it('allows Mode A with only the new server-side secret', () => {
    const result = envSchema.safeParse({
      DEPLOYMENT_MODE: 'A', PREFLIGHT_SECRET: 'fixture',
      NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY: 'fixture', CLERK_SECRET_KEY: 'fixture',
      NEXT_PUBLIC_SUPABASE_URL: 'https://example.supabase.co',
      NEXT_PUBLIC_SUPABASE_ANON_KEY: 'public-fixture',
      SUPABASE_SECRET_KEY: 'sb_secret_test_fixture', GOOGLE_API_KEY: 'fixture',
    });
    expect(result.success).toBe(true);
  });
});
