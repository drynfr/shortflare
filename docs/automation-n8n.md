<p>
  <a href="../README.md"><img src="./assets/logo.svg" width="28" height="28" align="absmiddle" alt="ShortFlare"></a>
  &nbsp;<a href="../README.md"><strong>ShortFlare</strong></a> / REST API &amp; n8n Automation
</p>

# REST API & n8n / CLI Automation

ShortFlare exposes a JSON REST API on `https://<ADMIN_HOST>/api/*` for CLI scripts, `curl`, and workflow tools like **n8n**.

---

## 1. Authentication for Automation

### If Using Option A (`ADMIN_SECRET`)
Send your secret in the standard `Authorization` header:
```http
Authorization: Bearer <YOUR_ADMIN_SECRET>
```

### If Using Option B (Cloudflare Zero Trust Access)
1. Create a Service Token under **Zero Trust → Access → Service Auth → Service Tokens** and copy `CF-Access-Client-Id` + `CF-Access-Client-Secret`.
2. Add a policy to your `ADMIN_HOST` Access Application with **Action = `Service Auth`** *(not `Allow`)* and include that Service Token.
3. Send `CF-Access-Client-Id` and `CF-Access-Client-Secret` headers on every request.

---

## 2. API Endpoints

Base URL: `https://<ADMIN_HOST>`

| Method | Endpoint | Description |
| :--- | :--- | :--- |
| `GET` | `/api/health` | Health & version check (`0` KV operations). |
| `GET` | `/api/config` | Returns active `publicHost`, `publicHostAliases`, `adminHost`, `authMode`, and `version`. |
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

---

## 3. `curl` Examples (`ADMIN_SECRET` Bearer Auth)

### Create a Short Link
```bash
curl -sS -X POST "https://admin.example.com/api/links" \
  -H "Authorization: Bearer <YOUR_ADMIN_SECRET>" \
  -H "Content-Type: application/json" \
  -d '{"url":"https://github.com","slug":"gh","note":"GitHub homepage"}'
```

### List All Links
```bash
curl -sS "https://admin.example.com/api/links" \
  -H "Authorization: Bearer <YOUR_ADMIN_SECRET>"
```

---

## 4. n8n `HTTP Request` Node Setup

1. Add an **HTTP Request** node in n8n:
   - **Method:** `POST`
   - **URL:** `https://<ADMIN_HOST>/api/links`
   - **Authentication (`ADMIN_SECRET` mode):** `Generic Credential Type` → `Bearer Auth` → paste your `ADMIN_SECRET` *(or use `Header Auth` with `CF-Access-Client-Id` & `CF-Access-Client-Secret` if using Zero Trust)*.
   - **Send Body:** `On` (`JSON`)
   - **JSON Body:**
     ```json
     {
       "url": "{{ $json.longUrl }}",
       "slug": "{{ $json.customSlug }}",
       "note": "Created by n8n"
     }
     ```
2. Read `{{ $json.shortUrl }}` from the node output.
