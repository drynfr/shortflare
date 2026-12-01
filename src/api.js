import {
  ValidationError,
  buildKvRecord,
  generateRandomSlug,
  getHostConfig,
  isSafeRedirectUrl,
  readJsonBody,
  validateExpiresAt,
  validateNote,
  validateSlug,
  validateTargetUrl,
} from './validate.js';
import { APP_NAME, APP_VERSION, REPO_URL } from './version.js';

const API_HEADERS = {
  'Content-Type': 'application/json; charset=utf-8',
  'Cache-Control': 'no-store, no-cache, must-revalidate, private',
  Vary: 'Cookie, Authorization, Cf-Access-Jwt-Assertion',
  'Strict-Transport-Security': 'max-age=31536000',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
};

const MAX_LIST_PAGES = 20; // Up to 20,000 keys safety bound

export function jsonResponse(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      ...API_HEADERS,
      ...extraHeaders,
    },
  });
}

function buildShortUrl(slug, hostConfig, requestUrl, isLocalDev) {
  if (isLocalDev && (!hostConfig.publicHost || hostConfig.publicHost.endsWith('.localhost'))) {
    return `${requestUrl.origin}/_go/${slug}`;
  }
  const host = hostConfig.publicHost || requestUrl.host;
  return `https://${host}/${slug}`;
}

/**
 * Handles all /api/* endpoints on ADMIN_HOST.
 */
export async function handleApi(request, url, env, authContext) {
  const method = request.method.toUpperCase();
  const pathname = url.pathname.replace(/\/+$/, '') || '/';
  const hostConfig = getHostConfig(env);

  try {
    // GET /api/health
    if (pathname === '/api/health') {
      if (method !== 'GET') {
        return jsonResponse({ error: 'Method not allowed.', code: 'METHOD_NOT_ALLOWED' }, 405, { Allow: 'GET' });
      }
      return jsonResponse({
        ok: true,
        appName: APP_NAME,
        version: APP_VERSION,
        devMode: Boolean(authContext.devMode),
      });
    }

    // GET /api/config
    if (pathname === '/api/config') {
      if (method !== 'GET') {
        return jsonResponse({ error: 'Method not allowed.', code: 'METHOD_NOT_ALLOWED' }, 405, { Allow: 'GET' });
      }
      const fallbackUrl = typeof env.FALLBACK_URL === 'string' && isSafeRedirectUrl(env.FALLBACK_URL.trim())
        ? env.FALLBACK_URL.trim()
        : '';

      return jsonResponse({
        appName: APP_NAME,
        version: APP_VERSION,
        repoUrl: REPO_URL,
        authMode: authContext.authMode || 'cf-access',
        publicHost: hostConfig.publicHost || url.host,
        publicHostAliases: hostConfig.publicHostAliases,
        adminHost: hostConfig.adminHost || url.hostname,
        fallbackUrl,
        devMode: Boolean(authContext.devMode),
        localRedirectPrefix: authContext.devMode ? `${url.origin}/_go` : null,
        user: authContext.identity,
      });
    }

    // Collection routes: /api/links
    if (pathname === '/api/links') {
      if (method === 'GET') {
        return await listLinks(env);
      }
      if (method === 'POST') {
        return await createLink(request, url, env, hostConfig, authContext);
      }
      return jsonResponse(
        { error: 'Method not allowed.', code: 'METHOD_NOT_ALLOWED' },
        405,
        { Allow: 'GET, POST' },
      );
    }

    // Item routes: /api/links/:slug
    if (pathname.startsWith('/api/links/')) {
      const rawSlug = pathname.slice('/api/links/'.length);
      if (rawSlug.includes('/')) {
        return jsonResponse({ error: 'Endpoint not found.', code: 'NOT_FOUND' }, 404);
      }
      let decodedSlug;
      try {
        decodedSlug = decodeURIComponent(rawSlug);
      } catch {
        throw new ValidationError('Invalid URL-encoded slug.', 'INVALID_SLUG', 400);
      }
      const slug = validateSlug(decodedSlug);

      if (method === 'GET') {
        return await getSingleLink(slug, env, hostConfig, url, authContext);
      }
      if (method === 'PUT') {
        return await updateLink(slug, request, url, env, hostConfig, authContext);
      }
      if (method === 'DELETE') {
        return await deleteLink(slug, env);
      }
      return jsonResponse(
        { error: 'Method not allowed.', code: 'METHOD_NOT_ALLOWED' },
        405,
        { Allow: 'GET, PUT, DELETE' },
      );
    }

    return jsonResponse({ error: 'API endpoint not found.', code: 'NOT_FOUND' }, 404);
  } catch (err) {
    if (err instanceof ValidationError) {
      return jsonResponse({ error: err.message, code: err.code }, err.status);
    }
    return jsonResponse({ error: 'Internal server error.', code: 'INTERNAL_ERROR' }, 500);
  }
}

async function listLinks(env) {
  const links = [];
  let cursor;
  let pages = 0;

  // Paginated KV.list() using metadata + native key.expiration — strictly 0 KV.get() subrequests.
  do {
    const res = await env.LINKS_KV.list({ limit: 1000, cursor });
    for (const key of res.keys) {
      const meta = key.metadata && typeof key.metadata === 'object' ? key.metadata : {};
      const expiresAt = typeof key.expiration === 'number'
        ? new Date(key.expiration * 1000).toISOString()
        : null;

      links.push({
        v: meta.v || 1,
        slug: key.name,
        url: typeof meta.url === 'string' ? meta.url : '',
        note: typeof meta.note === 'string' ? meta.note : '',
        createdAt: typeof meta.createdAt === 'string' ? meta.createdAt : '',
        updatedAt: typeof meta.updatedAt === 'string' ? meta.updatedAt : '',
        expiresAt,
        truncated: Boolean(meta.truncated) || !meta.url,
      });
    }
    cursor = res.list_complete ? undefined : res.cursor;
    pages += 1;
  } while (cursor && pages < MAX_LIST_PAGES);

  links.sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));

  return jsonResponse({
    links,
    count: links.length,
  });
}

async function getSingleLink(slug, env, hostConfig, requestUrl, authContext) {
  const record = await env.LINKS_KV.get(slug, { type: 'json' });
  if (!record) {
    return jsonResponse({ error: `Link "${slug}" not found.`, code: 'NOT_FOUND' }, 404);
  }

  return jsonResponse({
    v: record.v || 1,
    slug,
    url: record.url,
    note: record.note || '',
    createdAt: record.createdAt || '',
    updatedAt: record.updatedAt || record.createdAt || '',
    expiresAt: record.expiresAt || null,
    truncated: false,
    shortUrl: buildShortUrl(slug, hostConfig, requestUrl, authContext.devMode),
  });
}

async function createLink(request, requestUrl, env, hostConfig, authContext) {
  const body = await readJsonBody(request);
  const upsert = requestUrl.searchParams.get('upsert') === '1';

  const targetUrl = validateTargetUrl(body.url, hostConfig.allInternalHosts);
  const note = validateNote(body.note);
  const { expiresAt, expirationEpoch } = validateExpiresAt(body.expiresAt);

  let slug;
  let existing = null;

  if (body.slug !== undefined && body.slug !== null && String(body.slug).trim() !== '') {
    slug = validateSlug(String(body.slug));
    existing = await env.LINKS_KV.get(slug, { type: 'json' });
    if (existing && !upsert) {
      throw new ValidationError(`Slug "${slug}" already exists.`, 'SLUG_EXISTS', 409);
    }
  } else {
    // Generate random 6-char slug with up to 5 collision checks
    for (let attempt = 0; attempt < 5; attempt++) {
      const candidate = generateRandomSlug(6);
      if (!RESERVED_CANDIDATE(candidate)) {
        const collision = await env.LINKS_KV.get(candidate);
        if (collision === null) {
          slug = candidate;
          break;
        }
      }
    }
    if (!slug) {
      throw new ValidationError('Could not generate a unique random slug. Please try again.', 'SLUG_EXISTS', 409);
    }
  }

  const nowIso = new Date().toISOString();
  const createdAt = existing?.createdAt || nowIso;
  const updatedAt = nowIso;

  const { valueJson, metadata } = buildKvRecord({
    url: targetUrl,
    note,
    createdAt,
    updatedAt,
    expiresAt,
  });

  const putOptions = { metadata };
  if (expirationEpoch !== undefined) {
    putOptions.expiration = expirationEpoch;
  }

  await env.LINKS_KV.put(slug, valueJson, putOptions);

  return jsonResponse(
    {
      v: 1,
      slug,
      url: targetUrl,
      note,
      createdAt,
      updatedAt,
      expiresAt,
      truncated: metadata.truncated,
      shortUrl: buildShortUrl(slug, hostConfig, requestUrl, authContext.devMode),
    },
    existing && upsert ? 200 : 201,
  );
}

function RESERVED_CANDIDATE(slug) {
  try {
    validateSlug(slug);
    return false;
  } catch {
    return true;
  }
}

async function updateLink(slug, request, requestUrl, env, hostConfig, authContext) {
  const existing = await env.LINKS_KV.get(slug, { type: 'json' });
  if (!existing) {
    return jsonResponse({ error: `Link "${slug}" not found.`, code: 'NOT_FOUND' }, 404);
  }

  const body = await readJsonBody(request);
  const targetUrl = validateTargetUrl(body.url, hostConfig.allInternalHosts);
  const note = body.note !== undefined ? validateNote(body.note) : (existing.note || '');
  const { expiresAt, expirationEpoch } = body.expiresAt !== undefined
    ? validateExpiresAt(body.expiresAt)
    : validateExpiresAtOrKeepExisting(existing.expiresAt);

  const nowIso = new Date().toISOString();
  const createdAt = existing.createdAt || nowIso;
  const updatedAt = nowIso;

  const { valueJson, metadata } = buildKvRecord({
    url: targetUrl,
    note,
    createdAt,
    updatedAt,
    expiresAt,
  });

  const putOptions = { metadata };
  if (expirationEpoch !== undefined) {
    putOptions.expiration = expirationEpoch;
  }

  await env.LINKS_KV.put(slug, valueJson, putOptions);

  return jsonResponse({
    v: 1,
    slug,
    url: targetUrl,
    note,
    createdAt,
    updatedAt,
    expiresAt,
    truncated: metadata.truncated,
    shortUrl: buildShortUrl(slug, hostConfig, requestUrl, authContext.devMode),
  });
}

function validateExpiresAtOrKeepExisting(existingExpiresAt) {
  if (!existingExpiresAt) {
    return { expiresAt: null, expirationEpoch: undefined };
  }
  const ms = Date.parse(existingExpiresAt);
  if (Number.isNaN(ms) || ms < Date.now() + 60_000) {
    return { expiresAt: null, expirationEpoch: undefined };
  }
  return {
    expiresAt: new Date(ms).toISOString(),
    expirationEpoch: Math.floor(ms / 1000),
  };
}

async function deleteLink(slug, env) {
  const existing = await env.LINKS_KV.get(slug);
  if (existing === null) {
    return jsonResponse({ error: `Link "${slug}" not found.`, code: 'NOT_FOUND' }, 404);
  }
  await env.LINKS_KV.delete(slug);
  return jsonResponse({ deleted: true, slug });
}
