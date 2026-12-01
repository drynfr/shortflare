import { getHostConfig, isSafeRedirectUrl, normalizeHostname, normalizeRedirectPath } from './validate.js';

const PUBLIC_404_CSP = [
  "default-src 'none'",
  "style-src 'unsafe-inline'",
  "frame-ancestors 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ');

const PUBLIC_SECURITY_HEADERS = {
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'X-Frame-Options': 'DENY',
};

const PUBLIC_HTML_HEADERS = {
  ...PUBLIC_SECURITY_HEADERS,
  'Content-Security-Policy': PUBLIC_404_CSP,
  'Content-Type': 'text/html; charset=utf-8',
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
 * Ensures FALLBACK_URL is valid http(s) AND never points to ADMIN_HOST or shortener hosts
 * so public visitors are never sent to the admin dashboard or an infinite redirect loop.
 */
function resolveSafePublicFallback(env) {
  const raw = typeof env.FALLBACK_URL === 'string' ? env.FALLBACK_URL.trim() : '';
  if (!isSafeRedirectUrl(raw)) return '';
  try {
    const parsed = new URL(raw);
    const { allInternalHosts } = getHostConfig(env);
    if (allInternalHosts.has(normalizeHostname(parsed.hostname))) {
      return '';
    }
    return raw;
  } catch {
    return '';
  }
}

function renderNotFoundHtml(slug, safeFallbackUrl) {
  const escapedFallback = safeFallbackUrl ? escapeHtml(safeFallbackUrl) : '';
  const safeSlug = slug ? `/${escapeHtml(slug)}` : '';

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Link not found | ShortFlare</title>
<style>
:root{color-scheme:dark light;--bg:#141529;--card:#1D1E42;--bd:#323465;--fg:#FFFFFF;--muted:#A3A6C2;--ac:#684AFF;--ac-h:#5839F2}
@media(prefers-color-scheme:light){:root{--bg:#F7F6FE;--card:#FFFFFF;--bd:#E6E8F0;--fg:#111827;--muted:#6B7280}}
*{box-sizing:border-box;margin:0}
body{min-height:100vh;display:grid;place-items:center;padding:24px;background:var(--bg);color:var(--fg);font:15px/1.5 Inter,system-ui,sans-serif}
main{max-width:400px;width:100%;padding:32px 28px;background:var(--card);border:1px solid var(--bd);border-radius:14px;text-align:center}
.code{display:inline-block;padding:4px 10px;border-radius:999px;background:rgba(104,74,255,.14);color:var(--ac);font:600 12px/1.4 ui-monospace,monospace;margin-bottom:14px}
h1{font-size:19px;font-weight:600;margin-bottom:8px}
p{color:var(--muted);font-size:14px;word-break:break-word}
a{display:inline-flex;align-items:center;justify-content:center;height:38px;margin-top:20px;padding:0 18px;border-radius:8px;background:var(--ac);color:#fff;text-decoration:none;font-weight:500;font-size:14px;transition:background-color .15s ease}
a:hover{background:var(--ac-h)}
</style>
</head>
<body>
<main>
  <span class="code">404</span>
  <h1>Link not found or expired</h1>
  <p>${safeSlug ? `<code>${safeSlug}</code> is no longer active or never existed.` : 'This short link is not active.'}</p>
  ${escapedFallback ? `<a href="${escapedFallback}">Visit main site</a>` : ''}
</main>
</body>
</html>`;
}

function redirectResponse(location) {
  return new Response(null, {
    status: 302,
    headers: {
      ...PUBLIC_SECURITY_HEADERS,
      Location: location,
    },
  });
}

/**
 * Handles public zero-write short link redirects.
 */
export async function handleRedirect(request, pathname, env) {
  const method = request.method.toUpperCase();
  if (method !== 'GET' && method !== 'HEAD') {
    return new Response('Method Not Allowed', {
      status: 405,
      headers: {
        ...PUBLIC_SECURITY_HEADERS,
        Allow: 'GET, HEAD',
      },
    });
  }

  const isHead = method === 'HEAD';
  const safeFallback = resolveSafePublicFallback(env);
  const { isRoot, slug } = normalizeRedirectPath(pathname);

  if (isRoot) {
    if (safeFallback) {
      return redirectResponse(safeFallback);
    }
    return new Response(isHead ? null : renderNotFoundHtml('', ''), {
      status: 404,
      headers: PUBLIC_HTML_HEADERS,
    });
  }

  if (!slug) {
    return new Response(isHead ? null : renderNotFoundHtml('', safeFallback), {
      status: 404,
      headers: PUBLIC_HTML_HEADERS,
    });
  }

  // Single KV read, strictly zero KV writes.
  const record = await env.LINKS_KV.get(slug, { type: 'json' });
  if (!record || !isSafeRedirectUrl(record.url)) {
    return new Response(isHead ? null : renderNotFoundHtml(slug, safeFallback), {
      status: 404,
      headers: PUBLIC_HTML_HEADERS,
    });
  }

  return redirectResponse(record.url);
}
