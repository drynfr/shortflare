import {
  AuthError,
  clearAdminSessionCookie,
  createAdminSessionCookie,
  isLocalDevRequest,
  resolveAuthMode,
  timingSafeSecretEqual,
  verifyAdminAuth,
  verifyCsrfOrigin,
} from './auth.js';
import { handleApi, jsonResponse } from './api.js';
import { handleRedirect } from './redirect.js';
import { ValidationError, getHostConfig, normalizeHostname, readJsonBody } from './validate.js';
import { APP_NAME, APP_VERSION, REPO_URL } from './version.js';

const ADMIN_CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data:",
  "font-src 'self'",
  "connect-src 'self'",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
].join('; ');

const ADMIN_ASSET_HEADERS = {
  'Content-Security-Policy': ADMIN_CSP,
  'Cache-Control': 'no-store, no-cache, must-revalidate, private',
  Vary: 'Cookie, Authorization, Cf-Access-Jwt-Assertion',
  'Strict-Transport-Security': 'max-age=31536000',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
};

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Renders a CSP-compliant ('self' stylesheet) setup card instead of inline <style>.
 */
function renderSetupRequiredResponse(request, message, code = 'MISCONFIGURED', status = 503) {
  const url = new URL(request.url);
  if (url.pathname.startsWith('/api/')) {
    return jsonResponse({ error: message, code }, status);
  }

  const safeCode = escapeHtml(code);
  const safeMessage = escapeHtml(message);
  const safeVersion = escapeHtml(`${APP_NAME} ${APP_VERSION}`);

  const html = `<!doctype html>
<html lang="en" data-theme="dark">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>Setup Required | ShortFlare</title>
  <link rel="icon" href="/favicon.svg" type="image/svg+xml">
  <link rel="stylesheet" href="/styles.css">
</head>
<body>
  <div class="center-screen">
    <main class="auth-card">
      <div class="auth-brand">
        <img src="/favicon.svg" width="38" height="38" alt="ShortFlare">
        <span class="brand-name">Short<span class="brand-flare">Flare</span></span>
      </div>
      <span class="pill-badge pill-dev">${safeCode}</span>
      <h1 class="setup-title">Configuration incomplete</h1>
      <p class="setup-desc">${safeMessage}</p>
    </main>
    <footer class="app-footer">
      <a href="${REPO_URL}" target="_blank" rel="noopener noreferrer" class="footer-link">GitHub</a>
      <span class="footer-sep">|</span>
      <span class="footer-version">${safeVersion}</span>
    </footer>
  </div>
</body>
</html>`;

  return new Response(html, {
    status,
    headers: {
      ...ADMIN_ASSET_HEADERS,
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
}

async function serveAdminAsset(request, env) {
  if (!env.ASSETS || typeof env.ASSETS.fetch !== 'function') {
    return renderSetupRequiredResponse(request, 'Static ASSETS binding is not configured on this Worker.');
  }

  const assetRes = await env.ASSETS.fetch(request);
  const headers = new Headers(assetRes.headers);
  for (const [k, v] of Object.entries(ADMIN_ASSET_HEADERS)) {
    headers.set(k, v);
  }
  return new Response(assetRes.body, {
    status: assetRes.status,
    statusText: assetRes.statusText,
    headers,
  });
}

/**
 * Handles /api/auth/status, /api/auth/login, and /api/auth/logout.
 */
async function handleAuthEndpoints(request, url, env) {
  const pathname = url.pathname.replace(/\/+$/, '');
  const method = request.method.toUpperCase();
  const modeInfo = resolveAuthMode(url, env);

  if (modeInfo.mode === 'misconfigured') {
    return jsonResponse({ error: modeInfo.reason, code: 'MISCONFIGURED' }, 503);
  }

  if (pathname === '/api/auth/status') {
    if (method !== 'GET') {
      return jsonResponse({ error: 'Method not allowed.', code: 'METHOD_NOT_ALLOWED' }, 405, { Allow: 'GET' });
    }
    try {
      const authCtx = await verifyAdminAuth(request, url, env);
      return jsonResponse({
        authenticated: true,
        authMode: authCtx.authMode,
        user: authCtx.identity,
        appName: APP_NAME,
        version: APP_VERSION,
        repoUrl: REPO_URL,
      });
    } catch {
      return jsonResponse({
        authenticated: false,
        authMode: modeInfo.mode,
        appName: APP_NAME,
        version: APP_VERSION,
        repoUrl: REPO_URL,
      });
    }
  }

  // Enforce strict CSRF check (Origin/Referer or X-Requested-With) on login/logout mutations
  try {
    verifyCsrfOrigin(request, url, { type: 'session-cookie' });
  } catch (err) {
    if (err instanceof AuthError) {
      return jsonResponse({ error: err.message, code: err.code }, err.status);
    }
    return jsonResponse({ error: 'Forbidden.', code: 'FORBIDDEN' }, 403);
  }

  if (pathname === '/api/auth/login') {
    if (method !== 'POST') {
      return jsonResponse({ error: 'Method not allowed.', code: 'METHOD_NOT_ALLOWED' }, 405, { Allow: 'POST' });
    }
    if (modeInfo.mode !== 'admin-secret') {
      return jsonResponse({ error: 'Password sign-in is not enabled on this Worker.', code: 'BAD_REQUEST' }, 400);
    }

    let body;
    try {
      body = await readJsonBody(request);
    } catch (err) {
      if (err instanceof ValidationError) {
        return jsonResponse({ error: err.message, code: err.code }, err.status);
      }
      return jsonResponse({ error: 'Invalid request body.', code: 'BAD_REQUEST' }, 400);
    }

    const candidate = typeof body.secret === 'string' ? body.secret.trim() : '';
    const valid = await timingSafeSecretEqual(candidate, modeInfo.adminSecret);
    if (!valid) {
      return jsonResponse({ error: 'Unauthorized', code: 'UNAUTHORIZED' }, 401);
    }

    const setCookie = await createAdminSessionCookie(url, modeInfo.adminSecret);
    return jsonResponse(
      { ok: true, authenticated: true, authMode: 'admin-secret', user: 'admin' },
      200,
      { 'Set-Cookie': setCookie },
    );
  }

  if (pathname === '/api/auth/logout') {
    if (method !== 'POST') {
      return jsonResponse({ error: 'Method not allowed.', code: 'METHOD_NOT_ALLOWED' }, 405, { Allow: 'POST' });
    }
    return jsonResponse(
      { ok: true, authenticated: false },
      200,
      { 'Set-Cookie': clearAdminSessionCookie(url) },
    );
  }

  return jsonResponse({ error: 'Auth endpoint not found.', code: 'NOT_FOUND' }, 404);
}

export default {
  async fetch(request, env, _ctx) {
    const url = new URL(request.url);

    // Allow styling & favicon on setup-required screens while keeping PUBLIC_HOST strictly isolated
    const reqHost = normalizeHostname(url.hostname);
    const hostConfig = getHostConfig(env);
    const isPublicHost = hostConfig.publicHosts.includes(reqHost);

    if (!isPublicHost && (url.pathname === '/styles.css' || url.pathname === '/favicon.svg') && env?.ASSETS) {
      if (hostConfig.adminHost && reqHost === hostConfig.adminHost && url.protocol !== 'https:' && !isLocalDevRequest(url, env)) {
        const httpsAssetUrl = new URL(url.toString());
        httpsAssetUrl.protocol = 'https:';
        return new Response(null, {
          status: 301,
          headers: { ...ADMIN_ASSET_HEADERS, Location: httpsAssetUrl.toString() },
        });
      }
      return serveAdminAsset(request, env);
    }

    if (!env || !env.LINKS_KV) {
      return renderSetupRequiredResponse(
        request,
        'KV namespace binding LINKS_KV is missing. Bind LINKS_KV in Cloudflare Dashboard -> Worker -> Settings -> Bindings.',
      );
    }

    const isLocalDev = isLocalDevRequest(url, env);

    // 1. Local development routing (strictly double-gated to DEV_MODE=true AND loopback host)
    if (isLocalDev) {
      if (url.pathname === '/_go' || url.pathname.startsWith('/_go/')) {
        const subPath = url.pathname.slice('/_go'.length) || '/';
        return handleRedirect(request, subPath, env);
      }
      if (url.pathname.startsWith('/api/auth/')) {
        return handleAuthEndpoints(request, url, env);
      }
      return handleAuthenticatedAdmin(request, url, env, {
        authenticated: true,
        devMode: true,
        authMode: 'local-dev',
        identity: 'dev@localhost',
        type: 'local-dev',
      });
    }

    // 2. Public redirect hosts (PUBLIC_HOST + PUBLIC_HOST_ALIASES)
    if (isPublicHost) {
      return handleRedirect(request, url.pathname, env);
    }

    // 3. Admin host (Supports Cloudflare Zero Trust Access OR Built-in ADMIN_SECRET)
    if (hostConfig.adminHost && reqHost === hostConfig.adminHost) {
      const isApiRoute = url.pathname === '/api' || url.pathname.startsWith('/api/');

      // Enforce HTTPS on production ADMIN_HOST so secrets/cookies never travel over plaintext HTTP
      if (url.protocol !== 'https:') {
        if (isApiRoute) {
          return jsonResponse({ error: 'HTTPS is required on ADMIN_HOST.', code: 'HTTPS_REQUIRED' }, 403);
        }
        const method = request.method.toUpperCase();
        if (method === 'GET' || method === 'HEAD') {
          const httpsUrl = new URL(url.toString());
          httpsUrl.protocol = 'https:';
          return new Response(null, {
            status: 301,
            headers: {
              ...ADMIN_ASSET_HEADERS,
              Location: httpsUrl.toString(),
            },
          });
        }
        return new Response('HTTPS is required.', {
          status: 403,
          headers: {
            ...ADMIN_ASSET_HEADERS,
            'Content-Type': 'text/plain; charset=utf-8',
            'Cache-Control': 'no-store',
          },
        });
      }

      const modeInfo = resolveAuthMode(url, env);
      if (modeInfo.mode === 'misconfigured') {
        return renderSetupRequiredResponse(request, modeInfo.reason, 'MISCONFIGURED', 503);
      }

      if (url.pathname.startsWith('/api/auth/')) {
        return handleAuthEndpoints(request, url, env);
      }

      // In admin-secret mode, serve static SPA shell files so the browser can render the login screen.
      // All /api/* data endpoints remain strictly gated by verifyAdminAuth below.
      if (modeInfo.mode === 'admin-secret' && !isApiRoute) {
        return serveAdminAsset(request, env);
      }

      try {
        const authContext = await verifyAdminAuth(request, url, env);
        return await handleAuthenticatedAdmin(request, url, env, authContext);
      } catch (err) {
        if (err instanceof AuthError) {
          if (err.status === 503) {
            return renderSetupRequiredResponse(request, err.message, err.code, 503);
          }
          if (isApiRoute) {
            return jsonResponse({ error: err.message, code: err.code }, err.status);
          }
          return new Response(err.message, {
            status: err.status,
            headers: {
              ...ADMIN_ASSET_HEADERS,
              'Content-Type': 'text/plain; charset=utf-8',
              'Cache-Control': 'no-store',
            },
          });
        }
        return jsonResponse({ error: 'Authentication failure.', code: 'FORBIDDEN' }, 403);
      }
    }

    // 4. Unconfigured or unrecognized hostname
    return renderSetupRequiredResponse(
      request,
      'Set PUBLIC_HOST and ADMIN_HOST in Cloudflare Dashboard -> Worker -> Settings -> Variables and Secrets.',
    );
  },
};

async function handleAuthenticatedAdmin(request, url, env, authContext) {
  if (url.pathname === '/api' || url.pathname.startsWith('/api/')) {
    try {
      verifyCsrfOrigin(request, url, authContext);
    } catch (err) {
      if (err instanceof AuthError) {
        return jsonResponse({ error: err.message, code: err.code }, err.status);
      }
      return jsonResponse({ error: 'Forbidden.', code: 'FORBIDDEN' }, 403);
    }
    return handleApi(request, url, env, authContext);
  }

  return serveAdminAsset(request, env);
}
