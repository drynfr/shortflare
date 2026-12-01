import test from 'node:test';
import assert from 'node:assert/strict';
import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair } from 'jose';
import {
  AuthError,
  createAdminSessionCookie,
  isLocalDevRequest,
  verifyAdminAuth,
  verifyCsrfOrigin,
} from '../src/auth.js';

const ISSUER = 'https://test-team.cloudflareaccess.com';
const AUD = 'a'.repeat(64);

test('Double-gated DEV_MODE never bypasses auth on public/production hostnames', async () => {
  assert.equal(isLocalDevRequest(new URL('http://localhost:8787/api/links'), { DEV_MODE: 'true' }), true);
  assert.equal(isLocalDevRequest(new URL('http://127.0.0.1:8787/api/links'), { DEV_MODE: 'true' }), true);

  // Even if DEV_MODE=true is accidentally set in Cloudflare Dashboard, non-localhost NEVER bypasses!
  assert.equal(isLocalDevRequest(new URL('https://admin.example.com/api/links'), { DEV_MODE: 'true' }), false);

  await assert.rejects(
    () =>
      verifyAdminAuth(
        new Request('https://admin.example.com/api/links'),
        new URL('https://admin.example.com/api/links'),
        { DEV_MODE: 'true', CF_ACCESS_TEAM_DOMAIN: 'test-team.cloudflareaccess.com', CF_ACCESS_AUD: AUD },
      ),
    (err) => err instanceof AuthError && err.status === 401,
  );
});

test('verifyAdminAuth validates RS256 human & Service Token JWTs and rejects tampering', async () => {
  const { publicKey, privateKey } = await generateKeyPair('RS256');
  const publicJwk = await exportJWK(publicKey);
  publicJwk.kid = 'key-1';
  publicJwk.alg = 'RS256';
  publicJwk.use = 'sig';
  const customJwks = createLocalJWKSet({ keys: [publicJwk] });

  const env = {
    CF_ACCESS_TEAM_DOMAIN: 'test-team.cloudflareaccess.com',
    CF_ACCESS_AUD: AUD,
  };

  // 1. Valid human token
  const userJwt = await new SignJWT({ email: 'owner@example.com' })
    .setProtectedHeader({ alg: 'RS256', kid: 'key-1' })
    .setIssuer(ISSUER)
    .setAudience(AUD)
    .setExpirationTime('10m')
    .sign(privateKey);

  const userRes = await verifyAdminAuth(
    new Request('https://admin.example.com/api/links', {
      headers: { 'Cf-Access-Jwt-Assertion': userJwt },
    }),
    new URL('https://admin.example.com/api/links'),
    env,
    { customJwks },
  );
  assert.equal(userRes.identity, 'owner@example.com');
  assert.equal(userRes.type, 'user');

  // 2. Valid Service Token (common_name, no email)
  const serviceJwt = await new SignJWT({ common_name: 'n8n-automation' })
    .setProtectedHeader({ alg: 'RS256', kid: 'key-1' })
    .setIssuer(ISSUER)
    .setAudience(AUD)
    .setExpirationTime('10m')
    .sign(privateKey);

  const svcRes = await verifyAdminAuth(
    new Request('https://admin.example.com/api/links', {
      headers: { 'Cf-Access-Jwt-Assertion': serviceJwt },
    }),
    new URL('https://admin.example.com/api/links'),
    env,
    { customJwks },
  );
  assert.equal(svcRes.identity, 'n8n-automation');
  assert.equal(svcRes.type, 'service-token');

  // 3. Wrong audience -> 403
  const wrongAudJwt = await new SignJWT({ email: 'owner@example.com' })
    .setProtectedHeader({ alg: 'RS256', kid: 'key-1' })
    .setIssuer(ISSUER)
    .setAudience('b'.repeat(64))
    .setExpirationTime('10m')
    .sign(privateKey);

  await assert.rejects(
    () =>
      verifyAdminAuth(
        new Request('https://admin.example.com/api/links', {
          headers: { 'Cf-Access-Jwt-Assertion': wrongAudJwt },
        }),
        new URL('https://admin.example.com/api/links'),
        env,
        { customJwks },
      ),
    (err) => err instanceof AuthError && err.status === 403,
  );

  // 4. Missing secrets in production -> fail closed (503 MISCONFIGURED)
  await assert.rejects(
    () =>
      verifyAdminAuth(
        new Request('https://admin.example.com/api/links'),
        new URL('https://admin.example.com/api/links'),
        {},
      ),
    (err) => err instanceof AuthError && err.code === 'MISCONFIGURED' && err.status === 503,
  );
});

test('verifyCsrfOrigin blocks cross-origin mutations while allowing same-origin & CLI requests', () => {
  const targetUrl = new URL('https://admin.example.com/api/links');

  // Same-origin browser POST -> allowed
  assert.doesNotThrow(() =>
    verifyCsrfOrigin(
      new Request(targetUrl, { method: 'POST', headers: { Origin: 'https://admin.example.com' } }),
      targetUrl,
    ),
  );

  // Headerless Service Token / curl POST -> allowed
  assert.doesNotThrow(() =>
    verifyCsrfOrigin(new Request(targetUrl, { method: 'POST' }), targetUrl),
  );

  // Cross-origin evil POST -> blocked
  assert.throws(
    () =>
      verifyCsrfOrigin(
        new Request(targetUrl, { method: 'POST', headers: { Origin: 'https://evil.example.org' } }),
        targetUrl,
      ),
    (err) => err instanceof AuthError && err.code === 'ORIGIN_MISMATCH' && err.status === 403,
  );

  // Cookie-authenticated POST with neither Origin, Referer, nor X-Requested-With -> blocked
  assert.throws(
    () =>
      verifyCsrfOrigin(new Request(targetUrl, { method: 'POST' }), targetUrl, { type: 'session-cookie' }),
    (err) => err instanceof AuthError && err.code === 'ORIGIN_MISMATCH' && err.status === 403,
  );

  // Cookie-authenticated POST with X-Requested-With: ShortFlare -> allowed
  assert.doesNotThrow(() =>
    verifyCsrfOrigin(
      new Request(targetUrl, { method: 'POST', headers: { 'X-Requested-With': 'ShortFlare' } }),
      targetUrl,
      { type: 'session-cookie' },
    ),
  );

  // Cloudflare Access browser user POST missing Origin, Referer, and X-Requested-With -> blocked
  assert.throws(
    () =>
      verifyCsrfOrigin(new Request(targetUrl, { method: 'POST' }), targetUrl, { type: 'user' }),
    (err) => err instanceof AuthError && err.code === 'ORIGIN_MISMATCH' && err.status === 403,
  );

  // Service token & Bearer token CLI POST without Origin/Referer -> allowed
  for (const apiType of ['service-token', 'bearer-token']) {
    assert.doesNotThrow(() =>
      verifyCsrfOrigin(new Request(targetUrl, { method: 'POST' }), targetUrl, { type: apiType }),
    );
  }
});

test('ADMIN_SECRET mode enforces >=32 chars, HKDF key separation, Bearer & HMAC session cookies, and uniform 401', async () => {
  const adminUrl = new URL('https://admin.example.com/api/links');

  // 1. Weak secret (<32 chars) -> 503 MISCONFIGURED
  await assert.rejects(
    () => verifyAdminAuth(new Request(adminUrl), adminUrl, { ADMIN_SECRET: 'short_secret_under_32_chars' }),
    (err) => err instanceof AuthError && err.code === 'MISCONFIGURED' && err.status === 503,
  );

  const strongSecret = 'sf_test_secret_9876543210_abcdef_32plus!';
  const env = { ADMIN_SECRET: strongSecret };

  // 2. Valid Bearer token (for n8n / CLI) -> allowed
  const bearerRes = await verifyAdminAuth(
    new Request(adminUrl, { headers: { Authorization: `Bearer ${strongSecret}` } }),
    adminUrl,
    env,
  );
  assert.equal(bearerRes.authMode, 'admin-secret');
  assert.equal(bearerRes.type, 'bearer-token');

  // 3. Wrong Bearer token -> uniform 401 "Unauthorized"
  await assert.rejects(
    () =>
      verifyAdminAuth(
        new Request(adminUrl, { headers: { Authorization: 'Bearer wrong_secret_value_12345678901234' } }),
        adminUrl,
        env,
      ),
    (err) => err instanceof AuthError && err.status === 401 && err.message === 'Unauthorized',
  );

  // 4. Signed __Host-sf_session cookie works on matching host, fails on another host or after expiry
  const setCookie = await createAdminSessionCookie(adminUrl, strongSecret, 1_700_000_000_000);
  assert.match(setCookie, /^__Host-sf_session=/);
  const cookiePair = setCookie.split(';')[0];

  const cookieRes = await verifyAdminAuth(
    new Request(adminUrl, { headers: { Cookie: cookiePair } }),
    adminUrl,
    env,
    { nowMs: 1_700_000_060_000 },
  );
  assert.equal(cookieRes.type, 'session-cookie');

  // Replay on different hostname -> 401
  const otherHostUrl = new URL('https://other.example.com/api/links');
  await assert.rejects(
    () =>
      verifyAdminAuth(
        new Request(otherHostUrl, { headers: { Cookie: cookiePair } }),
        otherHostUrl,
        env,
        { nowMs: 1_700_000_060_000 },
      ),
    (err) => err instanceof AuthError && err.status === 401,
  );

  // Expired after 8 days -> 401
  await assert.rejects(
    () =>
      verifyAdminAuth(
        new Request(adminUrl, { headers: { Cookie: cookiePair } }),
        adminUrl,
        env,
        { nowMs: 1_700_000_000_000 + 8 * 86_400_000 },
      ),
    (err) => err instanceof AuthError && err.status === 401,
  );
});
