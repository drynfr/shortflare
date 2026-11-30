<p>
  <a href="../README.md"><img src="./assets/logo.svg" width="28" height="28" align="absmiddle" alt="ShortFlare"></a>
  &nbsp;<a href="../README.md"><strong>ShortFlare</strong></a> / Troubleshooting
</p>

# Troubleshooting Guide

## 1. `403 Forbidden` After Signing In to `ADMIN_HOST`
- **Cause:** `CF_ACCESS_TEAM_DOMAIN` or `CF_ACCESS_AUD` in Worker Settings does not match your Zero Trust Access Application.
- **Fix:**
  1. Check **Zero Trust → Access → Applications → your app → Overview** and copy the exact 64-character **Application Audience (AUD) Tag**.
  2. Re-save `CF_ACCESS_AUD` and `CF_ACCESS_TEAM_DOMAIN` (e.g., `your-team.cloudflareaccess.com`) under **Worker → Settings → Variables and Secrets**.
  3. If you deleted and recreated the Access Application, its AUD tag changed — update `CF_ACCESS_AUD`.

## 2. Service Token (`curl` / n8n) Redirects to Login HTML or Returns `403`
- **Cause:** The Zero Trust policy was created with Action **`Allow`** instead of **`Service Auth`**.
- **Fix:** Edit the Access Application policy for your Service Token and change **Action** to **`Service Auth`** (`NON_IDENTITY`).

## 3. `503 Setup Required` (`MISCONFIGURED`)
- **Cause:** One of `LINKS_KV`, `PUBLIC_HOST`, `ADMIN_HOST`, `CF_ACCESS_TEAM_DOMAIN`, or `CF_ACCESS_AUD` has not been configured yet, or you visited an unmapped hostname.
- **Fix:** Follow Steps 2–4 in [cloudflare-setup.md](./cloudflare-setup.md).

## 4. Network / CORS Error When Saving After Leaving Tab Open Overnight
- **Cause:** Your Cloudflare Access cookie expired, causing `/api/*` requests to receive an edge `302` redirect to `cloudflareaccess.com`.
- **Fix:** ShortFlare detects `opaqueredirect` responses automatically and displays a **Session expired — Reload to sign in** banner. Reload the page to refresh your Zero Trust session.

## 5. Newly Created/Edited Link Still Shows Old State Elsewhere for ~30–60s
- **Cause:** Cloudflare Workers KV is globally eventually consistent (edge propagation takes up to 60 seconds).
- **Behavior:** ShortFlare's Admin UI updates optimistically right away, and global edge POPs converge within ~60 seconds.

## 6. Cloudflare Error `1027` or `1102`
- **Error `1027` (Worker Daily Limit Exceeded):** The Free Tier includes **100,000 Worker requests/day**, resetting at **`00:00 UTC`** (`07:00 WIB`). Add a free WAF Rate Limiting rule on `PUBLIC_HOST` to block abusive bots, or upgrade to **Workers Paid ($5/mo)** (not Cloudflare Pro $25/mo, which only covers Zone/CDN).
- **Error `1102` (Worker CPU Limit Exceeded):** Indicates >10ms CPU usage on Free Tier. ShortFlare caches JWKS keys at module scope (`<1ms` WebCrypto verification) and caps request bodies at `16 KB` to avoid this.

## 7. Wrangler CI Build Error `10014` (`namespace already exists`)
- **Cause:** On some CI runners, repeated auto-provisioning without a KV `id` may attempt to re-create `shortflare-LINKS_KV`.
- **Fix:** Bind your existing KV namespace explicitly in **Cloudflare Dashboard → Worker → Settings → Bindings**, or add `id = "<your-kv-namespace-uuid>"` in your personal fork's `wrangler.toml` *(a KV Namespace UUID cannot be accessed without an API Token, though omitting it keeps template forks cleaner)*.
