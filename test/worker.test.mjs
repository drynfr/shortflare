import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import worker from '../src/index.js';
import { APP_VERSION } from '../src/version.js';

function createMockEnv(overrides = {}) {
  const store = new Map();
  let getCalls = 0;
  let putCalls = 0;

  const LINKS_KV = {
    get stats() {
      return { getCalls, putCalls };
    },
    async get(key, opts) {
      getCalls += 1;
      const entry = store.get(key);
      if (!entry) return null;
      if (opts && opts.type === 'json') {
        return JSON.parse(entry.value);
      }
      return entry.value;
    },
    async put(key, value, opts = {}) {
      putCalls += 1;
      store.set(key, {
        value,
        metadata: opts.metadata || null,
        expiration: opts.expiration,
      });
    },
    async delete(key) {
      store.delete(key);
    },
    async list() {
      const keys = [];
      for (const [name, entry] of store.entries()) {
        keys.push({
          name,
          metadata: entry.metadata,
          expiration: entry.expiration,
        });
      }
      return { keys, list_complete: true };
    },
  };

  const ASSETS = {
    async fetch() {
      return new Response('<html><title>ShortFlare</title></html>', {
        status: 200,
        headers: { 'Content-Type': 'text/html; charset=utf-8' },
      });
    },
  };

  return {
    DEV_MODE: 'true',
    PUBLIC_HOST: 'go.example.com',
    PUBLIC_HOST_ALIASES: 'link.example.com',
    ADMIN_HOST: 'admin.example.com',
    FALLBACK_URL: 'https://example.com',
    LINKS_KV,
    ASSETS,
    ...overrides,
  };
}

test('End-to-end CRUD on localhost dev + zero-get list + zero-write public/alias redirects', async () => {
  const env = createMockEnv();

  // 1. Create a link via localhost Admin API
  const createRes = await worker.fetch(
    new Request('http://localhost:8787/api/links', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        slug: 'Drive-1',
        url: 'https://docs.example.org/folder/123',
        note: 'Shared docs',
      }),
    }),
    env,
  );
  assert.equal(createRes.status, 201);
  const created = await createRes.json();
  assert.equal(created.slug, 'drive-1');

  // 2. List links must perform 0 KV.get() calls
  const getBeforeList = env.LINKS_KV.stats.getCalls;
  const listRes = await worker.fetch(new Request('http://localhost:8787/api/links'), env);
  assert.equal(listRes.status, 200);
  const listed = await listRes.json();
  assert.equal(listed.count, 1);
  assert.equal(env.LINKS_KV.stats.getCalls, getBeforeList);

  // 3. Public redirect on primary host (tolerating uppercase & trailing slash, 0 KV writes!)
  const putsBeforeRedirect = env.LINKS_KV.stats.putCalls;
  const pubRedirect = await worker.fetch(new Request('https://go.example.com/Drive-1/'), env);
  assert.equal(pubRedirect.status, 302);
  assert.equal(pubRedirect.headers.get('Location'), 'https://docs.example.org/folder/123');
  assert.equal(env.LINKS_KV.stats.putCalls, putsBeforeRedirect);

  // 4. Public redirect on alias host (PUBLIC_HOST_ALIASES) serves the exact same link
  const aliasRedirect = await worker.fetch(new Request('https://link.example.com/drive-1'), env);
  assert.equal(aliasRedirect.status, 302);
  assert.equal(aliasRedirect.headers.get('Location'), 'https://docs.example.org/folder/123');

  // 5. Public root '/' redirects to FALLBACK_URL (never leaks Admin SPA HTML!)
  const rootRedirect = await worker.fetch(new Request('https://go.example.com/'), env);
  assert.equal(rootRedirect.status, 302);
  assert.equal(rootRedirect.headers.get('Location'), 'https://example.com');

  // 6. Admin UI serves strict CSP header
  const uiRes = await worker.fetch(new Request('http://localhost:8787/'), env);
  assert.equal(uiRes.status, 200);
  assert.match(uiRes.headers.get('Content-Security-Policy') || '', /default-src 'self'/);

  // 7. Update & Delete link
  const updateRes = await worker.fetch(
    new Request('http://localhost:8787/api/links/drive-1', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: 'https://docs.example.org/folder/updated', note: 'Updated' }),
    }),
    env,
  );
  assert.equal(updateRes.status, 200);

  const delRes = await worker.fetch(
    new Request('http://localhost:8787/api/links/drive-1', { method: 'DELETE' }),
    env,
  );
  assert.equal(delRes.status, 200);

  const missingRedirect = await worker.fetch(new Request('https://go.example.com/drive-1'), env);
  assert.equal(missingRedirect.status, 404);
  assert.match(missingRedirect.headers.get('Content-Security-Policy') || '', /default-src 'none'/);
  const missingHtml = await missingRedirect.text();
  assert.match(missingHtml, /Visit main site/);

  // 8. If FALLBACK_URL is empty OR misconfigured to ADMIN_HOST, public 404 hides the button completely
  const envNoFallback = createMockEnv({ FALLBACK_URL: 'https://admin.example.com' });
  const safe404 = await worker.fetch(new Request('https://go.example.com/unknown'), envNoFallback);
  assert.equal(safe404.status, 404);
  const safe404Html = await safe404.text();
  assert.doesNotMatch(safe404Html, /admin\.example\.com/);
  assert.doesNotMatch(safe404Html, /Visit main site/);
});

test('Production ADMIN_SECRET login/cookie/logout flow & package.json version sync', async () => {
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  assert.equal(pkg.version, APP_VERSION);

  const secret = 'prod_secret_token_at_least_32_characters_long!';
  const env = createMockEnv({
    DEV_MODE: undefined,
    ADMIN_SECRET: secret,
  });

  // 0. Plain HTTP on production ADMIN_HOST redirects browser GETs (301) and rejects /api/* (403)
  const httpNavRes = await worker.fetch(new Request('http://admin.example.com/'), env);
  assert.equal(httpNavRes.status, 301);
  assert.equal(httpNavRes.headers.get('Location'), 'https://admin.example.com/');

  const httpApiRes = await worker.fetch(
    new Request('http://admin.example.com/api/links', {
      headers: { Authorization: `Bearer ${secret}` },
    }),
    env,
  );
  assert.equal(httpApiRes.status, 403);
  const httpApiBody = await httpApiRes.json();
  assert.equal(httpApiBody.code, 'HTTPS_REQUIRED');

  // 1. Unauthenticated UI shell loads login screen with strict anti-cache + Vary + HSTS headers, while /api/links is blocked (401)
  const shellRes = await worker.fetch(new Request('https://admin.example.com/'), env);
  assert.equal(shellRes.status, 200);
  assert.match(shellRes.headers.get('Cache-Control') || '', /private/);
  assert.match(shellRes.headers.get('Vary') || '', /Cookie/);
  assert.match(shellRes.headers.get('Strict-Transport-Security') || '', /max-age=31536000/);

  const unauthApi = await worker.fetch(new Request('https://admin.example.com/api/links'), env);
  assert.equal(unauthApi.status, 401);
  assert.match(unauthApi.headers.get('Vary') || '', /Authorization/);

  const statusBefore = await (
    await worker.fetch(new Request('https://admin.example.com/api/auth/status'), env)
  ).json();
  assert.equal(statusBefore.authenticated, false);
  assert.equal(statusBefore.authMode, 'admin-secret');
  assert.equal(statusBefore.version, APP_VERSION);

  // 2. Sign in via POST /api/auth/login -> receives __Host-sf_session cookie
  const loginRes = await worker.fetch(
    new Request('https://admin.example.com/api/auth/login', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: 'https://admin.example.com',
      },
      body: JSON.stringify({ secret }),
    }),
    env,
  );
  assert.equal(loginRes.status, 200);
  const setCookie = loginRes.headers.get('Set-Cookie') || '';
  assert.match(setCookie, /__Host-sf_session=/);
  const cookieHeader = setCookie.split(';')[0];

  // 3. Cookie grants access to /api/links
  const authedList = await worker.fetch(
    new Request('https://admin.example.com/api/links', {
      headers: { Cookie: cookieHeader },
    }),
    env,
  );
  assert.equal(authedList.status, 200);

  // 4. Logout clears cookie
  const logoutRes = await worker.fetch(
    new Request('https://admin.example.com/api/auth/logout', {
      method: 'POST',
      headers: { Cookie: cookieHeader, Origin: 'https://admin.example.com' },
    }),
    env,
  );
  assert.equal(logoutRes.status, 200);
  assert.match(logoutRes.headers.get('Set-Cookie') || '', /Max-Age=0/);
});
