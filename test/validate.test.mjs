import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_METADATA_BYTES,
  ValidationError,
  buildKvRecord,
  generateRandomSlug,
  getHostConfig,
  normalizeRedirectPath,
  readJsonBody,
  validateExpiresAt,
  validateSlug,
  validateTargetUrl,
} from '../src/validate.js';

const encoder = new TextEncoder();

test('validateTargetUrl allows http/https and blocks dangerous schemes & self-redirects', () => {
  const hostCfg = getHostConfig({
    PUBLIC_HOST: 'go.example.com',
    PUBLIC_HOST_ALIASES: 'link.example.com, s.example.org',
    ADMIN_HOST: 'admin.example.com',
  });

  assert.equal(
    validateTargetUrl('https://github.com/cloudflare/workers-sdk', hostCfg.allInternalHosts),
    'https://github.com/cloudflare/workers-sdk',
  );

  for (const evil of [
    'javascript:alert(1)',
    'data:text/html,<script>alert(1)</script>',
    'vbscript:msgbox(1)',
    'file:///etc/passwd',
  ]) {
    assert.throws(
      () => validateTargetUrl(evil, hostCfg.allInternalHosts),
      (err) => err instanceof ValidationError && err.code === 'INVALID_URL',
    );
  }

  // Block self-redirect to primary, alias, and admin hosts (including trailing-dot variants)
  for (const loopHost of [
    'go.example.com',
    'go.example.com.',
    'LINK.EXAMPLE.COM',
    's.example.org',
    'admin.example.com',
    'admin.example.com.',
  ]) {
    assert.throws(
      () => validateTargetUrl(`https://${loopHost}/abc`, hostCfg.allInternalHosts),
      (err) => err instanceof ValidationError && err.code === 'SELF_REDIRECT',
    );
  }

  // Block loopback, trailing-dot localhost, private network IPs (RFC1918), IPv4-mapped IPv6, and metadata endpoints
  for (const privateTarget of [
    'http://127.0.0.1:8080/admin',
    'http://localhost:3000/api',
    'http://localhost./api',
    'http://sub.localhost./api',
    'http://printer.local./',
    'http://169.254.169.254/latest/meta-data/',
    'http://10.0.0.5/internal',
    'http://172.16.5.4/router',
    'http://192.168.1.1/setup',
    'http://[::1]:8787/',
    'http://[fd00::1]/',
    'http://[fe80::1]/',
    'http://[::ffff:127.0.0.1]/',
    'http://[::ffff:169.254.169.254]/latest/meta-data/',
    'http://[::ffff:172.16.0.1]/',
    'http://[::ffff:192.168.1.1]/',
  ]) {
    assert.throws(
      () => validateTargetUrl(privateTarget, hostCfg.allInternalHosts),
      (err) => err instanceof ValidationError && err.code === 'INVALID_URL',
    );
  }

  // Public IPv6 & IPv4-mapped IPv6 remain valid
  assert.equal(
    validateTargetUrl('https://[2606:4700:4700::1111]/dns-query', hostCfg.allInternalHosts),
    'https://[2606:4700:4700::1111]/dns-query',
  );
  assert.equal(
    validateTargetUrl('https://[::ffff:8.8.8.8]/dns-query', hostCfg.allInternalHosts),
    'https://[::ffff:808:808]/dns-query',
  );
});

test('validateSlug normalizes case, enforces pattern, and blocks reserved paths', () => {
  assert.equal(validateSlug('  Drive_2026-Q4 '), 'drive_2026-q4');

  for (const reserved of ['api', 'ADMIN', 'cdn-cgi', '.well-known', '_go', 'favicon.ico']) {
    assert.throws(
      () => validateSlug(reserved),
      (err) => err instanceof ValidationError && err.code === 'RESERVED_SLUG',
    );
  }

  for (const invalid of ['', 'a/b', 'hello world', 'a'.repeat(65), '../etc']) {
    assert.throws(
      () => validateSlug(invalid),
      (err) => err instanceof ValidationError && err.code === 'INVALID_SLUG',
    );
  }
});

test('normalizeRedirectPath tolerates trailing slashes and uppercase slugs', () => {
  assert.deepEqual(normalizeRedirectPath('/'), { isRoot: true, slug: null });
  assert.deepEqual(normalizeRedirectPath('/Drive-1/'), { isRoot: false, slug: 'drive-1' });
  assert.deepEqual(normalizeRedirectPath('///DOCS///'), { isRoot: false, slug: 'docs' });
  assert.deepEqual(normalizeRedirectPath('/nested/path'), { isRoot: false, slug: null });
  assert.deepEqual(normalizeRedirectPath('/api/'), { isRoot: false, slug: null });
});

test('validateExpiresAt enforces Cloudflare KV 60-second minimum future TTL', () => {
  const now = 1_700_000_000_000;
  assert.deepEqual(validateExpiresAt(null, now), { expiresAt: null, expirationEpoch: undefined });

  // 30s in the future -> rejected
  assert.throws(
    () => validateExpiresAt(new Date(now + 30_000).toISOString(), now),
    (err) => err instanceof ValidationError && err.code === 'INVALID_EXPIRY',
  );

  // 120s in the future -> accepted
  const futureIso = new Date(now + 120_000).toISOString();
  const res = validateExpiresAt(futureIso, now);
  assert.equal(res.expiresAt, futureIso);
  assert.equal(res.expirationEpoch, Math.floor((now + 120_000) / 1000));
});

test('buildKvRecord keeps metadata <= 950 UTF-8 bytes while preserving full URL in value', () => {
  const longUnicodeUrl = `https://example.com/search?q=${'🚀dokumen-penting-'.repeat(70)}`;
  const longNote = 'Catatan panjang '.repeat(10);
  const nowIso = '2026-11-30T12:00:00.000Z';

  const { valueObj, metadata } = buildKvRecord({
    url: longUnicodeUrl,
    note: longNote,
    createdAt: nowIso,
    updatedAt: nowIso,
    expiresAt: null,
  });

  assert.equal(valueObj.v, 1);
  assert.equal(valueObj.url, longUnicodeUrl);
  assert.equal(metadata.truncated, true);
  assert.ok(encoder.encode(JSON.stringify(metadata)).byteLength <= MAX_METADATA_BYTES);
});

test('readJsonBody enforces 16 KB limit even without Content-Length header', async () => {
  const oversized = JSON.stringify({ url: 'https://example.com/' + 'a'.repeat(18_000) });
  const req = new Request('https://admin.example.com/api/links', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: oversized,
  });

  await assert.rejects(
    () => readJsonBody(req),
    (err) => err instanceof ValidationError && err.code === 'PAYLOAD_TOO_LARGE' && err.status === 413,
  );

  const slug = generateRandomSlug(6);
  assert.equal(slug.length, 6);
  assert.match(slug, /^[a-z0-9]{6}$/);
});
