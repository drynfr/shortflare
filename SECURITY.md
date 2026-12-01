# Security Policy & Threat Model

## Defense-in-Depth Architecture

ShortFlare uses multiple independent security layers:

1. **Hybrid Authentication (Zero Trust OR HKDF `ADMIN_SECRET`):**
   - **HTTPS & HSTS Enforcement:** `ADMIN_HOST` rejects plaintext `http:` API requests (`403`), redirects browser `http:` navigations (`301`) to `https:`, and emits `Strict-Transport-Security: max-age=31536000`.
   - **Zero Trust Mode:** `ADMIN_HOST` is fronted by Cloudflare Access at the edge AND verified inside the Worker via `Cf-Access-Jwt-Assertion` (`RS256` JWKS, strict `iss` and `aud`).
   - **`ADMIN_SECRET` Mode:** Enforces `>= 32` characters, verifies secrets via SHA-256 + `timingSafeEqual` (preventing length/timing leaks), derives a dedicated cookie-signing subkey via **HKDF-SHA256**, issues host-bound `__Host-sf_session` (`HttpOnly; Secure; SameSite=Strict; Path=/`) cookies verified signature-first, and returns uniform `401 Unauthorized` responses. Sessions are stateless: sign-out clears the browser cookie, and rotating `ADMIN_SECRET` revokes all active sessions immediately.
2. **Cache-Poisoning & Isolate Safety:** Zero request/session state is stored in global isolate variables, and all admin/API responses emit `Cache-Control: no-store, no-cache, must-revalidate, private` with `Vary: Cookie, Authorization, Cf-Access-Jwt-Assertion` and zero permissive CORS headers.
3. **Disabled Secondary Entrypoints:** `workers_dev = false` and `preview_urls = false` prevent bypassing custom-domain rules via `*.workers.dev`.
4. **Double-Gated `DEV_MODE`:** Local authentication bypass requires **both** `DEV_MODE=true` **and** a loopback hostname (`localhost`, `127.0.0.1`, `::1`).
5. **Stored XSS & Target Guardrails:** On link creation/update, destination URLs are validated via `new URL()` (`http:` / `https:` only) with guardrails blocking self-redirects (`PUBLIC_HOST`, `PUBLIC_HOST_ALIASES`, `ADMIN_HOST`) and literal loopback/RFC1918/link-local/IPv4-mapped IPv6 hosts (note: the Worker only returns `302` to the visitor's browser, never `fetch()`es targets server-side, and does not resolve DNS names to IPs). At redirect time, the Worker re-verifies `http:` / `https:` protocol before emitting `Location` and applies a strict CSP on public `404` pages.
6. **Strict CSP & Zero Third-Party Leaks:** Admin UI uses `default-src 'self'`, `textContent`-only DOM rendering, and zero third-party CDN or external favicon requests.

---

## Important Threat Model Warning: Public Slugs Are Enumerable

Short slugs (e.g., `go.example.com/q4-doc` or 6-character random slugs) are **publicly reachable without authentication** by design.

- **Never rely on a short slug for access control.**
- Do **not** shorten unauthenticated secret URLs (such as `"Anyone with the link can edit"` documents, private pre-signed S3/R2 URLs, or password-reset tokens) assuming the short slug hides them. Always enforce authentication at the destination service itself.

---

## Reporting a Vulnerability

Please do **not** open a public GitHub issue for security vulnerabilities. Instead, use **GitHub Private Vulnerability Reporting** (`Security` tab → `Report a vulnerability`) on this repository so a fix can be coordinated before disclosure.
