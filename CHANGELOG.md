# Changelog

All notable changes to **ShortFlare** will be documented in this file.

## [1.0.0] - 2026-11-30

### Added
- Public zero-write `302` redirect engine on Cloudflare Workers + Workers KV (`v: 1` schema) with forgiving case/trailing-slash normalization and branded minimal 404 page.
- Multi-host redirect support via `PUBLIC_HOST` + `PUBLIC_HOST_ALIASES` (`0` KV writes to migrate domains).
- Defense-in-depth Admin authentication combining Cloudflare Zero Trust Access (human login + `Service Auth` tokens for CLI/n8n) with module-cached `jose` `RS256` JWT verification, CSRF `Origin` validation, `<= 16 KB` body guard, and double-gated local `DEV_MODE`.
- Zero-`KV.get()` link listing via `<= 950B` UTF-8 KV metadata and native KV `expiration` TTL support.
- Responsive dark/light Admin SPA featuring Inline Quick-Create Bar with auto-copy, client-side search/filter/sort/pagination, keyboard shortcuts (`/`, `N`, `Esc`), alias host copy picker, lossless JSON backup export, sequential quota-warned JSON import, and Access session-expiry detection.
- Automated `node --test` security/integration suite, `check:sanitize` pre-commit guard, and optional Docker wrapper.
