const ICON_KINDS = new Set([
  'file', 'pdf', 'word', 'excel', 'ppt', 'image', 'video', 'audio', 'archive', 'code', 'text',
  'arrow-right', 'arrow-left', 'arrow-up-right', 'arrow-up', 'chevron-right',
  'lock', 'unlock', 'search', 'upload', 'download', 'eye', 'trash', 'share', 'link',
  'copy', 'check', 'x', 'plus', 'expand', 'collapse', 'external', 'calendar', 'tag', 'cloud',
  'folder', 'clock', 'menu', 'refresh',
]);

const state = {
  files: [],
  filtered: [],
  category: 'all',
  query: '',
  admin: false,
  loading: false,
  shareFile: null,
  previewFile: null,
  previewCleanup: null,
  previewReturnFile: null,
  quickFile: null,
  quickCleanup: null,
  viewMode: 'list',
  recentKeys: [],
  maxUploadMB: 10240,
};

let previewModulePromise = null;
let previewRequestId = 0;
let quickRequestId = 0;
let hoverTimer = 0;
let hoverCandidate = null;
let hoverCard = null;
let hoverSuppressedUntil = 0;

const VIEW_STORAGE_KEY = 'sharing:file-view';
const RECENT_STORAGE_KEY = 'sharing:recent-files';
const SIDEBAR_STORAGE_KEY = 'sharing:sidebar';
const RECENT_LIMIT = 12;
const MULTIPART_THRESHOLD = 32 * 1024 * 1024;
const splitQuery = window.matchMedia('(min-width: 1200px)');
const sidebarQuery = window.matchMedia('(max-width: 1023px)');
const fineHoverQuery = window.matchMedia('(hover: hover) and (pointer: fine)');
const CATEGORY_TITLES = {
  all: '全部文件',
  recent: '最近使用',
  docs: '文档',
  images: '图像',
  media: '影音',
  archives: '压缩包',
  code: '代码',
  others: '其他',
};

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (ch) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch] || ch
  ));
}

function formatBytes(bytes) {
  const value = Number(bytes);
  if (!Number.isFinite(value) || value <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const index = Math.min(Math.floor(Math.log(value) / Math.log(1024)), units.length - 1);
  const size = value / 1024 ** index;
  return `${size >= 10 || index === 0 ? size.toFixed(0) : size.toFixed(1)} ${units[index]}`;
}

function formatDate(iso) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}.${m}.${d}`;
}

function iconTag(kind, className = 'icon') {
  const safeKind = ICON_KINDS.has(kind) ? kind : 'file';
  return `<svg class="${className}" aria-hidden="true"><use href="/assets/icons.svg?v=16#i-${safeKind}"></use></svg>`;
}

function iconButton(action, file, label, icon, extra = '') {
  return `<button type="button" class="row-action ${extra}" data-action="${action}" data-key="${escapeHtml(file.key)}" aria-label="${escapeHtml(label)}" title="${escapeHtml(label)}">${iconTag(icon)}</button>`;
}

function filePath(file, kind) {
  return `/${kind}/${file.key.split('/').map(encodeURIComponent).join('/')}`;
}

function downloadAnchor(file, className = 'row-action') {
  return `<a class="${className}" data-action="download" data-key="${escapeHtml(file.key)}" href="${escapeHtml(filePath(file, 'download'))}" aria-label="下载 ${escapeHtml(file.name)}" title="下载 ${escapeHtml(file.name)}">${iconTag('download', 'icon')}</a>`;
}

function readStorage(key) {
  try { return window.localStorage.getItem(key); } catch { return null; }
}

function writeStorage(key, value) {
  try { window.localStorage.setItem(key, value); } catch { /* storage may be unavailable */ }
}

function isSplitLayout() {
  return splitQuery.matches;
}

function syncViewSwitch() {
  $$('.view-toggle').forEach((button) => {
    const active = button.dataset.view === state.viewMode;
    button.classList.toggle('is-active', active);
    button.setAttribute('aria-pressed', active ? 'true' : 'false');
  });
}

function initWorkspaceState() {
  state.viewMode = readStorage(VIEW_STORAGE_KEY) === 'grid' ? 'grid' : 'list';
  try {
    const stored = JSON.parse(readStorage(RECENT_STORAGE_KEY) || '[]');
    state.recentKeys = Array.isArray(stored) ? stored.filter((key) => typeof key === 'string').slice(0, RECENT_LIMIT) : [];
  } catch {
    state.recentKeys = [];
  }
  syncViewSwitch();
}

function rememberFile(file) {
  if (!file || !file.key) return;
  const next = [file.key, ...state.recentKeys.filter((key) => key !== file.key)].slice(0, RECENT_LIMIT);
  if (next.length === state.recentKeys.length && next.every((key, index) => key === state.recentKeys[index])) return;
  state.recentKeys = next;
  writeStorage(RECENT_STORAGE_KEY, JSON.stringify(next));
  updateNavCounts();
}

function pruneRecentKeys() {
  const existing = new Set(state.files.map((file) => file.key));
  const next = state.recentKeys.filter((key) => existing.has(key));
  if (next.length === state.recentKeys.length) return;
  state.recentKeys = next;
  writeStorage(RECENT_STORAGE_KEY, JSON.stringify(next));
}

function updateNavCounts(options = {}) {
  const buttons = $$('#categoryFilters .filter');
  if (!buttons.length) return;
  if (options.reset) {
    for (const button of buttons) {
      const count = button.querySelector('.console-nav-count');
      if (count) count.textContent = '—';
    }
    return;
  }
  const counts = { all: state.files.length, recent: 0, docs: 0, images: 0, media: 0, archives: 0, code: 0, others: 0 };
  const existing = new Set(state.files.map((file) => file.key));
  counts.recent = state.recentKeys.filter((key) => existing.has(key)).length;
  for (const file of state.files) {
    if (Object.prototype.hasOwnProperty.call(counts, file.category) && file.category !== 'all' && file.category !== 'recent') {
      counts[file.category] += 1;
    }
  }
  for (const button of buttons) {
    const count = button.querySelector('.console-nav-count');
    if (count) count.textContent = String(counts[button.dataset.category] ?? 0);
  }
}

function syncWorkspaceTitle() {
  const title = CATEGORY_TITLES[state.category] || CATEGORY_TITLES.all;
  const heading = $('#workspaceTitle');
  if (heading && heading.textContent !== title) heading.textContent = title;
}

function openSidebar() {
  if (!sidebarQuery.matches) return;
  document.body.classList.add('is-nav-open');
  $('#sidebarToggle')?.setAttribute('aria-expanded', 'true');
  const backdrop = $('#sidebarBackdrop');
  if (backdrop) backdrop.hidden = false;
  const main = $('.console-main');
  if (main) main.inert = true;
  const sidebar = $('#consoleSidebar');
  if (sidebar) void sidebar.offsetWidth;
  $('#sidebarCloseBtn')?.focus();
}

function closeSidebar(options = {}) {
  if (!document.body.classList.contains('is-nav-open')) return;
  document.body.classList.remove('is-nav-open');
  $('#sidebarToggle')?.setAttribute('aria-expanded', 'false');
  const backdrop = $('#sidebarBackdrop');
  if (backdrop) backdrop.hidden = true;
  const main = $('.console-main');
  if (main) main.inert = false;
  if (options.restoreFocus !== false) $('#sidebarToggle')?.focus();
}

function syncSidebarToggle() {
  const button = $('#sidebarCollapseBtn');
  if (!button) return;
  const expanded = document.documentElement.classList.contains('is-sidebar-expanded');
  button.setAttribute('aria-expanded', expanded ? 'true' : 'false');
  const label = expanded ? '收起侧栏' : '展开侧栏';
  button.setAttribute('aria-label', label);
  button.setAttribute('title', label);
}

function setSidebarExpanded(expanded, options = {}) {
  document.documentElement.classList.toggle('is-sidebar-expanded', expanded);
  if (options.persist !== false) writeStorage(SIDEBAR_STORAGE_KEY, expanded ? 'expanded' : 'collapsed');
  syncSidebarToggle();
  cancelHover();
}

function initSidebarState() {
  const stored = readStorage(SIDEBAR_STORAGE_KEY);
  if (stored === 'expanded') document.documentElement.classList.add('is-sidebar-expanded');
  else if (stored === 'collapsed') document.documentElement.classList.remove('is-sidebar-expanded');
  syncSidebarToggle();
}

class ApiError extends Error {
  constructor(message, status = 0, payload = null) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.payload = payload;
  }
}

async function apiJson(url, options = {}) {
  let response;
  const preloaded = url === '/api/files' && !options.method ? window.__sharingFilesPromise : null;
  if (preloaded) {
    window.__sharingFilesPromise = null;
    const result = await preloaded;
    if (result && result.error) throw result.error;
    response = result && result.response ? result.response : await fetch(url, { credentials: 'same-origin', ...options });
  } else {
    response = await fetch(url, { credentials: 'same-origin', ...options });
  }
  let payload = null;
  try { payload = await response.json(); } catch { /* ignore */ }
  if (response.status === 401) {
    setAdminState(false);
    openLoginDialog();
    throw new ApiError((payload && payload.message) || '请先登录管理员账号。', 401, payload);
  }
  if (!response.ok || (payload && payload.ok === false)) {
    throw new ApiError((payload && payload.message) || `请求失败（HTTP ${response.status}）`, response.status, payload);
  }
  return payload || {};
}

function toast(message, tone = 'info', timeout = 3200) {
  const stack = $('#toastStack');
  if (!stack) return;
  const node = document.createElement('div');
  node.className = `toast${tone === 'error' ? ' is-error' : tone === 'success' ? ' is-success' : ''}`;
  node.textContent = message;
  stack.appendChild(node);
  window.setTimeout(() => {
    node.style.opacity = '0';
    node.style.transition = 'opacity 0.25s';
    window.setTimeout(() => node.remove(), 280);
  }, timeout);
}

function setAdminState(admin) {
  state.admin = Boolean(admin);
  const panel = $('#adminPanel');
  if (panel) panel.hidden = !state.admin;
  const toggle = $('#adminToggle');
  if (toggle) {
    toggle.setAttribute('aria-label', state.admin ? '已登录，前往上传区' : '管理员登录');
    toggle.title = state.admin ? '管理' : '管理员登录';
    const use = toggle.querySelector('use');
    if (use) use.setAttribute('href', state.admin ? '/assets/icons.svg?v=16#i-unlock' : '/assets/icons.svg?v=16#i-lock');
  }
  const hint = $('#libraryHint');
  if (hint) hint.textContent = state.admin ? '已登录：可上传、分享或删除文件' : '点击文件预览，图标可下载';
  syncDriveNote();
}

function syncDriveNote() {
  const note = $('#drivePanelNote');
  if (!note) return;
  note.textContent = state.admin
    ? '已登录，可以上传、分享或删除文件。'
    : `登录后可以上传、分享或删除文件；单个文件最大 ${formatBytes(state.maxUploadMB * 1024 * 1024)}。`;
}

function openLoginDialog() {
  const dialog = $('#loginDialog');
  if (!dialog || dialog.open) return;
  const error = $('#loginError');
  if (error) { error.hidden = true; error.textContent = ''; }
  const input = $('#adminPassword');
  if (input) input.value = '';
  dialog.showModal();
  window.setTimeout(() => input?.focus(), 30);
}

function closeDialog(dialog) {
  if (dialog && dialog.open) dialog.close();
}

function describeFile(file) {
  return `${file.categoryLabel || '文件'} · ${formatBytes(file.size)} · ${formatDate(file.uploadedAt)}`;
}

/* -------------------------------------------------------------------------
   File list
   ------------------------------------------------------------------------- */

function skeletonMarkup() {
  return Array.from({ length: 4 }).map(() => `
    <div class="skeleton-row" aria-hidden="true">
      <span class="skeleton is-round"></span>
      <span class="skeleton is-name"></span>
      <span class="skeleton is-actions"></span>
    </div>
  `).join('');
}

function showEmptyState(title, text) {
  const box = $('#emptyState');
  if (!box) return;
  box.hidden = false;
  const titleEl = box.querySelector('.empty-title');
  const textEl = $('#emptyText');
  if (titleEl) titleEl.textContent = title;
  if (textEl) textEl.textContent = text;
}

function hideEmptyState() {
  const box = $('#emptyState');
  if (box) box.hidden = true;
}

function updateCounts() {
  const count = $('#fileCount');
  if (!count) return;
  const total = state.files.length;
  const totalBytes = state.files.reduce((sum, file) => sum + (Number(file.size) || 0), 0);
  if (state.loading) {
    count.textContent = '正在加载…';
    return;
  }
  if (state.category === 'all' && !state.query.trim()) {
    count.textContent = total > 0 ? `共 ${total} 个文件 · ${formatBytes(totalBytes)}` : '还没有文件';
  } else {
    count.textContent = `找到 ${state.filtered.length} 个 / 共 ${total} 个`;
  }
}

function updateDriveOverview(options = {}) {
  const count = $('#driveFileCount');
  const size = $('#driveFileSize');
  const updated = $('#driveFileUpdated');
  if (!count || !size || !updated) return;
  if (options.error) {
    count.textContent = '—';
    size.textContent = '—';
    updated.textContent = '—';
    return;
  }
  const total = state.files.length;
  const totalBytes = state.files.reduce((sum, file) => sum + (Number(file.size) || 0), 0);
  let latest = '';
  for (const file of state.files) {
    if (file.uploadedAt && (!latest || file.uploadedAt > latest)) latest = file.uploadedAt;
  }
  count.textContent = String(total);
  size.textContent = total > 0 ? formatBytes(totalBytes) : '0 B';
  updated.textContent = latest ? formatDate(latest) : '—';
}

function announce(message) {
  const status = $('#workspaceStatus');
  if (!status) return;
  status.textContent = '';
  window.setTimeout(() => { status.textContent = message; }, 20);
}

function syncWorkspace(options = {}) {
  const workspace = $('#fileWorkspace');
  if (!workspace) return;
  const loading = options.loading !== undefined ? options.loading : state.loading;
  const count = options.count !== undefined ? options.count : state.filtered.length;
  const previewing = Boolean(state.quickFile);
  workspace.classList.toggle('is-previewing', previewing);
  workspace.classList.toggle('is-empty', !previewing && !loading && count === 0);
  const panel = $('#quickView');
  if (panel) panel.hidden = !previewing;
}

function setSelectedFile(key) {
  $$('#fileList .file-row, #fileList .file-card').forEach((el) => {
    el.classList.toggle('is-selected', Boolean(key) && el.dataset.key === key);
  });
}

function adminActionsFor(file) {
  return state.admin
    ? `${iconButton('share', file, `分享 ${file.name}`, 'share', 'is-share')}${iconButton('delete', file, `删除 ${file.name}`, 'trash', 'is-danger')}`
    : '';
}

function fileCoverMarkup(file) {
  const ext = String(file.ext || '').toUpperCase();
  const badge = ext ? `<span class="file-cover-ext">${escapeHtml(ext)}</span>` : '';
  const imageSrc = file.thumb || (file.kind === 'image' ? filePath(file, 'preview') : '');
  if (imageSrc) {
    return `<img class="file-cover-img" src="${escapeHtml(imageSrc)}" alt="" loading="lazy" decoding="async" data-ext="${escapeHtml(ext)}" data-kind="${escapeHtml(file.kind || 'file')}">${badge}`;
  }
  return `<span class="file-cover-glyph">${iconTag(file.kind || 'file')}</span>${badge}`;
}

function handleCoverImageError(event) {
  const img = event.target;
  if (!(img instanceof HTMLImageElement) || !img.classList.contains('file-cover-img')) return;
  const holder = img.closest('.file-cover');
  if (!holder || holder.dataset.coverFallback === '1') return;
  holder.dataset.coverFallback = '1';
  const ext = img.dataset.ext || '';
  const kind = img.dataset.kind || 'file';
  holder.innerHTML = `<span class="file-cover-glyph">${iconTag(kind)}</span>${ext ? `<span class="file-cover-ext">${escapeHtml(ext)}</span>` : ''}`;
}

function fileRowMarkup(file) {
  const previewable = Boolean(file.previewable);
  const nameAction = previewable ? 'preview' : 'download';
  const adminActions = adminActionsFor(file);
  const previewAction = previewable ? iconButton('preview', file, `预览 ${file.name}`, 'eye') : '';
  const selected = state.quickFile?.key === file.key ? ' is-selected' : '';
  return `
    <div class="file-row${selected}" role="listitem" data-key="${escapeHtml(file.key)}">
      <span class="file-icon" data-kind="${escapeHtml(file.kind || 'file')}">${iconTag(file.kind || 'file')}</span>
      <div class="file-main">
        <button type="button" class="file-name" data-action="${nameAction}" data-key="${escapeHtml(file.key)}" title="${previewable ? '点击预览' : '点击下载'}">${escapeHtml(file.name)}</button>
        <div class="file-sub">
          <span class="file-category">${escapeHtml(file.categoryLabel || '其他')}</span>
          <span class="file-meta">${formatBytes(file.size)} · ${formatDate(file.uploadedAt)}</span>
        </div>
      </div>
      <div class="file-actions">
        ${previewAction}
        ${downloadAnchor(file)}
        ${adminActions}
      </div>
    </div>
  `;
}

function fileCardMarkup(file) {
  const previewable = Boolean(file.previewable);
  const nameAction = previewable ? 'preview' : 'download';
  const adminActions = adminActionsFor(file);
  const selected = state.quickFile?.key === file.key ? ' is-selected' : '';
  return `
    <article class="file-card${selected}" role="listitem" data-key="${escapeHtml(file.key)}">
      <button type="button" class="file-card-main" data-action="${nameAction}" data-key="${escapeHtml(file.key)}" title="${previewable ? '点击预览' : '点击下载'}">
        <span class="sr-only">${previewable ? '预览 ' : '下载 '}</span>
        <span class="file-card-cover file-cover" data-kind="${escapeHtml(file.kind || 'file')}" aria-hidden="true">${fileCoverMarkup(file)}</span>
        <span class="file-card-text">
          <span class="file-card-name">${escapeHtml(file.name)}</span>
          <span class="file-card-meta">${escapeHtml(file.categoryLabel || '其他')} · ${formatBytes(file.size)} · ${formatDate(file.uploadedAt)}</span>
        </span>
      </button>
      <div class="file-card-actions">
        ${downloadAnchor(file)}
        ${adminActions}
      </div>
    </article>
  `;
}

function renderSkeleton() {
  const list = $('#fileList');
  if (!list) return;
  cancelHover();
  state.loading = true;
  list.setAttribute('aria-busy', 'true');
  list.classList.remove('is-grid');
  list.innerHTML = skeletonMarkup();
  hideEmptyState();
  updateCounts();
  syncWorkspace({ loading: true, count: 0 });
}

function renderFileList(files) {
  const list = $('#fileList');
  if (!list) return;
  cancelHover();
  hoverSuppressedUntil = performance.now() + 400;
  state.loading = false;
  list.setAttribute('aria-busy', 'false');
  updateCounts();
  list.classList.toggle('is-grid', state.viewMode === 'grid');
  syncViewSwitch();

  if (files.length === 0) {
    list.innerHTML = '';
    list.classList.remove('is-grid');
    setSelectedFile(null);
    if (state.files.length === 0) {
      showEmptyState('暂无文件', '还没有上传文件。');
    } else if (state.category === 'recent') {
      showEmptyState('暂无最近记录', '打开或下载过的文件会出现在这里。');
    } else {
      showEmptyState('没有找到匹配的文件', '换个关键词，或切换类别试试。');
    }
    syncWorkspace({ loading: false, count: 0 });
    return;
  }

  hideEmptyState();
  list.innerHTML = files
    .map((file) => (state.viewMode === 'grid' ? fileCardMarkup(file) : fileRowMarkup(file)))
    .join('');
  setSelectedFile(state.quickFile?.key || null);
  syncWorkspace({ loading: false, count: files.length });
}

function setViewMode(mode) {
  const next = mode === 'grid' ? 'grid' : 'list';
  if (state.viewMode === next) return;
  const pane = $('#filePane');
  const scroll = pane ? pane.scrollTop : 0;
  state.viewMode = next;
  writeStorage(VIEW_STORAGE_KEY, next);
  syncViewSwitch();
  cancelHover();
  if (!state.loading) {
    renderFileList(state.filtered);
    if (pane) pane.scrollTop = scroll;
  }
  announce(next === 'grid' ? '已切换到网格视图' : '已切换到列表视图');
}

function applyFilters() {
  const query = state.query.trim().toLowerCase();
  const recent = new Set(state.recentKeys);
  state.filtered = state.files.filter((file) => {
    if (state.category === 'recent') {
      if (!recent.has(file.key)) return false;
    } else if (state.category !== 'all' && file.category !== state.category) {
      return false;
    }
    if (!query) return true;
    const haystack = [
      file.name, file.categoryLabel, file.kind, file.ext,
      formatDate(file.uploadedAt), formatBytes(file.size),
    ].join(' ').toLowerCase();
    return haystack.includes(query);
  });
  if (state.category === 'recent') {
    const order = new Map(state.recentKeys.map((key, index) => [key, index]));
    state.filtered.sort((a, b) => (order.get(a.key) ?? RECENT_LIMIT) - (order.get(b.key) ?? RECENT_LIMIT));
  }
  $$('.filter').forEach((button) => {
    const active = button.dataset.category === state.category;
    button.classList.toggle('is-active', active);
    button.setAttribute('aria-pressed', active ? 'true' : 'false');
  });
  syncWorkspaceTitle();
  renderFileList(state.filtered);
  const pane = $('#filePane');
  if (pane) pane.scrollTop = 0;
}

function setCategory(category, options = {}) {
  state.category = category || 'all';
  applyFilters();
  if (options.scroll) {
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    window.scrollTo({ top: 0, behavior: reduced ? 'auto' : 'smooth' });
  }
  if (options.announce) announce(options.announce);
}

function ensureHovercard() {
  if (hoverCard) return hoverCard;
  hoverCard = document.createElement('div');
  hoverCard.className = 'file-hovercard';
  hoverCard.id = 'fileHovercard';
  hoverCard.setAttribute('role', 'tooltip');
  hoverCard.setAttribute('aria-hidden', 'true');
  hoverCard.hidden = true;
  hoverCard.innerHTML = `
    <div class="hovercard-cover file-cover" id="hovercardCover"></div>
    <div class="hovercard-body">
      <strong class="hovercard-name" id="hovercardName"></strong>
      <p class="hovercard-meta" id="hovercardMeta"></p>
      <p class="hovercard-action" id="hovercardAction"></p>
    </div>
  `;
  document.body.appendChild(hoverCard);
  return hoverCard;
}

function cancelHover() {
  window.clearTimeout(hoverTimer);
  hoverTimer = 0;
  hoverCandidate = null;
  if (hoverCard) hoverCard.hidden = true;
}

function scheduleHover(item, file, delay = 260) {
  window.clearTimeout(hoverTimer);
  hoverCandidate = item;
  hoverTimer = window.setTimeout(() => {
    hoverTimer = 0;
    if (hoverCandidate !== item || !item.isConnected) return;
    showHovercard(item, file);
  }, delay);
}

function showHovercard(item, file) {
  if (document.querySelector('dialog[open]')) return;
  const card = ensureHovercard();
  const cover = card.querySelector('#hovercardCover');
  cover.dataset.kind = file.kind || 'file';
  cover.innerHTML = fileCoverMarkup(file);
  card.querySelector('#hovercardName').textContent = file.name;
  card.querySelector('#hovercardMeta').textContent = `${file.categoryLabel || '文件'} · ${formatBytes(file.size)} · ${formatDate(file.uploadedAt)}`;
  const action = file.previewable
    ? (state.quickFile?.key === file.key ? '正在右侧预览' : (isSplitLayout() ? '点击在右侧预览' : '点击预览'))
    : '点击下载';
  card.querySelector('#hovercardAction').textContent = action;
  card.hidden = false;

  const rect = item.getBoundingClientRect();
  const cardRect = card.getBoundingClientRect();
  const margin = 12;
  let left = rect.left;
  let top = rect.bottom + 8;
  if (left + cardRect.width > window.innerWidth - margin) left = window.innerWidth - cardRect.width - margin;
  if (top + cardRect.height > window.innerHeight - margin) top = rect.top - cardRect.height - 8;
  card.style.left = `${Math.round(Math.max(margin, left))}px`;
  card.style.top = `${Math.round(Math.max(margin, top))}px`;
}

async function loadFiles() {
  renderSkeleton();
  try {
    const payload = await apiJson('/api/files');
    if (typeof payload.admin === 'boolean') setAdminState(payload.admin);
    state.files = Array.isArray(payload.files) ? payload.files : [];
    pruneRecentKeys();
    updateDriveOverview();
    updateNavCounts();
    if (state.quickFile && !state.files.some((file) => file.key === state.quickFile.key)) {
      closeQuickPreview({ restoreFocus: false });
    }
    if (state.previewFile && !state.files.some((file) => file.key === state.previewFile.key)) {
      state.previewReturnFile = null;
      closePreviewDialog();
    }
    applyFilters();
  } catch (error) {
    state.loading = false;
    state.files = [];
    state.filtered = [];
    updateDriveOverview({ error: true });
    updateNavCounts({ reset: true });
    if (state.quickFile) closeQuickPreview({ restoreFocus: false });
    if (state.previewFile) {
      state.previewReturnFile = null;
      closePreviewDialog();
    }
    const list = $('#fileList');
    if (list) {
      list.innerHTML = '';
      list.setAttribute('aria-busy', 'false');
      list.classList.remove('is-grid');
    }
    updateCounts();
    if (error instanceof ApiError && error.status === 401) {
      showEmptyState('文件暂未对访客开放', '如果你是这个站点的管理员，请点击右上角的锁登录。');
    } else {
      showEmptyState('文件暂时加载失败', '可能是网络或存储配置的问题，稍后刷新再试。');
      toast(error.message || '读取文件列表失败', 'error');
    }
    syncWorkspace({ loading: false, count: 0 });
  }
}

/* -------------------------------------------------------------------------
   Preview dialog
   ------------------------------------------------------------------------- */

function updateFullscreenUi(dialog) {
  const fullscreen = dialog.classList.contains('is-fullscreen');
  const button = $('#previewFullscreenBtn');
  if (!button) return;
  button.setAttribute('aria-label', fullscreen ? '退出全屏' : '全屏预览');
  button.title = fullscreen ? '退出全屏' : '全屏';
  const use = button.querySelector('use');
  if (use) use.setAttribute('href', fullscreen ? '/assets/icons.svg?v=16#i-collapse' : '/assets/icons.svg?v=16#i-expand');
}

function previewLoadingMarkup() {
  return '<div class="preview-loading" role="status"><span class="spinner" aria-hidden="true"></span><p>正在准备预览…</p></div>';
}

function previewLoadErrorMarkup(file) {
  return `<div class="preview-fallback">${iconTag(file?.kind || 'file')}<strong>预览组件加载失败</strong><p>请刷新页面后重试，或下载文件查看。</p></div>`;
}

function loadPreviewModule() {
  if (!previewModulePromise) {
    previewModulePromise = import('./preview.min.js?v=16').catch((error) => {
      previewModulePromise = null;
      throw error;
    });
  }
  return previewModulePromise;
}

function openPreview(file, options = {}) {
  if (!file) return;
  if (!file.previewable) {
    triggerDownload(file);
    return;
  }
  rememberFile(file);
  cancelHover();
  state.previewReturnFile = options.returnToQuick ? file : null;
  const dialog = $('#previewDialog');
  const body = $('#previewBody');
  if (!dialog || !body) return;
  state.previewFile = file;
  $('#previewTitle').textContent = file.name;
  $('#previewMeta').textContent = describeFile(file);
  const icon = $('#previewIcon');
  if (icon) {
    icon.innerHTML = iconTag(file.kind);
    icon.dataset.kind = file.kind || 'file';
  }
  const download = $('#previewDownload');
  if (download) {
    download.href = filePath(file, 'download');
    download.setAttribute('download', file.name);
  }
  dialog.classList.remove('is-fullscreen');
  updateFullscreenUi(dialog);
  if (!dialog.open) dialog.showModal();
  const requestId = ++previewRequestId;
  state.previewCleanup?.();
  state.previewCleanup = null;
  body.innerHTML = previewLoadingMarkup();
  void loadPreviewModule().then(({ renderPreview }) => {
    if (requestId !== previewRequestId || !dialog.open || state.previewFile !== file) return;
    state.previewCleanup = renderPreview({
      ext: file.ext,
      url: filePath(file, 'preview'),
      container: body,
      name: file.name,
      size: file.size,
    });
  }).catch(() => {
    if (requestId !== previewRequestId || !dialog.open) return;
    body.innerHTML = previewLoadErrorMarkup(file);
  });
  window.setTimeout(() => $('#previewCloseBtn')?.focus(), 20);
}

function closePreviewDialog() {
  const dialog = $('#previewDialog');
  if (!dialog) return;
  const body = $('#previewBody');
  if (body) body.dataset.renderToken = 'closed';
  closeDialog(dialog);
}

function openFilePreview(file) {
  if (!file) return;
  if (!file.previewable) {
    triggerDownload(file);
    return;
  }
  if (isSplitLayout()) openQuickPreview(file);
  else openPreview(file);
}

function openQuickPreview(file, options = {}) {
  if (!file) return;
  if (!file.previewable) {
    triggerDownload(file);
    return;
  }
  if (!isSplitLayout()) {
    openPreview(file);
    return;
  }
  const workspace = $('#fileWorkspace');
  const body = $('#quickViewBody');
  if (!workspace || !body) {
    openPreview(file);
    return;
  }

  cancelHover();
  hoverSuppressedUntil = performance.now() + 400;
  const requestId = ++quickRequestId;
  state.quickCleanup?.();
  state.quickCleanup = null;
  state.quickFile = file;
  state.previewReturnFile = null;
  rememberFile(file);

  $('#quickTitle').textContent = file.name;
  $('#quickMeta').textContent = describeFile(file);
  const icon = $('#quickIcon');
  if (icon) {
    icon.innerHTML = iconTag(file.kind);
    icon.dataset.kind = file.kind || 'file';
  }
  const download = $('#quickDownload');
  if (download) {
    download.href = filePath(file, 'download');
    download.setAttribute('download', file.name);
  }

  body.innerHTML = previewLoadingMarkup();
  syncWorkspace({ loading: false, count: state.filtered.length });
  setSelectedFile(file.key);
  announce(`已打开 ${file.name} 的快速预览`);

  void loadPreviewModule().then(({ renderPreview }) => {
    if (requestId !== quickRequestId || !state.quickFile || state.quickFile.key !== file.key || !isSplitLayout()) return;
    state.quickCleanup = renderPreview({
      ext: file.ext,
      url: filePath(file, 'preview'),
      container: body,
      name: file.name,
      size: file.size,
    });
  }).catch(() => {
    if (requestId !== quickRequestId || !state.quickFile || state.quickFile.key !== file.key) return;
    body.innerHTML = previewLoadErrorMarkup(file);
  });

  if (options.focus) {
    window.setTimeout(() => $('#quickCloseBtn')?.focus(), 20);
  }
}

function closeQuickPreview(options = {}) {
  const file = state.quickFile;
  hoverSuppressedUntil = performance.now() + 400;
  quickRequestId += 1;
  state.quickCleanup?.();
  state.quickCleanup = null;
  state.quickFile = null;
  state.previewReturnFile = null;
  const body = $('#quickViewBody');
  if (body) {
    body.dataset.renderToken = 'closed';
    body.replaceChildren();
  }
  cancelHover();
  setSelectedFile(null);
  syncWorkspace({ loading: false, count: state.filtered.length });
  if (!file) return;
  announce('已关闭快速预览');
  if (options.restoreFocus !== false) {
    const target = $$('#fileList .file-name, #fileList .file-card-main').find((element) => element.dataset.key === file.key);
    target?.focus();
  }
}

function openQuickFullscreen() {
  const file = state.quickFile;
  if (!file) return;
  closeQuickPreview({ restoreFocus: false });
  openPreview(file, { returnToQuick: true });
}

function triggerDownload(file) {
  if (!file) return;
  rememberFile(file);
  cancelHover();
  const anchor = document.createElement('a');
  anchor.href = filePath(file, 'download');
  anchor.download = file.name;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  toast('开始下载', 'success', 1800);
}

/* -------------------------------------------------------------------------
   Share dialog
   ------------------------------------------------------------------------- */

function openShareDialog(file) {
  if (!state.admin) {
    openLoginDialog();
    return;
  }
  state.shareFile = file;
  const dialog = $('#shareDialog');
  if (!dialog) return;
  $('#shareFileName').textContent = file.name;
  const result = $('#shareResult');
  if (result) result.hidden = true;
  const button = $('#generateShareBtn');
  if (button) {
    button.disabled = false;
    button.textContent = '生成链接';
  }
  const input = $('#shareUrlInput');
  if (input) input.value = '';
  const defaultChoice = dialog.querySelector('input[name="duration"][value="24"]');
  if (defaultChoice) defaultChoice.checked = true;
  if (!dialog.open) dialog.showModal();
  window.setTimeout(() => button?.focus(), 30);
}

async function generateShareLink() {
  const file = state.shareFile;
  if (!file) return;
  const dialog = $('#shareDialog');
  const choice = dialog?.querySelector('input[name="duration"]:checked');
  const hours = Number(choice ? choice.value : 24);
  const button = $('#generateShareBtn');
  if (button) {
    button.disabled = true;
    button.textContent = '生成中…';
  }
  try {
    const payload = await apiJson('/api/share', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ key: file.key, expiresInHours: hours }),
    });
    $('#shareUrlInput').value = payload.shareUrl || '';
    const result = $('#shareResult');
    if (result) result.hidden = false;
    const expiresAt = payload.expiresAt ? new Date(payload.expiresAt) : null;
    const expireText = expiresAt && !Number.isNaN(expiresAt.getTime())
      ? `链接有效期至 ${expiresAt.toLocaleString('zh-CN', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })}`
      : '链接已生成';
    $('#shareExpireInfo').textContent = expireText;
    if (button) {
      button.disabled = false;
      button.textContent = '重新生成';
    }
    toast('分享链接已生成', 'success');
    window.setTimeout(() => $('#copyShareBtn')?.focus(), 20);
  } catch (error) {
    if (button) {
      button.disabled = false;
      button.textContent = '生成链接';
    }
    if (!(error instanceof ApiError && error.status === 401)) {
      toast(error.message || '生成分享链接失败', 'error');
    }
  }
}

async function copyShareLink() {
  const input = $('#shareUrlInput');
  if (!input || !input.value) return;
  try {
    await navigator.clipboard.writeText(input.value);
    toast('链接已复制', 'success');
  } catch {
    input.select();
    try {
      document.execCommand('copy');
      toast('链接已复制', 'success');
    } catch {
      toast('请手动复制链接', 'error');
    }
  }
}

/* -------------------------------------------------------------------------
   Delete
   ------------------------------------------------------------------------- */

async function deleteFile(file) {
  if (!state.admin) {
    openLoginDialog();
    return;
  }
  if (!window.confirm(`确定要删除「${file.name}」吗？\n删除后，已有的分享链接也会失效。`)) return;
  try {
    await apiJson(`/api/files/${encodeURIComponent(file.key)}`, { method: 'DELETE' });
    toast('文件已删除', 'success');
    await loadFiles();
  } catch (error) {
    if (!(error instanceof ApiError && error.status === 401)) {
      toast(error.message || '删除失败', 'error');
    }
  }
}

/* -------------------------------------------------------------------------
   Upload (XHR for real progress)
   ------------------------------------------------------------------------- */

function createUploadItem(file) {
  const list = $('#uploadList');
  const item = document.createElement('div');
  item.className = 'upload-item';
  item.innerHTML = `
    <span class="file-icon">${iconTag(kindFromName(file.name))}</span>
    <div class="upload-info">
      <div class="upload-name"><span>${escapeHtml(file.name)}</span><span class="upload-pct">0%</span></div>
      <div class="upload-track"><div class="upload-bar"></div></div>
      <div class="upload-status">等待上传 · ${formatBytes(file.size)}</div>
    </div>
    <div class="upload-actions"></div>
  `;
  list?.appendChild(item);
  return {
    item,
    bar: item.querySelector('.upload-bar'),
    pct: item.querySelector('.upload-pct'),
    status: item.querySelector('.upload-status'),
    actions: item.querySelector('.upload-actions'),
  };
}

function kindFromName(name) {
  const ext = String(name || '').split('.').pop().toLowerCase();
  if (ext === 'pdf') return 'pdf';
  if (['doc', 'docx'].includes(ext)) return 'word';
  if (['xls', 'xlsx', 'csv'].includes(ext)) return 'excel';
  if (['ppt', 'pptx'].includes(ext)) return 'ppt';
  if (['jpg', 'jpeg', 'png', 'gif', 'bmp', 'webp', 'svg', 'avif'].includes(ext)) return 'image';
  if (['mp4', 'webm', 'mov', 'm4v', 'ogv'].includes(ext)) return 'video';
  if (['mp3', 'wav', 'ogg', 'flac', 'm4a', 'aac'].includes(ext)) return 'audio';
  if (['zip', 'rar', '7z', 'tar', 'gz', 'bz2', 'xz'].includes(ext)) return 'archive';
  if (['js', 'ts', 'tsx', 'jsx', 'html', 'css', 'json', 'py', 'm', 'java', 'c', 'cpp', 'sh', 'sql'].includes(ext)) return 'code';
  if (['txt', 'md', 'markdown', 'log'].includes(ext)) return 'text';
  return 'file';
}

function uploadWithProgress(file, onProgress) {
  return new Promise((resolve) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', `/api/upload?name=${encodeURIComponent(file.name)}`);
    xhr.setRequestHeader('Content-Type', file.type || 'application/octet-stream');
    xhr.timeout = 20 * 60 * 1000;
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) onProgress(event.loaded / event.total);
    };
    xhr.onload = () => {
      let payload = null;
      try { payload = JSON.parse(xhr.responseText); } catch { /* ignore */ }
      resolve({
        status: xhr.status,
        ok: xhr.status >= 200 && xhr.status < 300 && payload && payload.ok === true,
        payload,
        message: (payload && payload.message) || (xhr.status === 0 ? '网络异常' : `上传失败（HTTP ${xhr.status}）`),
      });
    };
    xhr.onerror = () => resolve({ status: 0, ok: false, payload: null, message: '网络中断，上传失败' });
    xhr.ontimeout = () => resolve({ status: 0, ok: false, payload: null, message: '上传超时，请检查网络后重试' });
    xhr.onabort = () => resolve({ status: 0, ok: false, payload: null, message: '上传已取消' });
    xhr.send(file);
  });
}

function uploadPartWithProgress(file, session, partNumber, start, end, onProgress) {
  return new Promise((resolve) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', `/api/upload/multipart/part?key=${encodeURIComponent(session.key)}&uploadId=${encodeURIComponent(session.uploadId)}&partNumber=${partNumber}`);
    xhr.setRequestHeader('Content-Type', 'application/octet-stream');
    xhr.timeout = 60 * 60 * 1000;
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && onProgress) {
        const loaded = start + Math.min(event.loaded, event.total);
        onProgress(Math.min(1, loaded / file.size));
      }
    };
    xhr.onload = () => {
      let payload = null;
      try { payload = JSON.parse(xhr.responseText); } catch { /* ignore */ }
      const ok = xhr.status >= 200 && xhr.status < 300 && payload && payload.ok === true;
      resolve({
        status: xhr.status,
        ok,
        payload,
        etag: payload && payload.part ? payload.part.etag : '',
        message: (payload && payload.message) || (xhr.status === 0 ? '网络异常' : `分片上传失败（HTTP ${xhr.status}）`),
      });
    };
    xhr.onerror = () => resolve({ status: 0, ok: false, payload: null, message: '网络中断，分片上传失败' });
    xhr.ontimeout = () => resolve({ status: 0, ok: false, payload: null, message: '分片上传超时，请重试' });
    xhr.onabort = () => resolve({ status: 0, ok: false, payload: null, message: '上传已取消' });
    xhr.send(file.slice(start, end));
  });
}

async function abortMultipartUpload(session) {
  if (!session || !session.key || !session.uploadId) return;
  try {
    await fetch('/api/upload/multipart/abort', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ key: session.key, uploadId: session.uploadId }),
    });
  } catch { /* best-effort cleanup; incomplete uploads also expire on R2 */ }
}

async function uploadMultipartWithProgress(file, onProgress) {
  let session = null;
  try {
    const started = await apiJson('/api/upload/multipart/start', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: file.name, size: file.size, type: file.type || 'application/octet-stream' }),
    });
    session = {
      key: started.key,
      uploadId: started.uploadId,
      partSize: Number(started.partSize) || 32 * 1024 * 1024,
    };
    const parts = [];
    let offset = 0;
    while (offset < file.size) {
      const end = Math.min(file.size, offset + session.partSize);
      const partNumber = parts.length + 1;
      let result = null;
      for (let attempt = 1; attempt <= 3; attempt += 1) {
        result = await uploadPartWithProgress(file, session, partNumber, offset, end, onProgress);
        if (result.ok) break;
        const retryable = result.status === 0 || result.status === 408 || result.status === 429 || result.status >= 500;
        if (!retryable || attempt === 3) break;
        await new Promise((resolve) => window.setTimeout(resolve, 600 * attempt));
      }
      if (!result || !result.ok) {
        await abortMultipartUpload(session);
        return result || { status: 0, ok: false, payload: null, message: '分片上传失败，请重试' };
      }
      parts.push({ partNumber, etag: result.etag });
      offset = end;
      if (onProgress) onProgress(offset / file.size);
    }
    const completed = await apiJson('/api/upload/multipart/complete', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ key: session.key, uploadId: session.uploadId, parts }),
    });
    return { status: 200, ok: true, payload: completed };
  } catch (error) {
    await abortMultipartUpload(session);
    return {
      status: error instanceof ApiError ? error.status : 0,
      ok: false,
      payload: error && error.payload ? error.payload : null,
      message: error instanceof Error ? error.message : '分片上传失败，请重试',
    };
  }
}

async function runUpload(file, ui, options = {}) {
  ui.item.classList.remove('is-error', 'is-done');
  ui.actions.replaceChildren();
  ui.bar.style.width = '0%';
  ui.pct.textContent = '0%';
  const multipart = file.size > MULTIPART_THRESHOLD;
  ui.status.textContent = `${multipart ? '准备分片上传' : '准备上传'} · ${formatBytes(file.size)}`;
  const onProgress = (ratio) => {
    const percent = Math.min(100, Math.round(ratio * 100));
    ui.bar.style.width = `${percent}%`;
    ui.pct.textContent = `${percent}%`;
    if (percent >= 100) ui.status.textContent = '正在保存…';
    else ui.status.textContent = `正在上传 · ${formatBytes(file.size * ratio)} / ${formatBytes(file.size)}`;
  };
  const result = multipart
    ? await uploadMultipartWithProgress(file, onProgress)
    : await uploadWithProgress(file, onProgress);

  if (result.ok) {
    ui.item.classList.add('is-done');
    ui.bar.style.width = '100%';
    ui.pct.textContent = '100%';
    ui.status.textContent = '上传完成';
    toast(`上传成功：${file.name}`, 'success');
    window.setTimeout(() => ui.item.remove(), 1800);
    state.category = 'all';
    state.query = '';
    const search = $('#searchInput');
    if (search) search.value = '';
    const uploadedFile = result.payload && result.payload.file ? result.payload.file : null;
    await loadFiles();
    if (uploadedFile && options.autoCover !== false) await scheduleCoverGeneration([uploadedFile]);
    return uploadedFile || true;
  }

  ui.item.classList.add('is-error');
  ui.status.textContent = result.message;
  ui.pct.textContent = '失败';
  const retry = document.createElement('button');
  retry.type = 'button';
  retry.className = 'btn btn-quiet btn-small';
  retry.textContent = '重试';
  retry.addEventListener('click', () => { runUpload(file, ui); });
  const remove = document.createElement('button');
  remove.type = 'button';
  remove.className = 'btn btn-quiet btn-small';
  remove.textContent = '移除';
  remove.addEventListener('click', () => ui.item.remove());
  ui.actions.append(retry, remove);
  if (result.status === 401) {
    setAdminState(false);
    openLoginDialog();
  }
  return false;
}

async function uploadFiles(fileList) {
  const files = Array.from(fileList || []);
  if (!files.length) return;
  if (!state.admin) {
    openLoginDialog();
    return;
  }
  const uploaded = [];
  for (const file of files) {
    if (file.size > state.maxUploadMB * 1024 * 1024) {
      toast(`「${file.name}」超过 ${formatBytes(state.maxUploadMB * 1024 * 1024)} 上限，请压缩或拆分后再上传`, 'error', 4500);
      continue;
    }
    const ui = createUploadItem(file);
    const outcome = await runUpload(file, ui, { autoCover: false });
    if (outcome && typeof outcome === 'object') uploaded.push(outcome);
  }
  if (uploaded.length) await scheduleCoverGeneration(uploaded);
}

/* -------------------------------------------------------------------------
   Cover generation
   ------------------------------------------------------------------------- */

let coverModulePromise = null;
let coverQueue = Promise.resolve();

function loadCoverModule() {
  if (!coverModulePromise) {
    coverModulePromise = import('./covers.min.js?v=16').catch((error) => {
      coverModulePromise = null;
      throw error;
    });
  }
  return coverModulePromise;
}

function needsCover(file) {
  return Boolean(file && file.kind !== 'image' && !file.thumb);
}

async function runCoverGeneration(files) {
  const targets = (files || []).filter(needsCover);
  if (!targets.length || !state.admin) {
    return { generated: 0, failed: 0, cancelled: false, failedFiles: [], busy: false };
  }
  const { generateCovers } = await loadCoverModule();
  const result = await generateCovers(targets, {
    onCover: (file, thumb) => {
      const entry = state.files.find((item) => item.key === file.key);
      if (entry) entry.thumb = thumb;
    },
  });
  if (state.viewMode === 'grid') {
    const pane = $('#filePane');
    const scroll = pane ? pane.scrollTop : 0;
    renderFileList(state.filtered);
    if (pane) pane.scrollTop = scroll;
  }
  return result;
}

function scheduleCoverGeneration(files) {
  coverQueue = coverQueue
    .then(() => runCoverGeneration(files))
    .catch((error) => {
      console.error('cover job failed', error);
      toast(error && error.message ? error.message : '生成封面失败，请稍后重试', 'error');
      return { generated: 0, failed: 0, cancelled: false, failedFiles: [], busy: false };
    });
  return coverQueue;
}

async function generateMissingCovers() {
  if (!state.admin) return;
  const missing = state.files.filter(needsCover);
  if (!missing.length) {
    toast('所有可生成的文件都已有封面');
    return;
  }
  const result = await scheduleCoverGeneration(missing);
  if (result.cancelled) toast(`已取消，已生成 ${result.generated} 个封面`);
  else if (result.failed) toast(`已生成 ${result.generated} 个封面，${result.failed} 个失败`, 'error');
  else if (result.generated) toast(`已生成 ${result.generated} 个封面`, 'success');
}

/* -------------------------------------------------------------------------
   Wire up
   ------------------------------------------------------------------------- */

function bindEvents() {
  const body = document.body;
  state.maxUploadMB = Number(body.dataset.maxUploadMb) || 10240;

  const adminToggle = $('#adminToggle');
  adminToggle?.addEventListener('click', () => {
    if (state.admin) {
      const panel = $('#adminPanel');
      const area = $('#uploadArea');
      if (panel && panel.hidden) panel.hidden = false;
      area?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      window.setTimeout(() => area?.focus(), 400);
    } else {
      openLoginDialog();
    }
  });

  $('#sideUploadBtn')?.addEventListener('click', () => {
    closeSidebar({ restoreFocus: false });
    if (state.admin) {
      $('#fileInput')?.click();
    } else {
      openLoginDialog();
    }
  });

  $('#sidebarToggle')?.addEventListener('click', () => {
    if (document.body.classList.contains('is-nav-open')) closeSidebar();
    else openSidebar();
  });
  $('#sidebarCloseBtn')?.addEventListener('click', () => closeSidebar());
  $('#sidebarBackdrop')?.addEventListener('click', () => closeSidebar());
  $('#sidebarCollapseBtn')?.addEventListener('click', () => {
    setSidebarExpanded(!document.documentElement.classList.contains('is-sidebar-expanded'));
    $('#sidebarCollapseBtn')?.focus();
  });
  $$('[data-nav-close]').forEach((link) => {
    link.addEventListener('click', () => closeSidebar({ restoreFocus: false }));
  });

  $('#refreshFilesBtn')?.addEventListener('click', async () => {
    if (state.loading) return;
    const button = $('#refreshFilesBtn');
    button?.classList.add('is-spinning');
    try {
      await loadFiles();
      announce('文件列表已刷新');
    } finally {
      button?.classList.remove('is-spinning');
    }
  });

  $('#loginForm')?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const input = $('#adminPassword');
    const errorEl = $('#loginError');
    const button = $('#loginSubmit');
    const password = input?.value || '';
    if (!password) {
      if (errorEl) { errorEl.textContent = '请输入密码'; errorEl.hidden = false; }
      input?.focus();
      return;
    }
    if (errorEl) errorEl.hidden = true;
    if (button) { button.disabled = true; button.textContent = '正在登录…'; }
    try {
      const response = await fetch('/api/login', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password }),
      });
      let payload = null;
      try { payload = await response.json(); } catch { /* ignore */ }
      if (!response.ok || !payload || !payload.ok) {
        throw new Error((payload && payload.message) || '登录失败，请稍后再试');
      }
      closeDialog($('#loginDialog'));
      if (input) input.value = '';
      setAdminState(true);
      toast('登录成功', 'success');
      await loadFiles();
      const area = $('#uploadArea');
      window.setTimeout(() => area?.focus(), 80);
    } catch (error) {
      if (errorEl) {
        errorEl.textContent = error.message || '登录失败';
        errorEl.hidden = false;
      }
    } finally {
      if (button) { button.disabled = false; button.textContent = '登录'; }
    }
  });

  $('#logoutBtn')?.addEventListener('click', async () => {
    try {
      await fetch('/api/logout', { method: 'POST', credentials: 'same-origin' });
    } catch { /* ignore */ }
    setAdminState(false);
    toast('已退出登录');
    await loadFiles();
  });
  $('#generateCoversBtn')?.addEventListener('click', generateMissingCovers);
  document.addEventListener('error', handleCoverImageError, true);

  $$('[data-close-dialog]').forEach((button) => {
    button.addEventListener('click', () => closeDialog(button.closest('dialog')));
  });

  $$('dialog').forEach((dialog) => {
    dialog.addEventListener('click', (event) => {
      if (event.target === dialog) closeDialog(dialog);
    });
  });

  $('#loginDialog')?.addEventListener('close', () => {
    const errorEl = $('#loginError');
    if (errorEl) errorEl.hidden = true;
    const button = $('#loginSubmit');
    if (button) { button.disabled = false; button.textContent = '登录'; }
  });

  $('#shareDialog')?.addEventListener('close', () => {
    state.shareFile = null;
  });

  $('#previewDialog')?.addEventListener('close', () => {
    const returnFile = state.previewReturnFile;
    state.previewReturnFile = null;
    const body = $('#previewBody');
    previewRequestId += 1;
    if (body) {
      body.dataset.renderToken = 'closed';
    }
    state.previewCleanup?.();
    state.previewCleanup = null;
    body?.replaceChildren();
    state.previewFile = null;
    const dialog = $('#previewDialog');
    dialog?.classList.remove('is-fullscreen');
    updateFullscreenUi(dialog);
    if (returnFile && isSplitLayout() && state.files.some((file) => file.key === returnFile.key)) {
      window.setTimeout(() => openQuickPreview(returnFile, { focus: false }), 0);
    }
  });

  $('#previewCloseBtn')?.addEventListener('click', closePreviewDialog);
  $('#previewCloseFoot')?.addEventListener('click', closePreviewDialog);
  $('#previewFullscreenBtn')?.addEventListener('click', () => {
    const dialog = $('#previewDialog');
    if (!dialog) return;
    dialog.classList.toggle('is-fullscreen');
    updateFullscreenUi(dialog);
  });
  $('#quickCloseBtn')?.addEventListener('click', () => closeQuickPreview());
  $('#quickFullscreenBtn')?.addEventListener('click', openQuickFullscreen);
  $('#quickDownload')?.addEventListener('click', () => {
    if (state.quickFile) rememberFile(state.quickFile);
  });

  $('#viewSwitch')?.addEventListener('click', (event) => {
    const button = event.target.closest('.view-toggle');
    if (!button) return;
    setViewMode(button.dataset.view || 'list');
  });

  $('#categoryFilters')?.addEventListener('click', (event) => {
    const button = event.target.closest('.filter');
    if (!button) return;
    const wasOpen = document.body.classList.contains('is-nav-open');
    setCategory(button.dataset.category || 'all', { scroll: true });
    if (wasOpen) closeSidebar();
  });

  $('#searchInput')?.addEventListener('input', (event) => {
    state.query = event.target.value || '';
    applyFilters();
  });

  const fileList = $('#fileList');
  fileList?.addEventListener('click', (event) => {
    const trigger = event.target.closest('[data-action]');
    if (!trigger) return;
    const key = trigger.dataset.key;
    const file = state.files.find((entry) => entry.key === key);
    if (!file) return;
    const action = trigger.dataset.action;
    if (trigger.tagName === 'A') {
      if (action === 'download') rememberFile(file);
      return;
    }
    if (action === 'preview') openFilePreview(file);
    else if (action === 'download') triggerDownload(file);
    else if (action === 'share') openShareDialog(file);
    else if (action === 'delete') deleteFile(file);
  });
  fileList?.addEventListener('pointerover', (event) => {
    if (event.pointerType === 'touch' || !fineHoverQuery.matches) return;
    if (performance.now() < hoverSuppressedUntil) return;
    const item = event.target.closest('.file-row, .file-card');
    if (!item || !fileList.contains(item) || item === hoverCandidate) return;
    const file = state.files.find((entry) => entry.key === item.dataset.key);
    if (!file) return;
    cancelHover();
    scheduleHover(item, file);
  });
  fileList?.addEventListener('pointerout', (event) => {
    const item = event.target.closest('.file-row, .file-card');
    if (!item) return;
    if (event.relatedTarget && item.contains(event.relatedTarget)) return;
    if (item === hoverCandidate) cancelHover();
  });
  fileList?.addEventListener('focusin', (event) => {
    if (!fineHoverQuery.matches) return;
    if (performance.now() < hoverSuppressedUntil) return;
    const target = event.target instanceof HTMLElement ? event.target : null;
    const item = target?.closest('.file-row, .file-card');
    if (!target || !item) return;
    let visible = false;
    try { visible = target.matches(':focus-visible'); } catch { visible = false; }
    if (!visible) return;
    const file = state.files.find((entry) => entry.key === item.dataset.key);
    if (!file) return;
    cancelHover();
    scheduleHover(item, file, 80);
  });
  fileList?.addEventListener('focusout', (event) => {
    const item = event.target instanceof HTMLElement ? event.target.closest('.file-row, .file-card') : null;
    if (!item) return;
    if (event.relatedTarget && item.contains(event.relatedTarget)) return;
    if (item === hoverCandidate) cancelHover();
  });
  $('#filePane')?.addEventListener('scroll', cancelHover, { passive: true });
  window.addEventListener('scroll', cancelHover, { passive: true });
  window.addEventListener('resize', cancelHover);
  document.addEventListener('keydown', (event) => {
    if (event.key === '/' && !event.ctrlKey && !event.metaKey && !event.altKey) {
      if (document.body.classList.contains('is-nav-open')) return;
      const target = event.target;
      if (target instanceof HTMLElement && target.matches('input, textarea, select, [contenteditable="true"]')) return;
      if (document.querySelector('dialog[open]')) return;
      event.preventDefault();
      $('#searchInput')?.focus();
      return;
    }
    if (event.key !== 'Escape') return;
    if (document.body.classList.contains('is-nav-open')) {
      event.preventDefault();
      closeSidebar();
      return;
    }
    if (document.querySelector('dialog[open]')) return;
    const target = event.target;
    if (target instanceof HTMLElement && target.matches('input, textarea, select, [contenteditable="true"]')) return;
    if (hoverCard && !hoverCard.hidden) {
      cancelHover();
      event.preventDefault();
      return;
    }
    if (state.quickFile) {
      event.preventDefault();
      closeQuickPreview();
    }
  });
  splitQuery.addEventListener('change', () => {
    cancelHover();
    if (!splitQuery.matches && state.quickFile) {
      const file = state.quickFile;
      closeQuickPreview({ restoreFocus: false });
      openPreview(file);
    }
  });
  sidebarQuery.addEventListener('change', () => {
    if (!sidebarQuery.matches) closeSidebar({ restoreFocus: false });
  });

  $('#generateShareBtn')?.addEventListener('click', generateShareLink);
  $('#copyShareBtn')?.addEventListener('click', copyShareLink);

  const uploadArea = $('#uploadArea');
  const fileInput = $('#fileInput');
  uploadArea?.addEventListener('click', () => {
    if (!state.admin) { openLoginDialog(); return; }
    fileInput?.click();
  });
  uploadArea?.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      if (!state.admin) { openLoginDialog(); return; }
      fileInput?.click();
    }
  });
  ['dragenter', 'dragover'].forEach((type) => {
    uploadArea?.addEventListener(type, (event) => {
      event.preventDefault();
      uploadArea.classList.add('is-dragover');
    });
  });
  ['dragleave', 'dragend', 'drop'].forEach((type) => {
    uploadArea?.addEventListener(type, () => uploadArea.classList.remove('is-dragover'));
  });
  uploadArea?.addEventListener('drop', (event) => {
    event.preventDefault();
    if (!state.admin) { openLoginDialog(); return; }
    if (event.dataTransfer && event.dataTransfer.files.length) uploadFiles(event.dataTransfer.files);
  });
  fileInput?.addEventListener('change', () => {
    if (fileInput.files && fileInput.files.length) uploadFiles(fileInput.files);
    fileInput.value = '';
  });
}

async function init() {
  initWorkspaceState();
  initSidebarState();
  bindEvents();
  try {
    await loadFiles();
  } finally {
    document.body.classList.remove('is-loading');
  }
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', init);
} else {
  init();
}
