# Security Policy & Threat Model

## Defense-in-Depth Architecture

ShortFlare uses multiple independent security layers:

1. **Edge Zero Trust Gate (Layer 1):** `ADMIN_HOST` is fronted by Cloudflare Access, blocking unauthenticated requests before Worker execution.
2. **Worker Cryptographic JWT Verification (Layer 2):** Because `run_worker_first = true` is set on Static Assets, the Worker executes *before* serving any HTML/JS/CSS or `/api/*` route, verifying `Cf-Access-Jwt-Assertion` against your team's JWKS endpoint (`RS256` only, strict `iss` and `aud` checks).
3. **Disabled Secondary Entrypoints:** `workers_dev = false` and `preview_urls = false` prevent attackers from bypassing Cloudflare Access via `*.workers.dev` URLs.
4. **Double-Gated `DEV_MODE`:** Local authentication bypass requires **both** `DEV_MODE=true` **and** a loopback hostname (`localhost`, `127.0.0.1`, `::1`). Accidentally setting `DEV_MODE=true` in production Dashboard variables cannot disable authentication on a public domain.
5. **Stored XSS & Loop Prevention:** Destination URLs are validated via `new URL()` on both write and redirect, allowing strictly `http:` and `https:` schemes (blocking `javascript:`, `data:`, `vbscript:`) and rejecting self-redirects to `PUBLIC_HOST`, `PUBLIC_HOST_ALIASES`, or `ADMIN_HOST`.
6. **Strict CSP & Zero Third-Party Leaks:** Admin UI uses `default-src 'self'`, `textContent`-only DOM rendering, and zero third-party CDN or external favicon requests.

---

## Important Threat Model Warning: Public Slugs Are Enumerable

Short slugs (e.g., `go.example.com/q4-doc` or 6-character random slugs) are **publicly reachable without authentication** by design.

- **Never rely on a short slug for access control.**
- Do **not** shorten unauthenticated secret URLs (such as `"Anyone with the link can edit"` documents, private pre-signed S3/R2 URLs, or password-reset tokens) assuming the short slug hides them. Always enforce authentication at the destination service itself.

---

## Reporting a Vulnerability

Please do **not** open a public GitHub issue for security vulnerabilities. Instead, use **GitHub Private Vulnerability Reporting** (`Security` tab → `Report a vulnerability`) on this repository so a fix can be coordinated before disclosure.
