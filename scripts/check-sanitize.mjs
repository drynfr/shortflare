import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, extname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

const IGNORED_DIRS = new Set(['node_modules', '.wrangler', '.git']);
const IGNORED_FILES = new Set(['.dev.vars', '.env']);
const BINARY_EXTS = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.ico', '.woff', '.woff2']);

// Construct forbidden tokens dynamically so this script does not match itself.
const OWNER_TOKEN = ['dry', 'nfr'].join('');
const LEGACY_NAME = ['flare', 'link'].join('');

const ALLOWED_ACCESS_DOMAINS = new Set([
  'your-team.cloudflareaccess.com',
  'myteam.cloudflareaccess.com',
  'example.cloudflareaccess.com',
  'test-team.cloudflareaccess.com',
]);

const ALLOWED_EMAIL_DOMAINS = new Set([
  'example.com',
  'localhost',
]);

const findings = [];

function walk(dir) {
  for (const entry of readdirSync(dir)) {
    const fullPath = join(dir, entry);
    const relPath = relative(ROOT, fullPath).replace(/\\/g, '/');

    if (IGNORED_DIRS.has(entry) || IGNORED_FILES.has(entry)) continue;

    const st = statSync(fullPath);
    if (st.isDirectory()) {
      walk(fullPath);
      continue;
    }

    if (BINARY_EXTS.has(extname(entry).toLowerCase())) continue;

    const content = readFileSync(fullPath, 'utf8');
    const isLockfile = entry === 'package-lock.json';
    const lines = content.split(/\r?\n/);

    lines.forEach((line, idx) => {
      const lineNo = idx + 1;
      const lower = line.toLowerCase();

      if (lower.includes(OWNER_TOKEN)) {
        findings.push(`${relPath}:${lineNo} -> Forbidden personal identifier "${OWNER_TOKEN}"`);
      }

      if (lower.includes(LEGACY_NAME)) {
        findings.push(`${relPath}:${lineNo} -> Leftover legacy project name "${LEGACY_NAME}"`);
      }

      if (!isLockfile) {
        // Check real Cloudflare Access team domains
        const accessMatches = line.match(/[a-z0-9-]+\.cloudflareaccess\.com/gi) || [];
        for (const match of accessMatches) {
          if (!ALLOWED_ACCESS_DOMAINS.has(match.toLowerCase())) {
            findings.push(`${relPath}:${lineNo} -> Non-placeholder Access domain "${match}"`);
          }
        }

        // Check email addresses
        const emailMatches = line.match(/[a-zA-Z0-9._%+-]+@([a-zA-Z0-9.-]+\.[a-zA-Z]{2,}|localhost)/g) || [];
        for (const email of emailMatches) {
          const domain = email.split('@')[1].toLowerCase();
          if (!ALLOWED_EMAIL_DOMAINS.has(domain)) {
            findings.push(`${relPath}:${lineNo} -> Non-placeholder email "${email}"`);
          }
        }

        // Check 64-hex Access AUD tags (excluding repeated placeholder chars like aaaa... or 0000...)
        const hex64Matches = line.match(/\b[a-f0-9]{64}\b/gi) || [];
        for (const token of hex64Matches) {
          if (!/^([a-f0-9])\1{63}$/i.test(token)) {
            findings.push(`${relPath}:${lineNo} -> Potential 64-hex secret/AUD tag`);
          }
        }
      }
    });
  }
}

walk(ROOT);

if (findings.length > 0) {
  console.error('Sanitization check FAILED:\n');
  for (const f of findings) {
    console.error(`  - ${f}`);
  }
  process.exit(1);
}

console.log('Sanitization check PASSED: zero personal identifiers, secrets, or legacy names found.');
