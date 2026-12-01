const RANDOM_CHARS = 'abcdefghjkmnpqrstuvwxyz23456789';
const RESERVED_SLUGS = new Set([
  'api', 'admin', 'login', 'logout', 'auth', 'cdn-cgi',
  'health', 'favicon.ico', 'robots.txt', '.well-known', '_go',
]);

const humanDateTimeFmt = new Intl.DateTimeFormat(undefined, {
  dateStyle: 'medium',
  timeStyle: 'short',
});

const shortExpiryDateFmt = new Intl.DateTimeFormat(undefined, {
  month: 'short',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
});

const state = {
  config: {
    appName: 'ShortFlare',
    version: '1.1.1',
    repoUrl: 'https://github.com/drynfr/shortflare',
    authMode: 'cf-access',
    publicHost: window.location.host,
    publicHostAliases: [],
    adminHost: window.location.hostname,
    fallbackUrl: '',
    devMode: false,
    localRedirectPrefix: null,
    user: '',
  },
  links: [],
  justCreatedSlug: null,
  search: '',
  statusFilter: 'all',
  sortBy: 'createdAt',
  sortDir: 'desc',
  pageSize: 10,
  currentPage: 1,
  editingSlug: null,
  deletingSlug: null,
  importQueue: [],
  importAborted: false,
  importRunning: false,
};

// DOM References
const el = {
  loginScreen: document.getElementById('login-screen'),
  loginForm: document.getElementById('login-form'),
  inputLoginSecret: document.getElementById('input-login-secret'),
  btnToggleSecret: document.getElementById('btn-toggle-secret'),
  loginFeedback: document.getElementById('login-feedback'),
  btnLoginSubmit: document.getElementById('btn-login-submit'),
  loginSpinner: document.getElementById('login-spinner'),
  loginSubmitLabel: document.getElementById('login-submit-label'),
  appShell: document.getElementById('app-shell'),

  devBadge: document.getElementById('dev-badge'),
  activeHostLabel: document.getElementById('active-host-label'),
  sessionBanner: document.getElementById('session-banner'),
  btnSessionReload: document.getElementById('btn-session-reload'),
  btnRefresh: document.getElementById('btn-refresh'),
  iconRefresh: document.getElementById('icon-refresh'),
  btnExport: document.getElementById('btn-export'),
  btnImportOpen: document.getElementById('btn-import-open'),
  btnSettingsOpen: document.getElementById('btn-settings-open'),
  btnTheme: document.getElementById('btn-theme'),
  btnLogout: document.getElementById('btn-logout'),
  iconSun: document.getElementById('icon-sun'),
  iconMoon: document.getElementById('icon-moon'),

  createForm: document.getElementById('create-form'),
  inputUrl: document.getElementById('input-url'),
  inputSlug: document.getElementById('input-slug'),
  btnRandomSlug: document.getElementById('btn-random-slug'),
  btnToggleOptions: document.getElementById('btn-toggle-options'),
  btnCreateSubmit: document.getElementById('btn-create-submit'),
  createSpinner: document.getElementById('create-spinner'),
  createPlusIcon: document.getElementById('create-plus-icon'),
  createSubmitLabel: document.getElementById('create-submit-label'),
  createExtraRow: document.getElementById('create-extra-row'),
  inputNote: document.getElementById('input-note'),
  noteCharCount: document.getElementById('note-char-count'),
  inputExpiryPreset: document.getElementById('input-expiry-preset'),
  inputExpiryCustom: document.getElementById('input-expiry-custom'),
  createFeedback: document.getElementById('create-feedback'),

  selectPageSize: document.getElementById('select-page-size'),
  inputSearch: document.getElementById('input-search'),
  filterChips: document.querySelectorAll('.filter-chip'),
  sortButtons: document.querySelectorAll('.th-sort'),
  linksCountBadge: document.getElementById('links-count-badge'),
  linksTbody: document.getElementById('links-tbody'),
  paginationSummary: document.getElementById('pagination-summary'),
  paginationControls: document.getElementById('pagination-controls'),

  modalEdit: document.getElementById('modal-edit'),
  editForm: document.getElementById('edit-form'),
  editSlugDisplay: document.getElementById('edit-slug-display'),
  editUrl: document.getElementById('edit-url'),
  editNote: document.getElementById('edit-note'),
  editNoteCount: document.getElementById('edit-note-count'),
  editCurrentExpiry: document.getElementById('edit-current-expiry'),
  editExpiryPreset: document.getElementById('edit-expiry-preset'),
  editExpiryCustom: document.getElementById('edit-expiry-custom'),
  editFeedback: document.getElementById('edit-feedback'),
  btnEditSave: document.getElementById('btn-edit-save'),
  editSpinner: document.getElementById('edit-spinner'),

  modalDelete: document.getElementById('modal-delete'),
  deleteSlugLabel: document.getElementById('delete-slug-label'),
  deleteUrlPreview: document.getElementById('delete-url-preview'),
  btnDeleteConfirm: document.getElementById('btn-delete-confirm'),
  deleteSpinner: document.getElementById('delete-spinner'),

  modalImport: document.getElementById('modal-import'),
  inputImportFile: document.getElementById('input-import-file'),
  importWarningBox: document.getElementById('import-warning-box'),
  importWarningTitle: document.getElementById('import-warning-title'),
  importWarningDesc: document.getElementById('import-warning-desc'),
  importProgressWrap: document.getElementById('import-progress-wrap'),
  importProgress: document.getElementById('import-progress'),
  importProgressText: document.getElementById('import-progress-text'),
  importFeedback: document.getElementById('import-feedback'),
  btnImportCancel: document.getElementById('btn-import-cancel'),
  btnImportStart: document.getElementById('btn-import-start'),

  modalSettings: document.getElementById('modal-settings'),
  setUser: document.getElementById('set-user'),
  setAuthMode: document.getElementById('set-auth-mode'),
  setPublicHost: document.getElementById('set-public-host'),
  setAliases: document.getElementById('set-aliases'),
  setAdminHost: document.getElementById('set-admin-host'),
  setFallback: document.getElementById('set-fallback'),

  toast: document.getElementById('toast'),
};

let toastTimer = null;

/* ==========================================================================
   Theme Management
   ========================================================================== */
function initTheme() {
  const saved = localStorage.getItem('shortflare-theme');
  const prefersLight = window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches;
  const initial = saved || (prefersLight ? 'light' : 'dark');
  applyTheme(initial);
}

function applyTheme(theme) {
  document.documentElement.setAttribute('data-theme', theme);
  const isDark = theme === 'dark';
  el.iconSun.hidden = !isDark;
  el.iconMoon.hidden = isDark;
}

function toggleTheme() {
  const current = document.documentElement.getAttribute('data-theme') || 'dark';
  const next = current === 'dark' ? 'light' : 'dark';
  localStorage.setItem('shortflare-theme', next);
  applyTheme(next);
}

/* ==========================================================================
   API Client (Detects Cloudflare Access Session Expiry)
   ========================================================================== */
async function apiFetch(path, options = {}) {
  const res = await fetch(path, {
    ...options,
    redirect: 'manual',
    headers: {
      'X-Requested-With': 'ShortFlare',
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
      ...(options.headers || {}),
    },
  });

  if (res.type === 'opaqueredirect') {
    el.sessionBanner.hidden = false;
    throw new Error('Session expired. Reload the page to sign in again.');
  }

  if (res.status === 401 && path !== '/api/auth/login') {
    if (state.config.authMode === 'admin-secret') {
      showLoginScreen('Session expired. Please sign in again.');
      throw new Error('Sign in required.');
    }
    el.sessionBanner.hidden = false;
    throw new Error('Session expired. Reload the page to sign in again.');
  }

  let payload = null;
  try {
    payload = await res.json();
  } catch {
    throw new Error(`Unexpected server response (${res.status}).`);
  }

  if (!res.ok) {
    throw new Error(payload?.error || `Request failed (${res.status}).`);
  }

  return payload;
}

/* ==========================================================================
   Date, Countdown & URL Helpers
   ========================================================================== */
function generateClientSlug(length = 6) {
  const maxUnbiased = 256 - (256 % RANDOM_CHARS.length); // 248 (largest multiple of 31 <= 256)
  const buf = new Uint8Array(length * 2);
  let out = '';
  while (out.length < length) {
    crypto.getRandomValues(buf);
    for (let i = 0; i < buf.length && out.length < length; i++) {
      if (buf[i] < maxUnbiased) {
        out += RANDOM_CHARS[buf[i] % RANDOM_CHARS.length];
      }
    }
  }
  return out;
}

function getLinkStatus(link, nowMs = Date.now()) {
  if (!link.expiresAt) return 'active';
  const expMs = Date.parse(link.expiresAt);
  if (Number.isNaN(expMs)) return 'active';
  return expMs <= nowMs ? 'expired' : 'expiring';
}

function formatDateShort(iso) {
  if (!iso) return 'Not set';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'Not set';
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = d.getFullYear();
  return `${dd}/${mm}/${yyyy}`;
}

function formatHumanDateTime(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return humanDateTimeFmt.format(d);
}

function formatShortExpiryStamp(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return shortExpiryDateFmt.format(d);
}

/**
 * Formats remaining time clearly for the table badge (e.g. "58m left", "23h left", "6d 4h left").
 */
function formatCountdownLabel(expiresAtIso, nowMs = Date.now()) {
  const expMs = Date.parse(expiresAtIso);
  const diffSec = Math.floor((expMs - nowMs) / 1000);
  if (diffSec <= 0) return 'Expired';
  if (diffSec < 60) return `${diffSec}s left`;

  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins}m left`;

  const hours = Math.floor(mins / 60);
  const remMins = mins % 60;
  if (hours < 24) {
    return remMins > 0 && hours < 6 ? `${hours}h ${remMins}m left` : `${hours}h left`;
  }

  const days = Math.floor(hours / 24);
  const remHours = hours % 24;
  if (days < 14 && remHours > 0) {
    return `${days}d ${remHours}h left`;
  }
  return `${days}d left`;
}

function resolveExpiryIso(presetValue, customInputValue) {
  if (presetValue === 'never') return null;
  const now = Date.now();
  const offsets = {
    '1h': 3600_000,
    '24h': 86_400_000,
    '7d': 7 * 86_400_000,
    '30d': 30 * 86_400_000,
  };
  if (offsets[presetValue]) {
    return new Date(now + offsets[presetValue]).toISOString();
  }
  if (presetValue === 'custom') {
    if (!customInputValue) {
      throw new Error('Pick an expiration date and time.');
    }
    const ms = new Date(customInputValue).getTime();
    if (Number.isNaN(ms) || ms < now + 60_000) {
      throw new Error('Expiration must be at least 60 seconds from now.');
    }
    return new Date(ms).toISOString();
  }
  return undefined;
}

function buildCopyUrl(slug, chosenHost) {
  if (chosenHost) {
    return `https://${chosenHost}/${slug}`;
  }
  const host = state.config.publicHost;
  if (state.config.devMode && (!host || host.endsWith('.localhost'))) {
    return `${window.location.origin}/_go/${slug}`;
  }
  return `https://${host}/${slug}`;
}

function getDisplayHost() {
  return state.config.publicHost || window.location.host;
}

function buildTestHref(slug) {
  if (state.config.devMode && state.config.localRedirectPrefix) {
    return `${state.config.localRedirectPrefix}/${encodeURIComponent(slug)}`;
  }
  return `https://${state.config.publicHost}/${encodeURIComponent(slug)}`;
}

function parseDestinationParts(rawUrl) {
  try {
    const u = new URL(rawUrl);
    const domain = u.hostname.replace(/^www\./, '');
    const initials = domain.slice(0, 2).toUpperCase() || 'URL';
    const pathAndQuery = `${u.pathname}${u.search}${u.hash}`;
    return {
      domain: u.hostname,
      initials,
      rest: pathAndQuery === '/' ? '' : pathAndQuery,
    };
  } catch {
    return {
      domain: rawUrl,
      initials: 'URL',
      rest: '',
    };
  }
}

async function copyText(text) {
  if (navigator.clipboard && navigator.clipboard.writeText) {
    await navigator.clipboard.writeText(text);
    return;
  }
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.setAttribute('readonly', '');
  document.body.appendChild(ta);
  ta.select();
  document.execCommand('copy');
  document.body.removeChild(ta);
}

function showToast(message) {
  if (toastTimer) clearTimeout(toastTimer);
  el.toast.textContent = message;
  el.toast.hidden = false;
  toastTimer = setTimeout(() => {
    el.toast.hidden = true;
  }, 2600);
}

/* ==========================================================================
   SVG Element Factory (100% XSS-Safe DOM Construction)
   ========================================================================== */
function createSvgIcon(paths, size = 18) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '2');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');

  for (const d of paths) {
    const p = document.createElementNS(ns, 'path');
    p.setAttribute('d', d);
    svg.appendChild(p);
  }
  return svg;
}

const ICON_PATHS = {
  copy: [
    'M9 9h10a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H9a2 2 0 0 1-2-2V11a2 2 0 0 1 2-2z',
    'M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1',
  ],
  check: ['M20 6L9 17l-5-5'],
  chevronDown: ['m6 9 6 6 6-6'],
  clock: ['M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20z', 'M12 6v6l4 2'],
  edit: [
    'M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7',
    'M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z',
  ],
  trash: [
    'M3 6h18',
    'M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2',
    'M10 11v6',
    'M14 11v6',
  ],
};

/* ==========================================================================
   Client-Side Filtering, Sorting & Pagination
   ========================================================================== */
function getFilteredAndSortedLinks() {
  const nowMs = Date.now();
  const q = state.search.trim().toLowerCase();

  const filtered = state.links.filter((item) => {
    const status = getLinkStatus(item, nowMs);
    if (state.statusFilter !== 'all' && status !== state.statusFilter) {
      return false;
    }
    if (!q) return true;
    return (
      item.slug.toLowerCase().includes(q) ||
      item.url.toLowerCase().includes(q) ||
      (item.note && item.note.toLowerCase().includes(q))
    );
  });

  const dir = state.sortDir === 'asc' ? 1 : -1;
  filtered.sort((a, b) => {
    if (state.sortBy === 'status') {
      const sa = getLinkStatus(a, nowMs);
      const sb = getLinkStatus(b, nowMs);
      return sa.localeCompare(sb) * dir;
    }
    const va = String(a[state.sortBy] || '').toLowerCase();
    const vb = String(b[state.sortBy] || '').toLowerCase();
    return va.localeCompare(vb) * dir;
  });

  return filtered;
}

function renderTable() {
  const nowMs = Date.now();
  const totalAll = state.links.length;
  el.linksCountBadge.textContent = `${totalAll} ${totalAll === 1 ? 'link' : 'links'}`;

  const items = getFilteredAndSortedLinks();
  const totalFiltered = items.length;

  const pageSize = state.pageSize === 0 ? Math.max(totalFiltered, 1) : state.pageSize;
  const totalPages = Math.max(1, Math.ceil(totalFiltered / pageSize));
  if (state.currentPage > totalPages) state.currentPage = totalPages;
  if (state.currentPage < 1) state.currentPage = 1;

  const startIdx = (state.currentPage - 1) * pageSize;
  const pageItems = state.pageSize === 0 ? items : items.slice(startIdx, startIdx + pageSize);

  el.linksTbody.replaceChildren();

  if (pageItems.length === 0) {
    const tr = document.createElement('tr');
    tr.className = 'state-row';
    const td = document.createElement('td');
    td.colSpan = 6;
    td.textContent = totalAll === 0
      ? 'No links yet. Paste a URL above to shorten your first link.'
      : 'No links match your search or status filter.';
    tr.appendChild(td);
    el.linksTbody.appendChild(tr);
  } else {
    const allHosts = [state.config.publicHost, ...(state.config.publicHostAliases || [])].filter(Boolean);

    for (const item of pageItems) {
      const tr = document.createElement('tr');
      tr.className = item.slug === state.justCreatedSlug ? 'data-row row-just-created' : 'data-row';

      // 1. Full Short Link (without https://) + Custom Split-Copy & Host Menu
      const tdSlug = document.createElement('td');
      tdSlug.setAttribute('data-label', 'Short Link');
      const slugWrap = document.createElement('div');
      slugWrap.className = 'slug-cell';

      const displayHost = getDisplayHost();
      const slugAnchor = document.createElement('a');
      slugAnchor.className = 'slug-link';
      slugAnchor.href = buildTestHref(item.slug);
      slugAnchor.target = '_blank';
      slugAnchor.rel = 'noopener noreferrer';
      slugAnchor.title = `Open ${buildCopyUrl(item.slug)}`;

      const hostPart = document.createElement('span');
      hostPart.className = 'slug-host';
      hostPart.textContent = `${displayHost}/`;

      const keyPart = document.createElement('span');
      keyPart.className = 'slug-key';
      keyPart.textContent = item.slug;

      slugAnchor.append(hostPart, keyPart);

      const copySplit = document.createElement('div');
      copySplit.className = 'copy-split';

      const copyBtn = document.createElement('button');
      copyBtn.type = 'button';
      copyBtn.className = 'icon-btn';
      copyBtn.title = `Copy ${buildCopyUrl(item.slug)}`;
      copyBtn.setAttribute('aria-label', `Copy short link for ${item.slug}`);
      copyBtn.appendChild(createSvgIcon(ICON_PATHS.copy, 15));

      const flashCopied = () => {
        copyBtn.classList.add('is-copied');
        copyBtn.replaceChildren(createSvgIcon(ICON_PATHS.check, 15));
        setTimeout(() => {
          copyBtn.classList.remove('is-copied');
          copyBtn.replaceChildren(createSvgIcon(ICON_PATHS.copy, 15));
        }, 1400);
      };

      copyBtn.addEventListener('click', async () => {
        closeAllHostMenus();
        const urlToCopy = buildCopyUrl(item.slug);
        await copyText(urlToCopy);
        flashCopied();
        showToast(`Copied ${urlToCopy}`);
      });

      copySplit.appendChild(copyBtn);

      if (allHosts.length > 1) {
        const caretBtn = document.createElement('button');
        caretBtn.type = 'button';
        caretBtn.className = 'copy-caret-btn';
        caretBtn.title = 'Copy using another host';
        caretBtn.setAttribute('aria-label', 'Choose host to copy');
        caretBtn.setAttribute('aria-expanded', 'false');
        caretBtn.appendChild(createSvgIcon(ICON_PATHS.chevronDown, 13));

        const hostMenu = document.createElement('div');
        hostMenu.className = 'host-menu';
        hostMenu.hidden = true;

        const menuTitle = document.createElement('div');
        menuTitle.className = 'host-menu-title';
        menuTitle.textContent = 'Copy with host';
        hostMenu.appendChild(menuTitle);

        allHosts.forEach((h, idx) => {
          const optBtn = document.createElement('button');
          optBtn.type = 'button';
          optBtn.className = 'host-menu-item';

          const labelSpan = document.createElement('span');
          labelSpan.textContent = `${h}/${item.slug}`;

          const tagSpan = document.createElement('span');
          tagSpan.className = 'host-menu-tag';
          tagSpan.textContent = idx === 0 ? 'Primary' : 'Alias';

          optBtn.append(labelSpan, tagSpan);
          optBtn.addEventListener('click', async (ev) => {
            ev.stopPropagation();
            closeAllHostMenus();
            const chosenUrl = buildCopyUrl(item.slug, h);
            await copyText(chosenUrl);
            flashCopied();
            showToast(`Copied ${chosenUrl}`);
          });

          hostMenu.appendChild(optBtn);
        });

        caretBtn.addEventListener('click', (ev) => {
          ev.stopPropagation();
          const wasOpen = !hostMenu.hidden;
          closeAllHostMenus();
          closeAllInfoPopovers();
          if (!wasOpen) {
            hostMenu.hidden = false;
            caretBtn.setAttribute('aria-expanded', 'true');
          }
        });

        copySplit.append(caretBtn, hostMenu);
      }

      slugWrap.append(slugAnchor, copySplit);
      tdSlug.appendChild(slugWrap);

      // 2. Destination
      const tdDest = document.createElement('td');
      tdDest.setAttribute('data-label', 'Destination');
      const destParts = parseDestinationParts(item.url);

      const destCell = document.createElement('div');
      destCell.className = 'dest-cell';

      const avatar = document.createElement('span');
      avatar.className = 'domain-avatar';
      avatar.textContent = destParts.initials;

      const destText = document.createElement('div');
      destText.className = 'dest-text';

      const domainRow = document.createElement('div');
      domainRow.className = 'dest-domain-row';

      const domainSpan = document.createElement('span');
      domainSpan.className = 'dest-domain';
      domainSpan.textContent = destParts.domain;

      const extAnchor = document.createElement('a');
      extAnchor.className = 'dest-ext-link';
      extAnchor.href = item.url;
      extAnchor.target = '_blank';
      extAnchor.rel = 'noopener noreferrer';
      extAnchor.title = `Open destination: ${item.url}`;
      extAnchor.textContent = '↗';

      domainRow.append(domainSpan, extAnchor);

      const pathSpan = document.createElement('span');
      pathSpan.className = 'dest-path';
      pathSpan.textContent = destParts.rest || '/';
      pathSpan.title = item.url;

      destText.append(domainRow, pathSpan);
      destCell.append(avatar, destText);
      tdDest.appendChild(destCell);

      // 3. Note
      const tdNote = document.createElement('td');
      tdNote.setAttribute('data-label', 'Note');
      const noteSpan = document.createElement('span');
      noteSpan.className = item.note ? 'note-text' : 'note-text note-empty';
      noteSpan.textContent = item.note || 'None';
      if (item.note) noteSpan.title = item.note;
      tdNote.appendChild(noteSpan);

      // 4. Created Date (Localized tooltip)
      const tdDate = document.createElement('td');
      tdDate.setAttribute('data-label', 'Created');
      const dateSpan = document.createElement('span');
      dateSpan.className = 'date-text';
      dateSpan.textContent = formatDateShort(item.createdAt);
      if (item.createdAt) {
        dateSpan.title = `Created ${formatHumanDateTime(item.createdAt)}`;
      }
      tdDate.appendChild(dateSpan);

      // 5. Status Pill + Live Countdown + Readable Local Date
      const tdStatus = document.createElement('td');
      tdStatus.setAttribute('data-label', 'Status');
      const status = getLinkStatus(item, nowMs);

      const stack = document.createElement('div');
      stack.className = 'status-stack';

      const pill = document.createElement('span');
      pill.className = `status-pill status-${status}`;

      if (status === 'active') {
        pill.textContent = 'Active';
        pill.title = 'Permanent link (no expiration)';
        stack.appendChild(pill);
      } else if (status === 'expiring') {
        pill.appendChild(createSvgIcon(ICON_PATHS.clock, 12));
        const labelNode = document.createElement('span');
        labelNode.textContent = formatCountdownLabel(item.expiresAt, nowMs);
        pill.appendChild(labelNode);

        const humanExp = formatHumanDateTime(item.expiresAt);
        pill.title = `Expires ${humanExp}`;

        const sub = document.createElement('span');
        sub.className = 'status-subdate';
        sub.textContent = formatShortExpiryStamp(item.expiresAt);
        sub.title = `Expires ${humanExp}`;

        stack.append(pill, sub);
      } else {
        pill.textContent = 'Expired';
        const humanExp = formatHumanDateTime(item.expiresAt);
        pill.title = `Expired ${humanExp}`;

        const sub = document.createElement('span');
        sub.className = 'status-subdate';
        sub.textContent = formatShortExpiryStamp(item.expiresAt);
        stack.append(pill, sub);
      }
      tdStatus.appendChild(stack);

      // 6. Action Icons
      const tdAction = document.createElement('td');
      tdAction.setAttribute('data-label', 'Action');
      const actionGroup = document.createElement('div');
      actionGroup.className = 'action-group';

      const editBtn = document.createElement('button');
      editBtn.type = 'button';
      editBtn.className = 'action-btn';
      editBtn.title = `Edit /${item.slug}`;
      editBtn.setAttribute('aria-label', `Edit ${item.slug}`);
      editBtn.appendChild(createSvgIcon(ICON_PATHS.edit, 18));
      editBtn.addEventListener('click', () => openEditModal(item));

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'action-btn action-btn-delete';
      delBtn.title = `Delete /${item.slug}`;
      delBtn.setAttribute('aria-label', `Delete ${item.slug}`);
      delBtn.appendChild(createSvgIcon(ICON_PATHS.trash, 18));
      delBtn.addEventListener('click', () => openDeleteModal(item));

      actionGroup.append(editBtn, delBtn);
      tdAction.appendChild(actionGroup);

      tr.append(tdSlug, tdDest, tdNote, tdDate, tdStatus, tdAction);
      el.linksTbody.appendChild(tr);
    }
  }

  state.justCreatedSlug = null;
  renderPagination(totalFiltered, startIdx, pageItems.length, totalPages);
}

function renderPagination(totalFiltered, startIdx, shownCount, totalPages) {
  if (totalFiltered === 0) {
    el.paginationSummary.textContent = 'Showing 0 entries';
  } else {
    el.paginationSummary.textContent = `Showing ${startIdx + 1} to ${startIdx + shownCount} of ${totalFiltered} entries`;
  }

  el.paginationControls.replaceChildren();
  if (state.pageSize === 0 || totalPages <= 1) return;

  const prevBtn = document.createElement('button');
  prevBtn.type = 'button';
  prevBtn.className = 'page-btn';
  prevBtn.textContent = 'Previous';
  prevBtn.disabled = state.currentPage <= 1;
  prevBtn.addEventListener('click', () => {
    state.currentPage -= 1;
    renderTable();
  });
  el.paginationControls.appendChild(prevBtn);

  const maxVisible = 5;
  let startPage = Math.max(1, state.currentPage - 2);
  const endPage = Math.min(totalPages, startPage + maxVisible - 1);
  if (endPage - startPage < maxVisible - 1) {
    startPage = Math.max(1, endPage - maxVisible + 1);
  }

  for (let p = startPage; p <= endPage; p++) {
    const pBtn = document.createElement('button');
    pBtn.type = 'button';
    pBtn.className = `page-btn${p === state.currentPage ? ' is-current' : ''}`;
    pBtn.textContent = String(p);
    pBtn.addEventListener('click', () => {
      state.currentPage = p;
      renderTable();
    });
    el.paginationControls.appendChild(pBtn);
  }

  const nextBtn = document.createElement('button');
  nextBtn.type = 'button';
  nextBtn.className = 'page-btn';
  nextBtn.textContent = 'Next';
  nextBtn.disabled = state.currentPage >= totalPages;
  nextBtn.addEventListener('click', () => {
    state.currentPage += 1;
    renderTable();
  });
  el.paginationControls.appendChild(nextBtn);
}

/* ==========================================================================
   Boot, Auth Gate & CRUD Flows
   ========================================================================== */
function syncFooterVersion(appName, version, repoUrl) {
  const label = `${appName || 'ShortFlare'} ${version || '1.1.1'}`;
  for (const node of document.querySelectorAll('.js-version-label')) {
    node.textContent = label;
    if (repoUrl) {
      node.href = `${repoUrl.replace(/\/+$/, '')}/blob/main/CHANGELOG.md`;
    }
  }
  if (repoUrl) {
    for (const link of document.querySelectorAll('.js-repo-link')) {
      link.href = repoUrl;
    }
  }
}

function showLoginScreen(message = '') {
  el.appShell.hidden = true;
  el.loginScreen.hidden = false;
  if (message) {
    el.loginFeedback.textContent = message;
    el.loginFeedback.hidden = false;
  } else {
    el.loginFeedback.hidden = true;
  }
  el.inputLoginSecret.focus();
}

async function bootApp() {
  try {
    const status = await apiFetch('/api/auth/status');
    state.config.authMode = status.authMode || state.config.authMode;
    syncFooterVersion(status.appName, status.version, status.repoUrl);

    if (!status.authenticated && status.authMode === 'admin-secret') {
      showLoginScreen();
      return;
    }

    el.loginScreen.hidden = true;
    el.appShell.hidden = false;
    await loadInitialData(false);
  } catch (err) {
    el.loginScreen.hidden = true;
    el.appShell.hidden = false;
    el.linksTbody.replaceChildren();
    const tr = document.createElement('tr');
    tr.className = 'state-row';
    const td = document.createElement('td');
    td.colSpan = 6;
    td.textContent = err.message || 'Could not connect to ShortFlare API.';
    tr.appendChild(td);
    el.linksTbody.appendChild(tr);
  }
}

async function handleLoginSubmit(e) {
  e.preventDefault();
  const secret = el.inputLoginSecret.value.trim();
  if (!secret) {
    el.loginFeedback.textContent = 'Enter your admin secret.';
    el.loginFeedback.hidden = false;
    return;
  }

  el.loginFeedback.hidden = true;
  el.btnLoginSubmit.disabled = true;
  el.loginSpinner.hidden = false;
  el.loginSubmitLabel.textContent = 'Signing in…';

  try {
    await apiFetch('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ secret }),
    });
    el.inputLoginSecret.value = '';
    el.loginScreen.hidden = true;
    el.appShell.hidden = false;
    await loadInitialData(false);
  } catch (err) {
    el.loginFeedback.textContent = err.message || 'Sign-in failed.';
    el.loginFeedback.hidden = false;
  } finally {
    el.btnLoginSubmit.disabled = false;
    el.loginSpinner.hidden = true;
    el.loginSubmitLabel.textContent = 'Sign in';
  }
}

async function handleLogout() {
  el.btnLogout.disabled = true;
  try {
    await apiFetch('/api/auth/logout', { method: 'POST' });
    state.links = [];
    closeAllModals();
    showLoginScreen();
    showToast('Signed out');
  } catch (err) {
    showToast(err.message || 'Sign-out failed');
  } finally {
    el.btnLogout.disabled = false;
  }
}

async function loadInitialData(showRefreshToast = false) {
  el.btnRefresh.disabled = true;
  el.iconRefresh.classList.add('is-spinning');
  try {
    const [cfg, listData] = await Promise.all([
      apiFetch('/api/config'),
      apiFetch('/api/links'),
    ]);

    state.config = cfg;
    state.links = Array.isArray(listData.links) ? listData.links : [];

    syncFooterVersion(cfg.appName, cfg.version, cfg.repoUrl);
    el.devBadge.hidden = !cfg.devMode;
    el.btnLogout.hidden = cfg.authMode !== 'admin-secret';
    const aliasCount = (cfg.publicHostAliases || []).length;
    el.activeHostLabel.textContent = aliasCount > 0
      ? `${cfg.publicHost} (+${aliasCount} alias${aliasCount > 1 ? 'es' : ''})`
      : cfg.publicHost;

    renderTable();
    if (showRefreshToast) showToast('Synced with Cloudflare KV');
  } catch (err) {
    el.linksTbody.replaceChildren();
    const tr = document.createElement('tr');
    tr.className = 'state-row';
    const td = document.createElement('td');
    td.colSpan = 6;
    td.textContent = err.message || 'Could not load links.';
    tr.appendChild(td);
    el.linksTbody.appendChild(tr);
    el.paginationSummary.textContent = 'Showing 0 entries';
  } finally {
    el.btnRefresh.disabled = false;
    el.iconRefresh.classList.remove('is-spinning');
  }
}

function validateClientSlugWarning() {
  const raw = el.inputSlug.value.trim().toLowerCase();
  if (!raw) {
    el.createFeedback.hidden = true;
    return true;
  }
  if (RESERVED_SLUGS.has(raw)) {
    el.createFeedback.textContent = `Slug "${raw}" is reserved by ShortFlare.`;
    el.createFeedback.hidden = false;
    return false;
  }
  if (state.links.some((l) => l.slug === raw)) {
    el.createFeedback.textContent = `Slug "/${raw}" is already in use.`;
    el.createFeedback.hidden = false;
    return false;
  }
  el.createFeedback.hidden = true;
  return true;
}

function setCreateLoading(loading) {
  el.btnCreateSubmit.disabled = loading;
  el.createSpinner.hidden = !loading;
  el.createPlusIcon.hidden = loading;
  el.createSubmitLabel.textContent = loading ? 'Saving…' : 'Shorten';
}

async function handleCreateSubmit(e) {
  e.preventDefault();
  if (!validateClientSlugWarning()) return;

  el.createFeedback.hidden = true;
  setCreateLoading(true);

  try {
    const expiresAt = resolveExpiryIso(el.inputExpiryPreset.value, el.inputExpiryCustom.value);
    const payload = {
      url: el.inputUrl.value.trim(),
      slug: el.inputSlug.value.trim() || undefined,
      note: el.inputNote.value.trim() || undefined,
      expiresAt,
    };

    const created = await apiFetch('/api/links', {
      method: 'POST',
      body: JSON.stringify(payload),
    });

    state.justCreatedSlug = created.slug;
    state.links = [created, ...state.links.filter((l) => l.slug !== created.slug)];
    state.currentPage = 1;
    renderTable();

    el.inputUrl.value = '';
    el.inputSlug.value = '';
    el.inputNote.value = '';
    el.noteCharCount.hidden = true;
    el.inputExpiryPreset.value = 'never';
    el.inputExpiryCustom.value = '';
    el.inputExpiryCustom.hidden = true;

    const shortUrl = buildCopyUrl(created.slug);
    await copyText(shortUrl).catch(() => {});
    showToast(`Created & copied ${shortUrl}`);
  } catch (err) {
    el.createFeedback.textContent = err.message;
    el.createFeedback.hidden = false;
  } finally {
    setCreateLoading(false);
  }
}

async function openEditModal(item) {
  state.editingSlug = item.slug;
  el.editFeedback.hidden = true;
  el.editSlugDisplay.textContent = `/${item.slug}`;
  el.editUrl.value = item.url;
  el.editNote.value = item.note || '';
  el.editNoteCount.textContent = `${(item.note || '').length}/200`;
  el.editCurrentExpiry.textContent = item.expiresAt
    ? `Currently expires ${formatHumanDateTime(item.expiresAt)} (${formatCountdownLabel(item.expiresAt)})`
    : 'Currently permanent (never expires)';
  el.editExpiryPreset.value = 'keep';
  el.editExpiryCustom.value = '';
  el.editExpiryCustom.hidden = true;
  el.modalEdit.hidden = false;

  if (item.truncated) {
    el.btnEditSave.disabled = true;
    try {
      const full = await apiFetch(`/api/links/${encodeURIComponent(item.slug)}`);
      el.editUrl.value = full.url;
      el.editNote.value = full.note || '';
      el.editNoteCount.textContent = `${(full.note || '').length}/200`;
    } catch (err) {
      el.editFeedback.textContent = err.message;
      el.editFeedback.hidden = false;
    } finally {
      el.btnEditSave.disabled = false;
    }
  }
  el.editUrl.focus();
}

async function handleEditSubmit(e) {
  e.preventDefault();
  if (!state.editingSlug) return;

  el.editFeedback.hidden = true;
  el.btnEditSave.disabled = true;
  el.editSpinner.hidden = false;

  try {
    const payload = {
      url: el.editUrl.value.trim(),
      note: el.editNote.value.trim(),
    };

    if (el.editExpiryPreset.value !== 'keep') {
      payload.expiresAt = resolveExpiryIso(el.editExpiryPreset.value, el.editExpiryCustom.value);
    }

    const updated = await apiFetch(`/api/links/${encodeURIComponent(state.editingSlug)}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    });

    state.justCreatedSlug = updated.slug;
    state.links = state.links.map((l) => (l.slug === updated.slug ? updated : l));
    el.modalEdit.hidden = true;
    state.editingSlug = null;
    renderTable();
    showToast(`Saved changes to /${updated.slug}`);
  } catch (err) {
    el.editFeedback.textContent = err.message;
    el.editFeedback.hidden = false;
  } finally {
    el.btnEditSave.disabled = false;
    el.editSpinner.hidden = true;
  }
}

function openDeleteModal(item) {
  state.deletingSlug = item.slug;
  el.deleteSlugLabel.textContent = `/${item.slug}`;
  el.deleteUrlPreview.textContent = item.url;
  el.modalDelete.hidden = false;
}

async function handleConfirmDelete() {
  if (!state.deletingSlug) return;
  const slug = state.deletingSlug;
  el.btnDeleteConfirm.disabled = true;
  el.deleteSpinner.hidden = false;

  try {
    await apiFetch(`/api/links/${encodeURIComponent(slug)}`, { method: 'DELETE' });
    state.links = state.links.filter((l) => l.slug !== slug);
    el.modalDelete.hidden = true;
    state.deletingSlug = null;
    renderTable();
    showToast(`Deleted /${slug}`);
  } catch (err) {
    showToast(err.message || 'Delete failed');
  } finally {
    el.btnDeleteConfirm.disabled = false;
    el.deleteSpinner.hidden = true;
  }
}

/* ==========================================================================
   Lossless Export JSON & Sequential Quota-Warned Import JSON
   ========================================================================== */
async function handleExportJson() {
  el.btnExport.disabled = true;
  try {
    const resolved = [];
    for (const item of state.links) {
      if (item.truncated) {
        const full = await apiFetch(`/api/links/${encodeURIComponent(item.slug)}`);
        resolved.push({
          v: 1,
          slug: full.slug,
          url: full.url,
          note: full.note || '',
          createdAt: full.createdAt,
          updatedAt: full.updatedAt,
          expiresAt: full.expiresAt || null,
        });
      } else {
        resolved.push({
          v: 1,
          slug: item.slug,
          url: item.url,
          note: item.note || '',
          createdAt: item.createdAt,
          updatedAt: item.updatedAt,
          expiresAt: item.expiresAt || null,
        });
      }
    }

    const backup = {
      app: 'shortflare',
      v: 1,
      exportedAt: new Date().toISOString(),
      count: resolved.length,
      links: resolved,
    };

    const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' });
    const blobUrl = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const day = new Date().toISOString().slice(0, 10);
    a.href = blobUrl;
    a.download = `shortflare-backup-${day}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(blobUrl);

    showToast(`Exported ${resolved.length} links`);
  } catch (err) {
    showToast(err.message || 'Export failed');
  } finally {
    el.btnExport.disabled = false;
  }
}

function openImportModal() {
  state.importQueue = [];
  state.importAborted = false;
  state.importRunning = false;
  el.inputImportFile.value = '';
  el.importWarningBox.hidden = true;
  el.importProgressWrap.hidden = true;
  el.importFeedback.hidden = true;
  el.btnImportStart.disabled = true;
  el.btnImportCancel.textContent = 'Close';
  el.modalImport.hidden = false;
}

async function handleImportFileSelected() {
  el.importFeedback.hidden = true;
  el.importWarningBox.hidden = true;
  el.btnImportStart.disabled = true;
  state.importQueue = [];

  const file = el.inputImportFile.files?.[0];
  if (!file) return;

  try {
    const text = await file.text();
    const parsed = JSON.parse(text);
    const list = Array.isArray(parsed) ? parsed : parsed?.links;
    if (!Array.isArray(list) || list.length === 0) {
      throw new Error('Backup file must contain a non-empty "links" array.');
    }

    const validItems = list.filter((x) => x && typeof x.slug === 'string' && typeof x.url === 'string');
    if (validItems.length === 0) {
      throw new Error('No valid { slug, url } items found in file.');
    }

    state.importQueue = validItems;
    el.importWarningTitle.textContent = `${validItems.length} links ready`;
    el.importWarningDesc.textContent = `Importing uses ${validItems.length} of your 1,000 daily KV writes. Existing slugs with the same name will be updated.`;
    el.importWarningBox.hidden = false;
    el.btnImportStart.disabled = false;
  } catch (err) {
    el.importFeedback.textContent = err.message || 'Invalid JSON file.';
    el.importFeedback.hidden = false;
  }
}

async function runSequentialImport() {
  if (state.importQueue.length === 0 || state.importRunning) return;
  state.importRunning = true;
  state.importAborted = false;
  el.btnImportStart.disabled = true;
  el.inputImportFile.disabled = true;
  el.btnImportCancel.textContent = 'Cancel import';
  el.importFeedback.hidden = true;

  const total = state.importQueue.length;
  el.importProgress.max = total;
  el.importProgress.value = 0;
  el.importProgressText.textContent = `0 / ${total}`;
  el.importProgressWrap.hidden = false;

  let succeeded = 0;
  let failed = 0;

  for (let i = 0; i < total; i++) {
    if (state.importAborted) break;
    const entry = state.importQueue[i];

    let expiresAt = null;
    if (entry.expiresAt && Date.parse(entry.expiresAt) >= Date.now() + 65_000) {
      expiresAt = entry.expiresAt;
    }

    try {
      const saved = await apiFetch('/api/links?upsert=1', {
        method: 'POST',
        body: JSON.stringify({
          slug: entry.slug,
          url: entry.url,
          note: entry.note || '',
          expiresAt,
        }),
      });
      state.links = [saved, ...state.links.filter((l) => l.slug !== saved.slug)];
      succeeded += 1;
    } catch {
      failed += 1;
    }

    el.importProgress.value = i + 1;
    el.importProgressText.textContent = `${i + 1} / ${total}`;
  }

  state.importRunning = false;
  el.inputImportFile.disabled = false;
  el.btnImportCancel.textContent = 'Done';
  renderTable();

  const summary = state.importAborted
    ? `Stopped: ${succeeded} imported, ${failed} failed.`
    : `Imported ${succeeded} links${failed ? ` (${failed} skipped)` : ''}.`;

  showToast(summary);
  if (failed > 0 || state.importAborted) {
    el.importFeedback.textContent = summary;
    el.importFeedback.hidden = false;
  } else {
    el.modalImport.hidden = true;
  }
}

/* ==========================================================================
   Info Popovers, Settings Modal & Keyboard Shortcuts
   ========================================================================== */
function closeAllInfoPopovers() {
  for (const trigger of document.querySelectorAll('.info-trigger')) {
    trigger.setAttribute('aria-expanded', 'false');
    const targetId = trigger.getAttribute('data-info-target');
    const pop = targetId ? document.getElementById(targetId) : null;
    if (pop) pop.hidden = true;
  }
}

function closeAllHostMenus() {
  for (const btn of document.querySelectorAll('.copy-caret-btn')) {
    btn.setAttribute('aria-expanded', 'false');
  }
  for (const menu of document.querySelectorAll('.host-menu')) {
    menu.hidden = true;
  }
}

function formatAuthModeLabel(mode) {
  if (mode === 'cf-access') return 'Cloudflare Access';
  if (mode === 'admin-secret') return 'Admin Secret';
  if (mode === 'local-dev') return 'Local Dev';
  return mode || 'Not set';
}

function openSettingsModal() {
  el.setUser.textContent = state.config.user || 'Not set';
  el.setAuthMode.textContent = formatAuthModeLabel(state.config.authMode);
  el.setPublicHost.textContent = state.config.publicHost || 'Not set';
  el.setAliases.textContent = (state.config.publicHostAliases || []).join(', ') || 'None';
  el.setAdminHost.textContent = state.config.adminHost || 'Not set';
  el.setFallback.textContent = state.config.fallbackUrl || 'None';
  el.modalSettings.hidden = false;
}

function closeAllModals() {
  if (state.importRunning) return;
  el.modalEdit.hidden = true;
  el.modalDelete.hidden = true;
  el.modalImport.hidden = true;
  el.modalSettings.hidden = true;
}

function isTypingContext(target) {
  if (!target) return false;
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
}

/* ==========================================================================
   Event Wiring
   ========================================================================== */
function bindEvents() {
  el.btnTheme.addEventListener('click', toggleTheme);
  el.btnLogout.addEventListener('click', handleLogout);
  el.loginForm.addEventListener('submit', handleLoginSubmit);
  el.btnToggleSecret.addEventListener('click', () => {
    const nextType = el.inputLoginSecret.type === 'password' ? 'text' : 'password';
    el.inputLoginSecret.type = nextType;
  });
  el.btnRefresh.addEventListener('click', () => loadInitialData(true));
  el.btnExport.addEventListener('click', handleExportJson);
  el.btnImportOpen.addEventListener('click', openImportModal);
  el.btnSettingsOpen.addEventListener('click', openSettingsModal);
  el.btnSessionReload.addEventListener('click', () => window.location.reload());

  // Interactive (i) info buttons
  for (const trigger of document.querySelectorAll('.info-trigger')) {
    trigger.addEventListener('click', (e) => {
      e.stopPropagation();
      const targetId = trigger.getAttribute('data-info-target');
      const pop = targetId ? document.getElementById(targetId) : null;
      if (!pop) return;
      const wasOpen = !pop.hidden;
      closeAllInfoPopovers();
      if (!wasOpen) {
        pop.hidden = false;
        trigger.setAttribute('aria-expanded', 'true');
      }
    });
  }

  document.addEventListener('click', (e) => {
    if (!e.target.closest('.info-wrap')) {
      closeAllInfoPopovers();
    }
    if (!e.target.closest('.copy-split')) {
      closeAllHostMenus();
    }
  });

  // Live Note character counters
  el.inputNote.addEventListener('input', () => {
    const len = el.inputNote.value.length;
    el.noteCharCount.hidden = len === 0;
    el.noteCharCount.textContent = `${len}/200`;
  });

  el.editNote.addEventListener('input', () => {
    el.editNoteCount.textContent = `${el.editNote.value.length}/200`;
  });

  el.btnRandomSlug.addEventListener('click', () => {
    let slug = generateClientSlug(6);
    while (state.links.some((l) => l.slug === slug)) {
      slug = generateClientSlug(6);
    }
    el.inputSlug.value = slug;
    validateClientSlugWarning();
  });

  el.inputSlug.addEventListener('input', validateClientSlugWarning);

  el.btnToggleOptions.addEventListener('click', () => {
    const nextHidden = !el.createExtraRow.hidden;
    el.createExtraRow.hidden = nextHidden;
    el.btnToggleOptions.setAttribute('aria-expanded', String(!nextHidden));
    if (nextHidden) closeAllInfoPopovers();
  });

  el.inputExpiryPreset.addEventListener('change', () => {
    el.inputExpiryCustom.hidden = el.inputExpiryPreset.value !== 'custom';
  });

  el.editExpiryPreset.addEventListener('change', () => {
    el.editExpiryCustom.hidden = el.editExpiryPreset.value !== 'custom';
  });

  el.createForm.addEventListener('submit', handleCreateSubmit);
  el.editForm.addEventListener('submit', handleEditSubmit);
  el.btnDeleteConfirm.addEventListener('click', handleConfirmDelete);

  el.inputImportFile.addEventListener('change', handleImportFileSelected);
  el.btnImportStart.addEventListener('click', runSequentialImport);
  el.btnImportCancel.addEventListener('click', () => {
    if (state.importRunning) {
      state.importAborted = true;
    } else {
      el.modalImport.hidden = true;
    }
  });

  el.selectPageSize.addEventListener('change', () => {
    state.pageSize = Number(el.selectPageSize.value);
    state.currentPage = 1;
    renderTable();
  });

  el.inputSearch.addEventListener('input', () => {
    state.search = el.inputSearch.value;
    state.currentPage = 1;
    renderTable();
  });

  for (const chip of el.filterChips) {
    chip.addEventListener('click', () => {
      for (const c of el.filterChips) c.classList.remove('is-active');
      chip.classList.add('is-active');
      state.statusFilter = chip.getAttribute('data-filter') || 'all';
      state.currentPage = 1;
      renderTable();
    });
  }

  for (const sortBtn of el.sortButtons) {
    sortBtn.addEventListener('click', () => {
      const col = sortBtn.getAttribute('data-sort');
      if (!col) return;
      if (state.sortBy === col) {
        state.sortDir = state.sortDir === 'asc' ? 'desc' : 'asc';
      } else {
        state.sortBy = col;
        state.sortDir = col === 'createdAt' ? 'desc' : 'asc';
      }
      for (const b of el.sortButtons) b.classList.remove('is-sorted');
      sortBtn.classList.add('is-sorted');
      renderTable();
    });
  }

  for (const closeBtn of document.querySelectorAll('[data-close-modal]')) {
    closeBtn.addEventListener('click', () => {
      const id = closeBtn.getAttribute('data-close-modal');
      const modal = id ? document.getElementById(id) : null;
      if (modal) modal.hidden = true;
    });
  }

  for (const backdrop of [el.modalEdit, el.modalDelete, el.modalImport, el.modalSettings]) {
    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop && !state.importRunning) {
        backdrop.hidden = true;
      }
    });
  }

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      closeAllInfoPopovers();
      closeAllHostMenus();
      const anyModalOpen = !el.modalEdit.hidden || !el.modalDelete.hidden || !el.modalImport.hidden || !el.modalSettings.hidden;
      if (anyModalOpen) {
        closeAllModals();
        return;
      }
      if (document.activeElement === el.inputSearch && el.inputSearch.value) {
        el.inputSearch.value = '';
        state.search = '';
        renderTable();
      }
      return;
    }

    if (isTypingContext(e.target) || e.metaKey || e.ctrlKey || e.altKey || el.appShell.hidden) return;

    if (e.key === '/') {
      e.preventDefault();
      el.inputSearch.focus();
    } else if (e.key === 'n' || e.key === 'N') {
      e.preventDefault();
      el.inputUrl.focus();
    }
  });

  // Update countdown labels every 30s in browser memory (0 KV calls)
  setInterval(() => {
    if (state.links.some((l) => l.expiresAt)) {
      renderTable();
    }
  }, 30_000);
}

initTheme();
bindEvents();
bootApp();
