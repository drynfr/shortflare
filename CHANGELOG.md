# Changelog

All notable changes to **ShortFlare** will be documented in this file.

## [1.1.1] - 2026-12-02

### Security
- **HTTPS & HSTS on `ADMIN_HOST`:** Enforced `https:` on `ADMIN_HOST` (`301` redirect for browser navigations, `403 HTTPS_REQUIRED` for plaintext `/api/*` calls) and added `Strict-Transport-Security: max-age=31536000`.
- **Host & IPv6 Normalization:** Stripped trailing dots in `normalizeHostname` (preventing `localhost.` or trailing-dot self-redirect bypasses), preserved unbracketed IPv6 literals so ULA/link-local (`fd00::/8`, `fe80::/10`) checks never strip colons, and parsed hex/dotted `::ffff:` IPv4-mapped IPv6 literals in `isPrivateOrReservedHost`.
- **CSRF & Public 404 CSP:** Extended `X-Requested-With` fallback CSRF verification to Cloudflare Access browser users (`type === 'user'`) and added a strict `Content-Security-Policy` header to public `404` HTML responses.

### Fixed
- Corrected random slug rejection threshold from `240` to `248` (`256 - (256 % 31)`) in both Worker and client generators to eliminate modulo bias across the 31-character unambiguous alphabet.
- Clarified write-time vs redirect-time URL checks and stateless session revocation in `SECURITY.md` and `README.md`.

## [1.1.0] - 2026-11-30

### Added
- **Hybrid `ADMIN_SECRET` Authentication:** Added built-in passwordless-card alternative alongside Cloudflare Zero Trust Access. Supports constant-time SHA-256 secret verification, host-bound HMAC-SHA256 `__Host-sf_session` (`HttpOnly; Secure; SameSite=Strict`) 7-day cookies, built-in sign-in/sign-out UI, and `Authorization: Bearer <ADMIN_SECRET>` API authentication for `curl` and n8n.
- **Version Footer:** Added minimal `GitHub | ShortFlare 1.1.0` footer synced from `src/version.js` and `package.json`.

### Fixed
- Styled the `503 Setup Required` (`MISCONFIGURED`) page using `/styles.css` instead of inline `<style>` so it renders cleanly under strict `style-src 'self'` CSP.

## [1.0.0] - 2026-11-30

### Added
- Public zero-write `302` redirect engine on Cloudflare Workers + Workers KV (`v: 1` schema) with case/trailing-slash normalization and minimal 404 page.
- Multi-host redirect support via `PUBLIC_HOST` + `PUBLIC_HOST_ALIASES` (`0` KV writes to migrate domains).
- Cloudflare Zero Trust Access authentication with module-cached `jose` `RS256` JWT verification, CSRF `Origin` validation, `<= 16 KB` body guard, and double-gated local `DEV_MODE`.
- Zero-`KV.get()` link listing via `<= 950B` UTF-8 KV metadata and native KV `expiration` TTL support.
- Responsive dark/light Admin SPA featuring Inline Quick-Create Bar with auto-copy, full `host/slug` display, custom split-button host copy menu, client-side search/filter/sort/pagination, keyboard shortcuts (`/`, `N`, `Esc`), lossless JSON backup export, and sequential JSON import.
