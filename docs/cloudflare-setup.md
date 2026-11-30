<p>
  <a href="../README.md"><img src="./assets/logo.svg" width="28" height="28" align="absmiddle" alt="ShortFlare"></a>
  &nbsp;<a href="../README.md"><strong>ShortFlare</strong></a> / Cloudflare Setup &amp; Domain Migration
</p>

# Cloudflare Production Setup & Domain Migration

ShortFlare separates **public open-source code** (in GitHub) from **private domains, KV bindings, and secrets** (stored encrypted in your Cloudflare Dashboard).

---

## Step 1: Connect GitHub to Cloudflare Workers Builds

1. Push or fork this repository to your GitHub account.
2. Open **Cloudflare Dashboard** → **Workers & Pages** → **Create** → **Import a repository**.
3. Select your repository and deploy the initial build. *(Wrangler v4.45+ automatically provisions and binds `LINKS_KV`.)*

---

## Step 2: Attach Custom Domains

Your root domain (`example.com`) remains untouched.

1. Go to **Workers & Pages** → select **`shortflare`** → **Domains & Routes** (or **Domains** tab).
2. Click **Add Domain** and add your public redirect host (e.g., `go.example.com` or `x.example.com`).
3. Click **Add Domain** again and add your admin host (e.g., `admin.example.com` or `url.example.com`).
4. Ensure `workers.dev` and Preview URLs remain **Disabled**.

---

## Step 3: Choose Your Authentication Mode

ShortFlare supports two authentication modes out of the box. Pick **Option A** (fastest, no payment card needed) or **Option B** (SSO via Cloudflare Zero Trust):

### Option A: Built-in `ADMIN_SECRET` (No Credit Card Required)
1. Generate a high-entropy secret of **at least 32 characters** (e.g., `openssl rand -hex 32` or a password manager generator).
2. Add it as an encrypted **Secret** named **`ADMIN_SECRET`** in Step 4 below.
3. Visiting `https://admin.example.com` presents ShortFlare's sign-in screen and issues a host-bound HMAC-SHA256 `__Host-sf_session` (`HttpOnly; Secure; SameSite=Strict`) cookie signed with an HKDF-derived subkey (valid for 7 days). Rotating `ADMIN_SECRET` immediately revokes all active sessions.

### Option B: Cloudflare Zero Trust Access (Email OTP / Google / GitHub)
1. Open **Cloudflare Zero Trust** (`one.dash.cloudflare.com`) → **Access → Applications → Add an application → Self-hosted**.
2. Set **Application domain** to `admin.example.com` and add an **Allow** policy for your email.
3. Copy the **Application Audience (AUD) Tag** (64-char hex) and your **Team Domain** (`your-team.cloudflareaccess.com`) for Step 4.

---

## Step 4: Configure Variables & Secrets in Worker Settings

Open **Workers & Pages** → **`shortflare`** → **Settings** → **Variables and Secrets** and add:

| Type | Name | Example Value | Required |
| :--- | :--- | :--- | :--- |
| **Text** | `PUBLIC_HOST` | `go.example.com` | Yes |
| **Text** | `ADMIN_HOST` | `admin.example.com` | Yes |
| **Text** | `PUBLIC_HOST_ALIASES` | `link.example.com` | Optional |
| **Text** | `FALLBACK_URL` | `https://example.com` | Optional |
| **Secret** | `ADMIN_SECRET` | `<32+ char random string>` | **If using Option A** |
| **Secret** | `CF_ACCESS_TEAM_DOMAIN` | `your-team.cloudflareaccess.com` | **If using Option B** |
| **Secret** | `CF_ACCESS_AUD` | `<paste-64-char-aud-tag>` | **If using Option B** |

> Because `keep_vars = true` is set in `wrangler.toml`, future `git push` auto-deployments preserve all Dashboard variables and secrets.

---

## Migrating or Adding Shortener Domains (0 KV Writes)

ShortFlare stores only `slug -> destination URL` in KV (never the hostname):

1. Attach the new Custom Domain under **Worker → Domains & Routes → Add Domain**.
2. Set `PUBLIC_HOST` to the new domain and move your previous domain into `PUBLIC_HOST_ALIASES`.
3. Both hosts redirect existing slugs immediately, while the Admin UI copies the new primary host by default (with a split-button menu to copy any alias).

---

## Optional: Free WAF Rate Limiting Rule

Cloudflare's Free Tier includes **1 free WAF Rate Limiting rule** per zone:
- If using **Option A (`ADMIN_SECRET`)**, consider rate-limiting `URI Path equals /api/auth/login` (e.g., max 5 requests / 10 seconds per IP) for edge brute-force protection.
- Or rate-limit `Hostname equals go.example.com` to guard your 100,000 daily KV reads against bots.
