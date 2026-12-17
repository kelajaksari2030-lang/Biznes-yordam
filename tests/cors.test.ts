/**
 * BiznesYordam - CORS configuration tests
 */

import assert from 'node:assert/strict';
import http from 'node:http';
import { AddressInfo } from 'node:net';
import { createApp } from '../server/src/index.js';
import { parseCorsOrigins } from '../server/src/corsConfig.js';
import { AuthenticatedRequest } from '../server/src/authMiddleware.js';

const CLOUDFLARE_ORIGIN = 'https://biznes-yordam.aslamboy927.workers.dev';

const originalEnv = {
  CORS_ORIGIN: process.env.CORS_ORIGIN,
  NODE_ENV: process.env.NODE_ENV,
};

function restoreEnv() {
  if (originalEnv.CORS_ORIGIN === undefined) delete process.env.CORS_ORIGIN;
  else process.env.CORS_ORIGIN = originalEnv.CORS_ORIGIN;
  if (originalEnv.NODE_ENV === undefined) delete process.env.NODE_ENV;
  else process.env.NODE_ENV = originalEnv.NODE_ENV;
}

function fakeAuth(req: AuthenticatedRequest, res: any, next: any) {
  if (req.headers.authorization !== 'Bearer test-token') {
    return res.status(401).json({ success: false, error: 'unauthenticated' });
  }
  (req as any).user = { uid: 'test-user', admin: false };
  return next();
}

async function withServer(
  env: { CORS_ORIGIN?: string; NODE_ENV?: string },
  fn: (baseUrl: string) => Promise<void>
) {
  restoreEnv();
  if (env.CORS_ORIGIN === undefined) delete process.env.CORS_ORIGIN;
  else process.env.CORS_ORIGIN = env.CORS_ORIGIN;
  if (env.NODE_ENV === undefined) delete process.env.NODE_ENV;
  else process.env.NODE_ENV = env.NODE_ENV;

  const app = createApp({ authMiddleware: fakeAuth });
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as AddressInfo).port;
  try {
    await fn(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    restoreEnv();
  }
}

async function request(
  baseUrl: string,
  path: string,
  options?: { method?: string; headers?: Record<string, string>; body?: string }
): Promise<{ status: number; headers: Record<string, any>; json: any; text: string }> {
  const res = await fetch(`${baseUrl}${path}`, {
    method: options?.method || 'GET',
    headers: options?.headers,
    body: options?.body,
  });
  const text = await res.text();
  let json: any = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = null;
  }
  return { status: res.status, headers: Object.fromEntries(res.headers.entries()), json, text };
}

let passed = 0;
function pass(name: string) {
  passed += 1;
  console.log(`✅ PASS: ${name}`);
}

async function main() {
  // Unit checks for parser
  assert.deepEqual(parseCorsOrigins(undefined, 'production'), [CLOUDFLARE_ORIGIN]);
  assert.deepEqual(parseCorsOrigins('*', 'production'), [CLOUDFLARE_ORIGIN]);
  assert.deepEqual(
    parseCorsOrigins('http://localhost:3000,https://ok.test/', 'production'),
    ['https://ok.test']
  );
  assert.deepEqual(
    parseCorsOrigins(undefined, 'development'),
    [CLOUDFLARE_ORIGIN, 'http://localhost:3000', 'http://127.0.0.1:3000']
  );
  pass('origin parser unit rules');

  // 1. Production Cloudflare domain ALLOW (default config)
  await withServer({ NODE_ENV: 'production' }, async (base) => {
    const res = await request(base, '/health', { headers: { Origin: CLOUDFLARE_ORIGIN } });
    assert.equal(res.status, 200);
    assert.equal(res.headers['access-control-allow-origin'], CLOUDFLARE_ORIGIN);
    assert.match(res.headers['vary'] || '', /Origin/i);
  });
  pass('production Cloudflare domain allowed');

  // 2. Unknown foreign domain BLOCK
  await withServer({ NODE_ENV: 'production' }, async (base) => {
    const res = await request(base, '/health', { headers: { Origin: 'https://evil.example' } });
    assert.equal(res.status, 403);
    assert.equal(res.json?.error, 'cors_origin_not_allowed');
    assert.equal(res.headers['access-control-allow-origin'], undefined);
  });
  pass('unknown origin blocked with distinct error code');

  // 3. Multiple comma-separated origins
  await withServer(
    { NODE_ENV: 'production', CORS_ORIGIN: 'https://a.test, https://b.test/,https://c.test' },
    async (base) => {
      for (const origin of ['https://a.test', 'https://b.test', 'https://c.test']) {
        const res = await request(base, '/health', { headers: { Origin: origin } });
        assert.equal(res.status, 200, `${origin} should be allowed`);
        assert.equal(res.headers['access-control-allow-origin'], origin);
      }
      const blocked = await request(base, '/health', { headers: { Origin: 'https://d.test' } });
      assert.equal(blocked.status, 403);
    }
  );
  pass('multiple comma-separated origins work');

  // 4. Missing CORS_ORIGIN -> safe production default, localhost blocked
  await withServer({ NODE_ENV: 'production' }, async (base) => {
    const prod = await request(base, '/health', { headers: { Origin: CLOUDFLARE_ORIGIN } });
    assert.equal(prod.status, 200);
    const local = await request(base, '/health', { headers: { Origin: 'http://localhost:3000' } });
    assert.equal(local.status, 403);
    assert.equal(local.headers['access-control-allow-origin'], undefined);
  });
  pass('missing CORS_ORIGIN uses safe production default');

  // 5. OPTIONS preflight PASS
  await withServer({ NODE_ENV: 'production' }, async (base) => {
    const res = await request(base, '/api/ai/ad-lab', {
      method: 'OPTIONS',
      headers: {
        Origin: CLOUDFLARE_ORIGIN,
        'Access-Control-Request-Method': 'POST',
        'Access-Control-Request-Headers': 'authorization,content-type',
      },
    });
    assert.equal(res.status, 204);
    assert.equal(res.headers['access-control-allow-origin'], CLOUDFLARE_ORIGIN);
    const methods = res.headers['access-control-allow-methods'] || '';
    assert.match(methods, /POST/);
    assert.match(methods, /OPTIONS/);
    const allowedHeaders = (res.headers['access-control-allow-headers'] || '').toLowerCase();
    assert.match(allowedHeaders, /authorization/);
    assert.match(allowedHeaders, /content-type/);
  });
  pass('OPTIONS preflight allowed origin');

  // 6. Authorization header passes preflight and reaches route
  await withServer({ NODE_ENV: 'production' }, async (base) => {
    const preflight = await request(base, '/api/ai/ad-lab', {
      method: 'OPTIONS',
      headers: {
        Origin: CLOUDFLARE_ORIGIN,
        'Access-Control-Request-Method': 'POST',
        'Access-Control-Request-Headers': 'Authorization, Content-Type',
      },
    });
    assert.equal(preflight.status, 204);

    const withAuth = await request(base, '/api/ai/ad-lab', {
      method: 'POST',
      headers: {
        Origin: CLOUDFLARE_ORIGIN,
        Authorization: 'Bearer test-token',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({}),
    });
    assert.equal(withAuth.status, 400);
    assert.equal(withAuth.json?.error, 'invalid_argument');
    assert.equal(withAuth.headers['access-control-allow-origin'], CLOUDFLARE_ORIGIN);

    const noAuth = await request(base, '/api/ai/ad-lab', {
      method: 'POST',
      headers: {
        Origin: CLOUDFLARE_ORIGIN,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({}),
    });
    assert.equal(noAuth.status, 401);
    assert.equal(noAuth.json?.error, 'unauthenticated');
  });
  pass('Authorization header request passes CORS and auth');

  // 7. Wildcard '*' is never accepted in production
  await withServer({ NODE_ENV: 'production', CORS_ORIGIN: '*' }, async (base) => {
    const evil = await request(base, '/health', { headers: { Origin: 'https://evil.example' } });
    assert.equal(evil.status, 403);
    assert.notEqual(evil.headers['access-control-allow-origin'], '*');
    const prod = await request(base, '/health', { headers: { Origin: CLOUDFLARE_ORIGIN } });
    assert.equal(prod.status, 200);
  });
  pass('production wildcard is ignored');

  // 8. Mixed wildcard + explicit origin: only explicit origin works
  await withServer(
    { NODE_ENV: 'production', CORS_ORIGIN: '*,https://good.test' },
    async (base) => {
      const good = await request(base, '/health', { headers: { Origin: 'https://good.test' } });
      assert.equal(good.status, 200);
      const evil = await request(base, '/health', { headers: { Origin: 'https://other.test' } });
      assert.equal(evil.status, 403);
      assert.notEqual(evil.headers['access-control-allow-origin'], '*');
    }
  );
  pass('wildcard mixed with explicit origin never opens access');

  // 9. Development localhost allowed
  await withServer({ NODE_ENV: 'development' }, async (base) => {
    for (const origin of ['http://localhost:3000', 'http://127.0.0.1:3000']) {
      const res = await request(base, '/health', { headers: { Origin: origin } });
      assert.equal(res.status, 200, `${origin} allowed in development`);
      assert.equal(res.headers['access-control-allow-origin'], origin);
    }
    const prod = await request(base, '/health', { headers: { Origin: CLOUDFLARE_ORIGIN } });
    assert.equal(prod.status, 200);
  });
  pass('development localhost allowed');

  // 10. Invalid CORS_ORIGIN format -> safe fallback
  await withServer(
    { NODE_ENV: 'production', CORS_ORIGIN: 'not-a-url, ftp://bad.test, *' },
    async (base) => {
      const prod = await request(base, '/health', { headers: { Origin: CLOUDFLARE_ORIGIN } });
      assert.equal(prod.status, 200);
      const evil = await request(base, '/health', { headers: { Origin: 'https://evil.example' } });
      assert.equal(evil.status, 403);
    }
  );
  pass('invalid CORS_ORIGIN falls back safely');

  // 11. Production env containing localhost -> localhost filtered, production kept
  await withServer(
    {
      NODE_ENV: 'production',
      CORS_ORIGIN: `${CLOUDFLARE_ORIGIN},http://localhost:3000,http://127.0.0.1:3000`,
    },
    async (base) => {
      const prod = await request(base, '/health', { headers: { Origin: CLOUDFLARE_ORIGIN } });
      assert.equal(prod.status, 200);
      const local = await request(base, '/health', { headers: { Origin: 'http://localhost:3000' } });
      assert.equal(local.status, 403);
    }
  );
  pass('localhost filtered in production even if listed');

  // 12. Env variable replaces defaults (no conflict)
  await withServer(
    { NODE_ENV: 'production', CORS_ORIGIN: 'https://only-this.test' },
    async (base) => {
      const allowed = await request(base, '/health', { headers: { Origin: 'https://only-this.test' } });
      assert.equal(allowed.status, 200);
      const notListed = await request(base, '/health', { headers: { Origin: CLOUDFLARE_ORIGIN } });
      assert.equal(notListed.status, 403);
    }
  );
  pass('env value replaces default list without conflict');

  // 13. Disallowed preflight returns 403 without CORS headers
  await withServer({ NODE_ENV: 'production' }, async (base) => {
    const res = await request(base, '/api/ai/ad-lab', {
      method: 'OPTIONS',
      headers: {
        Origin: 'https://evil.example',
        'Access-Control-Request-Method': 'POST',
      },
    });
    assert.equal(res.status, 403);
    assert.equal(res.json?.error, 'cors_origin_not_allowed');
    assert.equal(res.headers['access-control-allow-origin'], undefined);
  });
  pass('disallowed preflight blocked');

  // 14. No Origin header (server-to-server/curl) still reaches route
  await withServer({ NODE_ENV: 'production' }, async (base) => {
    const res = await request(base, '/health');
    assert.equal(res.status, 200);
    assert.equal(res.json?.status, 'ok');
  });
  pass('requests without Origin are not CORS-blocked');

  console.log(`\nCORS tests passed: ${passed}`);
}

main().catch((err) => {
  restoreEnv();
  console.error(err);
  process.exit(1);
});
