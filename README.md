<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./docs/assets/banner-dark.svg">
    <source media="(prefers-color-scheme: light)" srcset="./docs/assets/banner-light.svg">
    <img alt="ShortFlare" src="./docs/assets/banner-dark.svg" width="440">
  </picture>
</p>

<p align="center">
  <strong>Privacy-first, zero-write URL shortener on Cloudflare Workers and Workers KV.</strong>
</p>

<p align="center">
  <a href="https://deploy.workers.cloudflare.com/?url=https://github.com/drynfr/shortflare">
    <img src="https://deploy.workers.cloudflare.com/button" alt="Deploy to Cloudflare">
  </a>
</p>

ShortFlare runs on Cloudflare's Free Tier with a fast, zero-dependency Admin SPA and a REST API for `curl`, CLI scripts, and n8n. Protect your admin dashboard either with a built-in **`ADMIN_SECRET`** (HMAC-SHA256 `HttpOnly` session cookie + Bearer API auth, **no credit card required**) or **Cloudflare Zero Trust Access** (`RS256` JWT verification).

---

## Comparison

| Feature | ShortFlare | Sink | Basic KV Templates |
| :--- | :--- | :--- | :--- |
| **Authentication** | **Hybrid:** Built-in HMAC `ADMIN_SECRET` (no card needed) **or** Cloudflare Zero Trust Access + `RS256` JWT | Static site token | Plain password in `vars` or KV |
| **Redirect Writes** | **0 KV writes** (preserves the 1,000/day Free Tier write cap) | Requires Analytics Engine | Usually 0 or burns KV writes |
| **Listing Architecture** | **0 `KV.get()` calls** via `<= 950B` KV metadata (avoids the 50-subrequest limit) | Paginated KV + Analytics | Often `list()` + `N × get()` |
| **Domain Migration** | **0-write host switch** (`PUBLIC_HOST` + `PUBLIC_HOST_ALIASES`) | Single domain | Hardcoded domain |
| **Frontend Stack** | Vanilla ES Modules + strict CSP (no build step, no external CDNs or favicons) | Nuxt + Tailwind build | Minimal HTML / CDN CSS |
| **Backup & Expiry** | Lossless JSON Export/Import + native KV `expiration` TTL | Built-in | Rarely included |

---

## Prerequisites (`1 Cloudflare Account = 1 Install`)

- **Cloudflare Account (Free):** Any domain active in the same Cloudflare account can serve as your primary shortener host or alias host.
- **1 Domain Zone on Cloudflare:** Your root site (`example.com`) stays untouched. You only attach two subdomains:
  - `go.example.com` for public short link redirects (`GET /:slug` -> `302`).
  - `admin.example.com` for the private Admin Dashboard and REST API.
- **Auth Choice:** Use a random `32+` character **`ADMIN_SECRET`** (e.g., `openssl rand -hex 32`, no billing card required) **or** Cloudflare Zero Trust Access (Free up to 50 users).
- **Recommended Edge Protection:** Add 1 free Cloudflare WAF Rate Limiting rule on `POST /api/auth/login` (see [Cloudflare Setup](./docs/cloudflare-setup.md#optional-free-waf-rate-limiting-rule)).
- **GitHub Account:** Used for repository hosting or Cloudflare Workers Builds auto-deploy.

---

## Quick Start (Local Development)

### Option A: Native Node.js (`>= 20`)
```bash
cp .dev.vars.example .dev.vars
npm install
npm test
npm run dev
```
- **Admin Dashboard:** `http://localhost:8787`
- **Local Redirect Test:** `http://localhost:8787/_go/<slug>`

### Option B: Docker (Optional)
```bash
cp .dev.vars.example .dev.vars
docker compose up --build
```

---

## Free Tier Quotas & The $5 vs $25 Plan Trap

ShortFlare stays comfortably inside **Cloudflare Workers Free Tier**:
- **100,000** Worker requests/day (resets `00:00 UTC`) and **100,000** KV reads/day
- **1,000** KV writes/day, **1,000** deletes/day, **1,000** list calls/day

> **Billing Warning ($5 Workers Paid vs $25 Cloudflare Pro):**
> **Cloudflare Pro ($25/mo)** upgrades Zone/CDN/WAF features only. It **does not** remove the 100,000/day Worker or 1,000/day KV Free Tier limits. If you outgrow the Free Tier, enable **Workers Paid ($5/mo per account)** instead, which lifts daily caps and includes 10M Worker requests/mo, 10M KV reads/mo, and 1M KV writes/mo.

---

## Guides

- **[Cloudflare Production Setup & Domain Migration](./docs/cloudflare-setup.md)**: Workers Builds auto-deploy, KV binding, Zero Trust Access, and `PUBLIC_HOST_ALIASES`.
- **[REST API & n8n Automation](./docs/automation-n8n.md)**: Endpoints, `curl` snippets, and Zero Trust `Service Auth` tokens.
- **[Troubleshooting](./docs/troubleshooting.md)**: Fixing `403` AUD mismatches, `Service Auth` vs `Allow`, Error `1027` / `10014`, and session timeouts.
- **[Security Policy & Threat Model](./SECURITY.md)**: Defense-in-depth architecture and short-slug visibility notes.

---

## Non-Goals (v1)

- **No click tracking or visitor analytics** (privacy-by-design, zero KV write overhead).
- **No wildcard multi-tenant subdomains (`*.example.com`) or multi-user RBAC** in v1.

## License

[MIT](./LICENSE)
