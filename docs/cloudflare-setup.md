<p>
  <a href="../README.md"><img src="./assets/logo.svg" width="28" height="28" align="absmiddle" alt="ShortFlare"></a>
  &nbsp;<a href="../README.md"><strong>ShortFlare</strong></a> / Cloudflare Setup &amp; Domain Migration
</p>

# Cloudflare Production Setup & Domain Migration

ShortFlare separates **public open-source code** (in GitHub) from **private domains, KV bindings, and Zero Trust secrets** (stored encrypted in your Cloudflare Dashboard).

---

## Step 1: Connect GitHub to Cloudflare Workers Builds

1. Push or fork this repository to your GitHub account.
2. Open **Cloudflare Dashboard** → **Workers & Pages** → **Create** → **Import a repository**.
3. Select your repository (if inside a monorepo subfolder, set **Root directory** to `/main`).
4. Deploy the initial build. *(It will display `Setup Required` until Steps 2–4 are completed.)*

> **Note on KV Provisioning:** `wrangler.toml` declares `[[kv_namespaces]] binding = "LINKS_KV"` without a hardcoded `id` so Wrangler v4.45+ / Deploy Button automatically provisions a KV namespace. You can also bind an existing namespace manually under **Worker → Settings → Bindings**.

---

## Step 2: Attach Custom Domains (`go.*` and `admin.*`)

Your root domain (`example.com`) remains untouched.

1. Go to **Workers & Pages** → select **`shortflare`** → **Settings** → **Domains & Routes**.
2. Click **Add** → **Custom Domain** and add your public redirect host (e.g., `go.example.com`).
3. Click **Add** → **Custom Domain** again and add your admin host (e.g., `admin.example.com`).
4. Ensure `workers.dev` and Preview URLs remain **Disabled** (`workers_dev = false` and `preview_urls = false` in `wrangler.toml` enforce this automatically).

---

## Step 3: Protect `ADMIN_HOST` with Cloudflare Zero Trust Access

1. Open **Cloudflare Zero Trust Dashboard** (`one.dash.cloudflare.com`) → **Networks / Access** → **Applications** → **Add an application** → **Self-hosted**.
2. Set **Application domain** to `admin.example.com` (leave paths blank so the entire admin subdomain is protected).
3. Add an **Allow** policy:
   - **Policy name:** `Owner Login`
   - **Action:** `Allow`
   - **Include rule:** `Emails` → your personal/team email address.
4. Save the application, then open its **Overview** tab and copy the **Application Audience (AUD) Tag** (64-character hex string).
5. Note your Zero Trust **Team Domain** under **Settings → Custom Pages** (e.g., `your-team.cloudflareaccess.com`).

---

## Step 4: Configure Variables & Secrets in Worker Settings

Open **Workers & Pages** → **`shortflare`** → **Settings** → **Variables and Secrets** and add:

| Type | Name | Example Value |
| :--- | :--- | :--- |
| **Plaintext** | `PUBLIC_HOST` | `go.example.com` |
| **Plaintext** | `PUBLIC_HOST_ALIASES` | *(optional, e.g. `link.example.com`)* |
| **Plaintext** | `ADMIN_HOST` | `admin.example.com` |
| **Plaintext** | `FALLBACK_URL` | `https://example.com` |
| **Secret** | `CF_ACCESS_TEAM_DOMAIN` | `your-team.cloudflareaccess.com` |
| **Secret** | `CF_ACCESS_AUD` | `<paste-64-char-aud-tag>` |

> Because `keep_vars = true` is set in `wrangler.toml`, future `git push` auto-deployments will **never** wipe out your Dashboard variables or secrets.

Visit `https://admin.example.com` — Cloudflare Access will prompt you to sign in, and ShortFlare will load immediately.

---

## Migrating or Adding Shortener Domains (0 KV Writes)

ShortFlare stores only `slug -> destination URL` in KV (never the hostname). You can switch primary domains or serve multiple domains simultaneously without touching KV data:

1. Add the new domain (must be an active zone in the same Cloudflare account) under **Worker → Settings → Domains & Routes → Add Custom Domain** (e.g., `url.example.com`).
2. Update `PUBLIC_HOST` to `url.example.com`.
3. Move your previous host into `PUBLIC_HOST_ALIASES` (e.g., `go.example.com`).
4. Keep `go.example.com` attached in **Domains & Routes** as long as old shared links/QR codes are still in circulation. Both hosts now redirect all existing slugs, while the Admin UI displays and copies `url.example.com` by default (with a dropdown next to Copy to pick any alias).

> **Changing `ADMIN_HOST`:** If you ever rename `ADMIN_HOST`, update your Zero Trust Access Application domain too. If you create a *new* Access Application, remember to update the `CF_ACCESS_AUD` secret to the new AUD tag.

---

## Optional: Edge Rate Limiting (Recommended)

On Cloudflare's Free Tier, you get **1 free WAF Rate Limiting rule** per zone. Adding a rule on `Hostname equals go.example.com` (e.g., block IPs exceeding 60 requests / 10 seconds) protects your 100,000 daily KV reads against automated slug brute-forcing.
