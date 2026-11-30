# Security Policy & Threat Model

## Defense-in-Depth Architecture

ShortFlare uses multiple independent security layers:

1. **Hybrid Authentication (Zero Trust OR HKDF `ADMIN_SECRET`):**
   - **Zero Trust Mode:** `ADMIN_HOST` is fronted by Cloudflare Access at the edge AND verified inside the Worker via `Cf-Access-Jwt-Assertion` (`RS256` JWKS, strict `iss` and `aud`).
   - **`ADMIN_SECRET` Mode:** Enforces `>= 32` characters, verifies secrets via SHA-256 + `timingSafeEqual` (preventing length/timing leaks), derives a dedicated cookie-signing subkey via **HKDF-SHA256**, issues host-bound `__Host-sf_session` (`HttpOnly; Secure; SameSite=Strict; Path=/`) cookies verified signature-first, and returns uniform `401 Unauthorized` responses.
2. **Cache-Poisoning & Isolate Safety:** Zero request/session state is stored in global isolate variables, and all admin/API responses emit `Cache-Control: no-store, no-cache, must-revalidate, private` with `Vary: Cookie, Authorization, Cf-Access-Jwt-Assertion` and zero permissive CORS headers.
3. **Disabled Secondary Entrypoints:** `workers_dev = false` and `preview_urls = false` prevent bypassing custom-domain rules via `*.workers.dev`.
4. **Double-Gated `DEV_MODE`:** Local authentication bypass requires **both** `DEV_MODE=true` **and** a loopback hostname (`localhost`, `127.0.0.1`, `::1`).
5. **Stored XSS, Private IP & Loop Prevention:** Destination URLs are validated via `new URL()` on both write and redirect, allowing strictly `http:` and `https:`, blocking loopback/RFC1918/metadata IPs (`127.0.0.1`, `169.254.169.254`, `10/8`, `172.16/12`, `192.168/16`, `::1`), and rejecting self-redirects to `PUBLIC_HOST`, `PUBLIC_HOST_ALIASES`, or `ADMIN_HOST`.
6. **Strict CSP & Zero Third-Party Leaks:** Admin UI uses `default-src 'self'`, `textContent`-only DOM rendering, and zero third-party CDN or external favicon requests.

---

## Important Threat Model Warning: Public Slugs Are Enumerable

Short slugs (e.g., `go.example.com/q4-doc` or 6-character random slugs) are **publicly reachable without authentication** by design.

- **Never rely on a short slug for access control.**
- Do **not** shorten unauthenticated secret URLs (such as `"Anyone with the link can edit"` documents, private pre-signed S3/R2 URLs, or password-reset tokens) assuming the short slug hides them. Always enforce authentication at the destination service itself.

---

## Reporting a Vulnerability

Please do **not** open a public GitHub issue for security vulnerabilities. Instead, use **GitHub Private Vulnerability Reporting** (`Security` tab → `Report a vulnerability`) on this repository so a fix can be coordinated before disclosure.
