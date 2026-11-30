import { createRemoteJWKSet, jwtVerify } from 'jose';
import { normalizeHostname } from './validate.js';

const LOCAL_HOSTNAMES = new Set(['localhost', '127.0.0.1', '::1']);
const MAX_JWKS_CACHE = 8;

// Module-scoped JWKS cache keyed by normalized issuer URL so warm isolates reuse parsed CryptoKeys.
const jwksCache = new Map();

export class AuthError extends Error {
  constructor(message, code = 'UNAUTHORIZED', status = 401) {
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

/**
 * Verifies Cloudflare Access JWT assertion (supports human users & Service Tokens).
 * Allows optional `customJwks` injection for deterministic unit testing.
 */
export async function verifyAdminAuth(request, url, env = {}, options = {}) {
  if (isLocalDevRequest(url, env)) {
    return {
      authenticated: true,
      devMode: true,
      identity: 'dev@localhost',
      type: 'local-dev',
    };
  }

  const issuer = normalizeTeamIssuer(env.CF_ACCESS_TEAM_DOMAIN);
  const audience = typeof env.CF_ACCESS_AUD === 'string' ? env.CF_ACCESS_AUD.trim() : '';

  if (!issuer || !audience) {
    throw new AuthError(
      'Cloudflare Access secrets (CF_ACCESS_TEAM_DOMAIN and CF_ACCESS_AUD) are not configured on this Worker.',
      'MISCONFIGURED',
      503,
    );
  }

  const token = request.headers.get('Cf-Access-Jwt-Assertion');
  if (!token) {
    throw new AuthError(
      'Missing Cloudflare Access JWT assertion header.',
      'UNAUTHORIZED',
      401,
    );
  }

  const jwks = options.customJwks || getCachedJwks(issuer);

  try {
    const { payload } = await jwtVerify(token, jwks, {
      issuer,
      audience,
      algorithms: ['RS256'],
    });

    const email = typeof payload.email === 'string' && payload.email ? payload.email : null;
    const serviceName = typeof payload.common_name === 'string' && payload.common_name ? payload.common_name : null;
    const identity = email || serviceName || (typeof payload.sub === 'string' && payload.sub) || 'authenticated';

    return {
      authenticated: true,
      devMode: false,
      identity,
      type: email ? 'user' : 'service-token',
      payload,
    };
  } catch {
    throw new AuthError(
      'Invalid or expired Cloudflare Access token.',
      'FORBIDDEN',
      403,
    );
  }
}

/**
 * Verifies Origin header on state-changing requests (CSRF defense-in-depth).
 * CLI/Service-Token calls without an Origin header are permitted once JWT-authenticated.
 */
export function verifyCsrfOrigin(request, url) {
  const method = request.method.toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') {
    return;
  }

  const origin = request.headers.get('Origin');
  if (!origin) return;

  let originUrl;
  try {
    originUrl = new URL(origin);
  } catch {
    throw new AuthError('Malformed Origin header.', 'ORIGIN_MISMATCH', 403);
  }

  if (normalizeHostname(originUrl.hostname) !== normalizeHostname(url.hostname)) {
    throw new AuthError('Cross-origin mutation request blocked.', 'ORIGIN_MISMATCH', 403);
  }
}
