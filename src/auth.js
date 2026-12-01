import { createRemoteJWKSet, jwtVerify } from 'jose';
import { normalizeHostname } from './validate.js';

const LOCAL_HOSTNAMES = new Set(['localhost', '127.0.0.1', '::1']);
const MAX_JWKS_CACHE = 8;
export const MIN_ADMIN_SECRET_LENGTH = 32;
export const SESSION_TTL_SECONDS = 7 * 24 * 60 * 60; // 7 days

const HKDF_SALT = new TextEncoder().encode('shortflare-hkdf-salt-v1');
const HKDF_INFO = new TextEncoder().encode('shortflare-session-cookie-v1');
const encoder = new TextEncoder();

// Module-scoped JWKS cache (stores only public Cloudflare cert fetchers, zero user/session state).
const jwksCache = new Map();

export class AuthError extends Error {
  constructor(message = 'Unauthorized', code = 'UNAUTHORIZED', status = 401) {
    super(message);
    this.name = 'AuthError';
    this.code = code;
    this.status = status;
  }
}

/**
 * Double-gated DEV_MODE check: requires BOTH env.DEV_MODE === "true" AND a loopback hostname.
 */
export function isLocalDevRequest(url, env = {}) {
  if (env.DEV_MODE !== 'true') return false;
  const host = normalizeHostname(url.hostname);
  return LOCAL_HOSTNAMES.has(host);
}

/**
 * Normalizes CF_ACCESS_TEAM_DOMAIN into a canonical https://<domain> issuer URL.
 */
export function normalizeTeamIssuer(rawTeamDomain) {
  if (!rawTeamDomain || typeof rawTeamDomain !== 'string') return '';
  let cleaned = rawTeamDomain.trim().replace(/\/+$/, '');
  if (!cleaned) return '';
  if (!/^https?:\/\//i.test(cleaned)) {
    cleaned = `https://${cleaned}`;
  }
  try {
    const parsed = new URL(cleaned);
    if (parsed.protocol !== 'https:') return '';
    return parsed.origin;
  } catch {
    return '';
  }
}

/**
 * Fail-closed authentication mode resolver.
 * Priority: 1. local-dev -> 2. cf-access -> 3. admin-secret (>=32 chars) -> 4. misconfigured (503)
 */
export function resolveAuthMode(url, env = {}) {
  if (isLocalDevRequest(url, env)) {
    return { mode: 'local-dev' };
  }

  const issuer = normalizeTeamIssuer(env.CF_ACCESS_TEAM_DOMAIN);
  const audience = typeof env.CF_ACCESS_AUD === 'string' ? env.CF_ACCESS_AUD.trim() : '';
  if (issuer && audience) {
    return { mode: 'cf-access', issuer, audience };
  }

  const rawSecret = typeof env.ADMIN_SECRET === 'string' ? env.ADMIN_SECRET.trim() : '';
  if (rawSecret) {
    if (rawSecret.length < MIN_ADMIN_SECRET_LENGTH) {
      return {
        mode: 'misconfigured',
        reason: `ADMIN_SECRET must be at least ${MIN_ADMIN_SECRET_LENGTH} characters long.`,
      };
    }
    return { mode: 'admin-secret', adminSecret: rawSecret };
  }

  return {
    mode: 'misconfigured',
    reason:
      `Configure either ADMIN_SECRET (${MIN_ADMIN_SECRET_LENGTH}+ chars) OR Cloudflare Access secrets (CF_ACCESS_TEAM_DOMAIN and CF_ACCESS_AUD) in Worker Settings.`,
  };
}

function getCachedJwks(issuer) {
  let jwks = jwksCache.get(issuer);
  if (!jwks) {
    if (jwksCache.size >= MAX_JWKS_CACHE) {
      const oldestKey = jwksCache.keys().next().value;
      jwksCache.delete(oldestKey);
    }
    jwks = createRemoteJWKSet(new URL(`${issuer}/cdn-cgi/access/certs`));
    jwksCache.set(issuer, jwks);
  }
  return jwks;
}

function constantTimeBufferEqual(bufA, bufB) {
  if (typeof crypto.subtle.timingSafeEqual === 'function') {
    return crypto.subtle.timingSafeEqual(bufA, bufB);
  }
  const a = new Uint8Array(bufA);
  const b = new Uint8Array(bufB);
  if (a.byteLength !== b.byteLength) return false;
  let diff = 0;
  for (let i = 0; i < a.byteLength; i++) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

/**
 * Constant-time string comparison using fixed 32-byte SHA-256 digests so secret length never leaks.
 */
export async function timingSafeSecretEqual(candidate, expected) {
  if (typeof candidate !== 'string' || typeof expected !== 'string' || !candidate || !expected) {
    return false;
  }
  const [hashA, hashB] = await Promise.all([
    crypto.subtle.digest('SHA-256', encoder.encode(candidate)),
    crypto.subtle.digest('SHA-256', encoder.encode(expected)),
  ]);
  return constantTimeBufferEqual(hashA, hashB);
}

function bytesToBase64Url(bytes) {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function bytesToHex(bytes) {
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

/**
 * Cryptographic Key Separation: derives a dedicated HMAC-SHA256 subkey from ADMIN_SECRET via HKDF-SHA256
 * so the raw master secret is never used directly to sign browser cookies.
 */
async function deriveSessionSigningKey(adminSecret) {
  const baseKey = await crypto.subtle.importKey(
    'raw',
    encoder.encode(adminSecret),
    'HKDF',
    false,
    ['deriveKey'],
  );
  return crypto.subtle.deriveKey(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: HKDF_SALT,
      info: HKDF_INFO,
    },
    baseKey,
    { name: 'HMAC', hash: 'SHA-256', length: 256 },
    false,
    ['sign'],
  );
}

async function computeSessionSignature(adminSecret, host, expStr, nonceHex) {
  const derivedKey = await deriveSessionSigningKey(adminSecret);
  const data = encoder.encode(`v1:${normalizeHostname(host)}:${expStr}:${nonceHex}`);
  const sig = await crypto.subtle.sign('HMAC', derivedKey, data);
  return bytesToBase64Url(new Uint8Array(sig));
}

export function getSessionCookieName(url) {
  return url.protocol === 'https:' ? '__Host-sf_session' : 'sf_session';
}

function parseCookieHeader(cookieHeader, targetName) {
  if (!cookieHeader) return '';
  for (const part of cookieHeader.split(';')) {
    const eqIdx = part.indexOf('=');
    if (eqIdx === -1) continue;
    const name = part.slice(0, eqIdx).trim();
    if (name === targetName) {
      return part.slice(eqIdx + 1).trim();
    }
  }
  return '';
}

/**
 * Issues a signed stateless HMAC-SHA256 session cookie (via HKDF subkey) bound to url.hostname.
 */
export async function createAdminSessionCookie(url, adminSecret, nowMs = Date.now()) {
  const expSec = Math.floor(nowMs / 1000) + SESSION_TTL_SECONDS;
  const nonceBytes = new Uint8Array(12);
  crypto.getRandomValues(nonceBytes);
  const nonceHex = bytesToHex(nonceBytes);
  const sig = await computeSessionSignature(adminSecret, url.hostname, String(expSec), nonceHex);
  const token = `${expSec}.${nonceHex}.${sig}`;
  const cookieName = getSessionCookieName(url);
  const secureAttr = url.protocol === 'https:' ? '; Secure' : '';
  return `${cookieName}=${token}; Max-Age=${SESSION_TTL_SECONDS}; Path=/; HttpOnly; SameSite=Strict${secureAttr}`;
}

export function clearAdminSessionCookie(url) {
  const cookieName = getSessionCookieName(url);
  const secureAttr = url.protocol === 'https:' ? '; Secure' : '';
  return `${cookieName}=; Max-Age=0; Path=/; HttpOnly; SameSite=Strict${secureAttr}`;
}

/**
 * Verifies cryptographic HMAC signature FIRST, then checks expiration timestamp SECOND
 * to prevent timing/oracle distinction between tampered and expired tokens.
 */
export async function verifyAdminSessionToken(token, url, adminSecret, nowMs = Date.now()) {
  if (!token || typeof token !== 'string') return false;
  const parts = token.split('.');
  if (parts.length !== 3) return false;
  const [expStr, nonceHex, providedSig] = parts;
  if (!/^\d{1,15}$/.test(expStr) || !/^[a-f0-9]{24}$/.test(nonceHex) || !providedSig) {
    return false;
  }

  const expectedSig = await computeSessionSignature(adminSecret, url.hostname, expStr, nonceHex);
  const sigOk = await timingSafeSecretEqual(providedSig, expectedSig);
  if (!sigOk) return false;

  const expSec = Number(expStr);
  return Number.isSafeInteger(expSec) && Math.floor(nowMs / 1000) < expSec;
}

/**
 * Verifies Admin authentication across Local Dev, Cloudflare Access JWT, or ADMIN_SECRET (Cookie / Bearer).
 * All authentication failures return uniform generic messages to avoid oracle leaks.
 */
export async function verifyAdminAuth(request, url, env = {}, options = {}) {
  const modeInfo = resolveAuthMode(url, env);

  if (modeInfo.mode === 'local-dev') {
    return {
      authenticated: true,
      devMode: true,
      authMode: 'local-dev',
      identity: 'dev@localhost',
      type: 'local-dev',
    };
  }

  if (modeInfo.mode === 'misconfigured') {
    throw new AuthError(modeInfo.reason, 'MISCONFIGURED', 503);
  }

  if (modeInfo.mode === 'cf-access') {
    const token = request.headers.get('Cf-Access-Jwt-Assertion');
    if (!token) {
      throw new AuthError('Unauthorized', 'UNAUTHORIZED', 401);
    }

    const jwks = options.customJwks || getCachedJwks(modeInfo.issuer);
    try {
      const { payload } = await jwtVerify(token, jwks, {
        issuer: modeInfo.issuer,
        audience: modeInfo.audience,
        algorithms: ['RS256'],
      });

      const email = typeof payload.email === 'string' && payload.email ? payload.email : null;
      const serviceName = typeof payload.common_name === 'string' && payload.common_name ? payload.common_name : null;
      const identity = email || serviceName || (typeof payload.sub === 'string' && payload.sub) || 'authenticated';

      return {
        authenticated: true,
        devMode: false,
        authMode: 'cf-access',
        identity,
        type: email ? 'user' : 'service-token',
        payload,
      };
    } catch {
      throw new AuthError('Forbidden', 'FORBIDDEN', 403);
    }
  }

  // mode === 'admin-secret': accept Authorization: Bearer <ADMIN_SECRET> ONLY via header (never URL query)
  const authHeader = request.headers.get('Authorization') || '';
  if (authHeader.startsWith('Bearer ')) {
    const bearer = authHeader.slice('Bearer '.length).trim();
    const ok = await timingSafeSecretEqual(bearer, modeInfo.adminSecret);
    if (!ok) {
      throw new AuthError('Unauthorized', 'UNAUTHORIZED', 401);
    }
    return {
      authenticated: true,
      devMode: false,
      authMode: 'admin-secret',
      identity: 'api-token',
      type: 'bearer-token',
    };
  }

  const cookieName = getSessionCookieName(url);
  const sessionToken = parseCookieHeader(request.headers.get('Cookie'), cookieName);
  if (!sessionToken) {
    throw new AuthError('Unauthorized', 'UNAUTHORIZED', 401);
  }

  const validCookie = await verifyAdminSessionToken(sessionToken, url, modeInfo.adminSecret, options.nowMs);
  if (!validCookie) {
    throw new AuthError('Unauthorized', 'UNAUTHORIZED', 401);
  }

  return {
    authenticated: true,
    devMode: false,
    authMode: 'admin-secret',
    identity: 'admin',
    type: 'session-cookie',
  };
}

/**
 * Verifies Origin / Referer on state-changing requests (CSRF defense-in-depth).
 * Browser-authenticated mutations (session cookie or Access user) MUST present Origin/Referer OR X-Requested-With.
 */
export function verifyCsrfOrigin(request, url, authContext = null) {
  const method = request.method.toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') {
    return;
  }

  const expectedHost = normalizeHostname(url.hostname);
  const origin = request.headers.get('Origin');

  if (origin) {
    let originUrl;
    try {
      originUrl = new URL(origin);
    } catch {
      throw new AuthError('Forbidden', 'ORIGIN_MISMATCH', 403);
    }
    if (normalizeHostname(originUrl.hostname) !== expectedHost) {
      throw new AuthError('Forbidden', 'ORIGIN_MISMATCH', 403);
    }
    return;
  }

  const referer = request.headers.get('Referer');
  if (referer) {
    let refUrl;
    try {
      refUrl = new URL(referer);
    } catch {
      throw new AuthError('Forbidden', 'ORIGIN_MISMATCH', 403);
    }
    if (normalizeHostname(refUrl.hostname) !== expectedHost) {
      throw new AuthError('Forbidden', 'ORIGIN_MISMATCH', 403);
    }
    return;
  }

  // If authenticated via browser session (cookie or Cloudflare Access user) and Origin/Referer were stripped, require XHR header
  if (authContext && (authContext.type === 'session-cookie' || authContext.type === 'user')) {
    if (request.headers.get('X-Requested-With') !== 'ShortFlare') {
      throw new AuthError('Forbidden', 'ORIGIN_MISMATCH', 403);
    }
  }
}
