<p>
  <a href="../README.md"><img src="./assets/logo.svg" width="28" height="28" align="absmiddle" alt="ShortFlare"></a>
  &nbsp;<a href="../README.md"><strong>ShortFlare</strong></a> / REST API &amp; n8n Automation
</p>

# REST API & n8n / CLI Automation

ShortFlare exposes a clean JSON REST API on `https://<ADMIN_HOST>/api/*` for CLI scripts, `curl`, and workflow tools like **n8n**.

---

## 1. Create a Cloudflare Access Service Token

To let automated tools call `ADMIN_HOST` without interactive browser login while keeping full Zero Trust edge protection:

1. Open **Cloudflare Zero Trust** → **Access** → **Service Auth** → **Service Tokens** → **Create Service Token**.
2. Name it (e.g., `n8n-shortflare`) and copy both values immediately:
   - `CF-Access-Client-Id`
   - `CF-Access-Client-Secret`
3. Go to **Access** → **Applications** → edit your `admin.example.com` application → **Policies** → **Add a policy**:
   - **Policy name:** `Automation Service Token`
   - **Action:** **`Service Auth`** *(Important: MUST be `Service Auth`, NOT `Allow`!)*
   - **Include rule:** `Service Token` → select `n8n-shortflare`.
4. Save the policy. When your script sends `CF-Access-Client-Id` and `CF-Access-Client-Secret`, Cloudflare Access validates them at the edge and injects a signed `Cf-Access-Jwt-Assertion` header verified by ShortFlare's Worker.

---

## 2. API Endpoints

Base URL: `https://<ADMIN_HOST>`

| Method | Endpoint | Description |
| :--- | :--- | :--- |
| `GET` | `/api/health` | Lightweight health check (`0` KV operations). |
| `GET` | `/api/config` | Returns active `publicHost`, `publicHostAliases`, `adminHost`, and authenticated identity. |
| `GET` | `/api/links` | Lists all links via paginated `KV.list()` metadata (`0` `KV.get()` calls). |
| `GET` | `/api/links/:slug` | Fetches the full untruncated KV value for a single slug. |
| `POST` | `/api/links` | Creates a short link (`409 SLUG_EXISTS` if duplicate; append `?upsert=1` to overwrite). |
| `PUT` | `/api/links/:slug` | Updates `url`, `note`, or `expiresAt` for an existing slug. |
| `DELETE` | `/api/links/:slug` | Deletes a short link from KV. |

### Request Payload (`POST /api/links`)
```json
{
  "url": "https://example.org/deliverables/q4-report",
  "slug": "q4-report",
  "note": "Client report",
  "expiresAt": "2026-12-31T23:59:59.000Z"
}
```
- Omit `"slug"` to auto-generate a 6-character random slug.
- Omit `"expiresAt"` (or pass `null`) for a permanent link. Minimum TTL is **60 seconds** in the future.
- Maximum request body size is **16 KB**.

---

## 3. `curl` Examples

### Create a Short Link
```bash
curl -sS -X POST "https://admin.example.com/api/links" \
  -H "CF-Access-Client-Id: <YOUR_CLIENT_ID>" \
  -H "CF-Access-Client-Secret: <YOUR_CLIENT_SECRET>" \
  -H "Content-Type: application/json" \
  -d '{"url":"https://github.com","slug":"gh","note":"GitHub homepage"}'
```

### List All Links
```bash
curl -sS "https://admin.example.com/api/links" \
  -H "CF-Access-Client-Id: <YOUR_CLIENT_ID>" \
  -H "CF-Access-Client-Secret: <YOUR_CLIENT_SECRET>"
```

### Delete a Link
```bash
curl -sS -X DELETE "https://admin.example.com/api/links/gh" \
  -H "CF-Access-Client-Id: <YOUR_CLIENT_ID>" \
  -H "CF-Access-Client-Secret: <YOUR_CLIENT_SECRET>"
```

---

## 4. n8n `HTTP Request` Node Setup

1. Add an **HTTP Request** node in n8n:
   - **Method:** `POST`
   - **URL:** `https://admin.example.com/api/links`
   - **Authentication:** `Generic Credential Type` → `Header Auth` (or add two Header Parameters: `CF-Access-Client-Id` and `CF-Access-Client-Secret`).
   - **Send Body:** `On` (`JSON`)
   - **JSON Body:**
     ```json
     {
       "url": "{{ $json.longUrl }}",
       "slug": "{{ $json.customSlug }}",
       "note": "Created by n8n"
     }
     ```
2. Read `{{ $json.shortUrl }}` from the node output to post or send the shortened link downstream.
