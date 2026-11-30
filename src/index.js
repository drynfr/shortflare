import { AuthError, isLocalDevRequest, verifyAdminAuth, verifyCsrfOrigin } from './auth.js';
import { handleApi, jsonResponse } from './api.js';
import { handleRedirect } from './redirect.js';
import { getHostConfig, normalizeHostname } from './validate.js';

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
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
};

function renderSetupRequiredResponse(request, message, code = 'MISCONFIGURED', status = 503) {
  const url = new URL(request.url);
  if (url.pathname.startsWith('/api/')) {
    return jsonResponse({ error: message, code }, status);
  }

  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Setup Required — ShortFlare</title>
<style>
:root{color-scheme:dark light;--bg:#141529;--card:#1D1E42;--bd:#323465;--fg:#FFFFFF;--muted:#A3A6C2;--ac:#684AFF}
@media(prefers-color-scheme:light){:root{--bg:#F7F6FE;--card:#FFFFFF;--bd:#E6E8F0;--fg:#111827;--muted:#6B7280}}
*{box-sizing:border-box;margin:0}
body{min-height:100vh;display:grid;place-items:center;padding:24px;background:var(--bg);color:var(--fg);font:15px/1.6 Inter,system-ui,sans-serif}
main{max-width:520px;width:100%;padding:32px;background:var(--card);border:1px solid var(--bd);border-radius:14px}
.badge{display:inline-block;padding:4px 10px;border-radius:999px;background:rgba(104,74,255,.15);color:var(--ac);font:600 12px/1.4 ui-monospace,monospace;margin-bottom:12px}
h1{font-size:20px;margin-bottom:8px}
p{color:var(--muted);font-size:14px}
</style>
</head>
<body>
<main>
  <span class="badge">${code}</span>
  <h1>ShortFlare configuration incomplete</h1>
  <p>${message}</p>
</main>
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

export default {
  async fetch(request, env, _ctx) {
    if (!env || !env.LINKS_KV) {
      return renderSetupRequiredResponse(
        request,
        'KV namespace binding LINKS_KV is missing. Bind LINKS_KV in Cloudflare Dashboard -> Worker -> Settings -> Bindings.',
      );
    }

    const url = new URL(request.url);
    const reqHost = normalizeHostname(url.hostname);
    const hostConfig = getHostConfig(env);
    const isLocalDev = isLocalDevRequest(url, env);

    // 1. Local development routing (strictly double-gated to DEV_MODE=true AND loopback host)
    if (isLocalDev) {
      if (url.pathname === '/_go' || url.pathname.startsWith('/_go/')) {
        const subPath = url.pathname.slice('/_go'.length) || '/';
        return handleRedirect(request, subPath, env);
      }
      return handleAuthenticatedAdmin(request, url, env, {
        authenticated: true,
        devMode: true,
        identity: 'dev@localhost',
        type: 'local-dev',
      });
    }

    // 2. Public redirect hosts (PUBLIC_HOST + PUBLIC_HOST_ALIASES)
    if (hostConfig.publicHosts.includes(reqHost)) {
      return handleRedirect(request, url.pathname, env);
    }

    // 3. Admin host (Cloudflare Zero Trust Access + RS256 JWT verification)
    if (hostConfig.adminHost && reqHost === hostConfig.adminHost) {
      try {
        const authContext = await verifyAdminAuth(request, url, env);
        return await handleAuthenticatedAdmin(request, url, env, authContext);
      } catch (err) {
        if (err instanceof AuthError) {
          if (err.status === 503) {
            return renderSetupRequiredResponse(request, err.message, err.code, 503);
          }
          if (url.pathname.startsWith('/api/')) {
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
      verifyCsrfOrigin(request, url);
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
