# Contributing to ShortFlare

Contributions that improve security, accessibility, performance, or documentation while keeping ShortFlare lightweight and Cloudflare Free Tier-friendly are welcome.

## Development Workflow

1. Copy `.dev.vars.example` to `.dev.vars`.
2. Install dependencies: `npm install`.
3. Run unit & integration tests: `npm test`.
4. Run the sanitization check before committing: `npm run check:sanitize`.
5. Start local dev server: `npm run dev` (`http://localhost:8787`).

## Core Design Constraints

- **Zero frontend build step & zero external CDNs:** Keep `public/` vanilla HTML/CSS/ES modules and compliant with `Content-Security-Policy: default-src 'self'`.
- **Zero-write redirects:** Public redirects must never write to KV.
- **Keep v1 scope focused:** Check the Non-Goals section in `README.md` before proposing large architectural additions.
