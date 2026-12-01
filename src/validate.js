export const MAX_BODY_BYTES = 16_384; // 16 KB
export const MAX_URL_LENGTH = 2_048;
export const MAX_NOTE_LENGTH = 200;
export const MAX_METADATA_BYTES = 950;
export const MIN_EXPIRY_OFFSET_MS = 60_000; // Cloudflare KV minimum TTL is 60s

export const SLUG_REGEX = /^[a-z0-9_-]{1,64}$/;

export const RESERVED_SLUGS = new Set([
  'api',
  'admin',
  'login',
  'logout',
  'auth',
  'cdn-cgi',
  'health',
  'favicon.ico',
  'robots.txt',
  '.well-known',
  '_go',
]);

const RANDOM_ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789'; // 31 unambiguous chars
const encoder = new TextEncoder();

export class ValidationError extends Error {
  constructor(message, code = 'BAD_REQUEST', status = 400) {
    super(message);
    this.name = 'ValidationError';
    this.code = code;
    this.status = status;
  }
}

/**
 * Normalizes a configured hostname string (strips protocol, path, port, trailing dots, and lowercases).
 */
export function normalizeHostname(raw) {
  if (!raw || typeof raw !== 'string') return '';
  let cleaned = raw.trim().toLowerCase();
  cleaned = cleaned.replace(/^https?:\/\//, '');
  cleaned = cleaned.split('/')[0];
  if (cleaned.startsWith('[')) {
    // IPv6 bracketed host like [::1]:8787
    const endBracket = cleaned.indexOf(']');
    if (endBracket !== -1) {
      return cleaned.slice(1, endBracket);
    }
  }
  // Unbracketed IPv6 literal (2+ colons, e.g. "::1", "fd00::1", "::ffff:7f00:1")
  if (cleaned.indexOf(':') !== cleaned.lastIndexOf(':')) {
    return cleaned;
  }
  return cleaned.split(':')[0].replace(/\.+$/, '');
}

/**
 * Parses PUBLIC_HOST, PUBLIC_HOST_ALIASES, and ADMIN_HOST from env.
 */
export function getHostConfig(env = {}) {
  const publicHost = normalizeHostname(env.PUBLIC_HOST);
  const adminHost = normalizeHostname(env.ADMIN_HOST);
  const aliases = typeof env.PUBLIC_HOST_ALIASES === 'string'
    ? env.PUBLIC_HOST_ALIASES
        .split(',')
        .map((h) => normalizeHostname(h))
        .filter((h) => h && h !== publicHost && h !== adminHost)
    : [];

  const uniqueAliases = [...new Set(aliases)];
  const publicHosts = publicHost ? [publicHost, ...uniqueAliases] : [...uniqueAliases];
  const allInternalHosts = new Set([...publicHosts, ...(adminHost ? [adminHost] : [])]);

  return {
    publicHost,
    publicHostAliases: uniqueAliases,
    publicHosts,
    adminHost,
    allInternalHosts,
  };
}

/**
 * Reads and parses a JSON request body while strictly enforcing MAX_BODY_BYTES (16 KB).
 */
export async function readJsonBody(request) {
  const contentType = request.headers.get('content-type') || '';
  if (!contentType.toLowerCase().includes('application/json')) {
    throw new ValidationError('Content-Type must be application/json.', 'BAD_REQUEST', 415);
  }

  const contentLengthHeader = request.headers.get('content-length');
  if (contentLengthHeader !== null) {
    const declaredLength = Number(contentLengthHeader);
    if (!Number.isNaN(declaredLength) && declaredLength > MAX_BODY_BYTES) {
      throw new ValidationError('Request body exceeds the 16 KB limit.', 'PAYLOAD_TOO_LARGE', 413);
    }
  }

  if (!request.body) {
    throw new ValidationError('Request body is empty.', 'BAD_REQUEST', 400);
  }

  const reader = request.body.getReader();
  const chunks = [];
  let totalBytes = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    totalBytes += value.byteLength;
    if (totalBytes > MAX_BODY_BYTES) {
      await reader.cancel().catch(() => {});
      throw new ValidationError('Request body exceeds the 16 KB limit.', 'PAYLOAD_TOO_LARGE', 413);
    }
    chunks.push(value);
  }

  if (totalBytes === 0) {
    throw new ValidationError('Request body is empty.', 'BAD_REQUEST', 400);
  }

  const merged = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }

  const text = new TextDecoder('utf-8', { fatal: false }).decode(merged);
  try {
    const parsed = JSON.parse(text);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new ValidationError('JSON body must be an object.', 'BAD_REQUEST', 400);
    }
    return parsed;
  } catch (err) {
    if (err instanceof ValidationError) throw err;
    throw new ValidationError('Invalid JSON payload.', 'BAD_REQUEST', 400);
  }
}

/**
 * Normalizes a public redirect pathname (strips leading/trailing slashes and lowercases).
 */
export function normalizeRedirectPath(pathname) {
  if (typeof pathname !== 'string') {
    return { isRoot: false, slug: null };
  }
  const stripped = pathname.replace(/^\/+|\/+$/g, '');
  if (!stripped) {
    return { isRoot: true, slug: null };
  }
  if (stripped.includes('/')) {
    return { isRoot: false, slug: null };
  }
  let decoded = stripped;
  try {
    decoded = decodeURIComponent(stripped);
  } catch {
    return { isRoot: false, slug: null };
  }
  const slug = decoded.trim().toLowerCase();
  if (!SLUG_REGEX.test(slug) || RESERVED_SLUGS.has(slug)) {
    return { isRoot: false, slug: null };
  }
  return { isRoot: false, slug };
}

/**
 * Validates and normalizes a custom slug for creation or lookup.
 */
export function validateSlug(rawSlug) {
  if (typeof rawSlug !== 'string' || !rawSlug.trim()) {
    throw new ValidationError('Slug is required.', 'INVALID_SLUG', 400);
  }
  const slug = rawSlug.trim().toLowerCase();
  if (RESERVED_SLUGS.has(slug)) {
    throw new ValidationError(`Slug "${slug}" is reserved by the system.`, 'RESERVED_SLUG', 400);
  }
  if (!SLUG_REGEX.test(slug)) {
    throw new ValidationError(
      'Slug may only contain lowercase letters, numbers, hyphens, and underscores (1–64 chars).',
      'INVALID_SLUG',
      400,
    );
  }
  return slug;
}

/**
 * Generates a cryptographically random unambiguous alphanumeric slug with zero modulo bias.
 */
export function generateRandomSlug(length = 6) {
  const maxUnbiased = 256 - (256 % RANDOM_ALPHABET.length); // 248 (largest multiple of 31 <= 256)
  let result = '';
  const buf = new Uint8Array(length * 2);

  while (result.length < length) {
    crypto.getRandomValues(buf);
    for (let i = 0; i < buf.length && result.length < length; i++) {
      if (buf[i] < maxUnbiased) {
        result += RANDOM_ALPHABET[buf[i] % RANDOM_ALPHABET.length];
      }
    }
  }
  return result;
}

/**
 * Detects loopback, link-local (169.254.169.254), RFC1918 private IPs, IPv4-mapped IPv6, and .localhost targets.
 */
export function isPrivateOrReservedHost(rawHost) {
  const host = normalizeHostname(rawHost);
  if (!host) return true;

  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host === '0.0.0.0' ||
    host === '::' ||
    host === '::1'
  ) {
    return true;
  }

  // IPv6 private / link-local / expanded loopback / IPv4-mapped IPv6 (both hex and dotted forms)
  if (host.includes(':')) {
    if (
      /^(?:0+:){7}0*[01]$/.test(host) ||
      host.startsWith('fc') ||
      host.startsWith('fd') ||
      host.startsWith('fe8') ||
      host.startsWith('fe9') ||
      host.startsWith('fea') ||
      host.startsWith('feb')
    ) {
      return true;
    }

    const hexMapped = host.match(/^(?:::ffff:|0:0:0:0:0:ffff:)([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
    if (hexMapped) {
      const hi = parseInt(hexMapped[1], 16);
      const lo = parseInt(hexMapped[2], 16);
      return isPrivateOrReservedHost(`${(hi >> 8) & 255}.${hi & 255}.${(lo >> 8) & 255}.${lo & 255}`);
    }

    const dottedMapped = host.match(/^(?:::ffff:|0:0:0:0:0:ffff:)(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})$/);
    if (dottedMapped) {
      return isPrivateOrReservedHost(dottedMapped[1]);
    }
  }

  // IPv4 numeric check
  const ipv4Match = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4Match) {
    const octets = ipv4Match.slice(1).map(Number);
    if (octets.some((n) => n > 255)) return true;
    const [a, b] = octets;
    if (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 100 && b >= 64 && b <= 127)
    ) {
      return true;
    }
  }

  return false;
}

/**
 * Validates a destination URL (http/https only, <= 2048 chars, no private IPs or self-redirect loops).
 */
export function validateTargetUrl(rawUrl, blockedHosts = new Set()) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) {
    throw new ValidationError('Destination URL is required.', 'INVALID_URL', 400);
  }
  const trimmed = rawUrl.trim();
  if (trimmed.length > MAX_URL_LENGTH) {
    throw new ValidationError(`Destination URL must be ${MAX_URL_LENGTH} characters or fewer.`, 'INVALID_URL', 400);
  }

  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new ValidationError('Destination URL is not a valid absolute URL.', 'INVALID_URL', 400);
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new ValidationError('Only http:// and https:// URLs are allowed.', 'INVALID_URL', 400);
  }

  if (!parsed.hostname) {
    throw new ValidationError('Destination URL must include a valid hostname.', 'INVALID_URL', 400);
  }

  const targetHost = normalizeHostname(parsed.hostname);
  if (blockedHosts.has(targetHost)) {
    throw new ValidationError(
      `Destination URL cannot point back to shortener or admin host (${targetHost}).`,
      'SELF_REDIRECT',
      400,
    );
  }

  if (isPrivateOrReservedHost(targetHost)) {
    throw new ValidationError(
      'Destination URL cannot target localhost, private network IPs, or metadata endpoints.',
      'INVALID_URL',
      400,
    );
  }

  return parsed.toString();
}

/**
 * Fast protocol re-validation used right before issuing a 302 redirect from KV.
 */
export function isSafeRedirectUrl(rawUrl) {
  if (typeof rawUrl !== 'string' || !rawUrl || rawUrl.length > MAX_URL_LENGTH) return false;
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

/**
 * Validates optional short note.
 */
export function validateNote(rawNote) {
  if (rawNote === undefined || rawNote === null) return '';
  if (typeof rawNote !== 'string') {
    throw new ValidationError('Note must be a string.', 'BAD_REQUEST', 400);
  }
  const trimmed = rawNote.trim();
  if (trimmed.length > MAX_NOTE_LENGTH) {
    throw new ValidationError(`Note must be ${MAX_NOTE_LENGTH} characters or fewer.`, 'BAD_REQUEST', 400);
  }
  return trimmed;
}

/**
 * Validates optional expiration timestamp (must be at least 60s in the future for Cloudflare KV).
 */
export function validateExpiresAt(rawExpiresAt, nowMs = Date.now()) {
  if (rawExpiresAt === undefined || rawExpiresAt === null || rawExpiresAt === '') {
    return { expiresAt: null, expirationEpoch: undefined };
  }
  if (typeof rawExpiresAt !== 'string') {
    throw new ValidationError('expiresAt must be an ISO 8601 date string or null.', 'INVALID_EXPIRY', 400);
  }

  const parsedMs = Date.parse(rawExpiresAt);
  if (Number.isNaN(parsedMs)) {
    throw new ValidationError('expiresAt is not a valid date.', 'INVALID_EXPIRY', 400);
  }

  if (parsedMs < nowMs + MIN_EXPIRY_OFFSET_MS) {
    throw new ValidationError(
      'Expiration time must be at least 60 seconds in the future.',
      'INVALID_EXPIRY',
      400,
    );
  }

  return {
    expiresAt: new Date(parsedMs).toISOString(),
    expirationEpoch: Math.floor(parsedMs / 1000),
  };
}

function utf8ByteLength(str) {
  return encoder.encode(str).byteLength;
}

function sliceByCodePoints(str, maxChars) {
  const cps = Array.from(str);
  if (cps.length <= maxChars) return str;
  return `${cps.slice(0, maxChars).join('')}…`;
}

/**
 * Builds the versioned KV value JSON and <= 950-byte UTF-8 metadata object.
 */
export function buildKvRecord({ url, note, createdAt, updatedAt, expiresAt }) {
  const valueObj = {
    v: 1,
    url,
    note,
    createdAt,
    updatedAt,
    expiresAt: expiresAt || null,
  };

  const metadata = {
    v: 1,
    url,
    note,
    createdAt,
    updatedAt,
    truncated: false,
  };

  if (utf8ByteLength(JSON.stringify(metadata)) > MAX_METADATA_BYTES) {
    metadata.truncated = true;
    if (metadata.note.length > 60) {
      metadata.note = sliceByCodePoints(metadata.note, 60);
    }

    // Binary search maximum safe URL prefix length that fits <= 950 UTF-8 bytes
    if (utf8ByteLength(JSON.stringify(metadata)) > MAX_METADATA_BYTES) {
      const urlCps = Array.from(url);
      let low = 0;
      let high = urlCps.length;
      let best = '…';

      while (low <= high) {
        const mid = Math.floor((low + high) / 2);
        const candidate = `${urlCps.slice(0, mid).join('')}…`;
        metadata.url = candidate;
        if (utf8ByteLength(JSON.stringify(metadata)) <= MAX_METADATA_BYTES) {
          best = candidate;
          low = mid + 1;
        } else {
          high = mid - 1;
        }
      }
      metadata.url = best;
    }
  }

  return {
    valueJson: JSON.stringify(valueObj),
    valueObj,
    metadata,
  };
}
