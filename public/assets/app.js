const ICON_KINDS = new Set([
  'file', 'pdf', 'word', 'excel', 'ppt', 'image', 'video', 'audio', 'archive', 'code', 'text',
  'arrow-right', 'arrow-left', 'arrow-up-right', 'arrow-up', 'chevron-right',
  'lock', 'unlock', 'search', 'upload', 'download', 'eye', 'trash', 'share', 'link',
  'copy', 'check', 'x', 'plus', 'expand', 'collapse', 'external', 'rss', 'calendar', 'tag',
]);

const state = {
  files: [],
  filtered: [],
  category: 'all',
  query: '',
  admin: false,
  adminConfigured: true,
  loading: false,
  shareFile: null,
  previewFile: null,
  previewCleanup: null,
  maxUploadMB: 100,
};

let previewModulePromise = null;
let previewRequestId = 0;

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
  return `<svg class="${className}" aria-hidden="true"><use href="/assets/icons.svg#i-${safeKind}"></use></svg>`;
}

function iconButton(action, file, label, icon, extra = '') {
  return `<button type="button" class="row-action ${extra}" data-action="${action}" data-key="${escapeHtml(file.key)}" aria-label="${escapeHtml(label)}" title="${escapeHtml(label)}">${iconTag(icon)}</button>`;
}

function filePath(file, kind) {
  return `/${kind}/${file.key.split('/').map(encodeURIComponent).join('/')}`;
}

function downloadAnchor(file, className = 'row-action') {
  return `<a class="${className}" href="${escapeHtml(filePath(file, 'download'))}" aria-label="下载 ${escapeHtml(file.name)}" title="下载 ${escapeHtml(file.name)}">${iconTag('download', 'icon')}</a>`;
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
  const response = await fetch(url, { credentials: 'same-origin', ...options });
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
    if (use) use.setAttribute('href', state.admin ? '/assets/icons.svg#i-unlock' : '/assets/icons.svg#i-lock');
  }
  const hint = $('#libraryHint');
  if (hint) hint.textContent = state.admin ? '已登录：可上传、分享或删除文件' : '点击文件名预览，右侧图标下载';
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
      <span class="skeleton is-short"></span>
      <span class="skeleton is-date"></span>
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
  if (state.loading) {
    count.textContent = '正在加载…';
    return;
  }
  if (state.category === 'all' && !state.query.trim()) {
    count.textContent = total > 0 ? `共 ${total} 个文件` : '还没有文件';
  } else {
    count.textContent = `找到 ${state.filtered.length} 个 / 共 ${total} 个`;
  }
}

function renderSkeleton() {
  const list = $('#fileList');
  if (!list) return;
  state.loading = true;
  list.setAttribute('aria-busy', 'true');
  list.innerHTML = skeletonMarkup();
  hideEmptyState();
  updateCounts();
}

function renderFileList(files) {
  const list = $('#fileList');
  if (!list) return;
  state.loading = false;
  list.setAttribute('aria-busy', 'false');
  updateCounts();

  if (files.length === 0) {
    list.innerHTML = '';
    if (state.files.length === 0) {
      showEmptyState('暂无文件', '还没有上传文件。');
    } else {
      showEmptyState('没有找到匹配的文件', '换个关键词，或切换类别试试。');
    }
    return;
  }

  hideEmptyState();
  list.innerHTML = files.map((file) => {
    const previewable = Boolean(file.previewable);
    const nameAction = previewable ? 'preview' : 'download';
    const adminActions = state.admin
      ? `${iconButton('share', file, `分享 ${file.name}`, 'share', 'is-share')}${iconButton('delete', file, `删除 ${file.name}`, 'trash', 'is-danger')}`
      : '';
    const previewAction = previewable ? iconButton('preview', file, `预览 ${file.name}`, 'eye') : '';
    return `
      <div class="file-row" role="listitem" data-key="${escapeHtml(file.key)}">
        <span class="file-icon" data-kind="${escapeHtml(file.kind)}">${iconTag(file.kind)}</span>
        <div class="file-main">
          <button type="button" class="file-name" data-action="${nameAction}" data-key="${escapeHtml(file.key)}" title="${previewable ? '点击预览' : '点击下载'}">${escapeHtml(file.name)}</button>
          <div class="file-sub">
            <span class="file-category">${escapeHtml(file.categoryLabel || '其他')}</span>
            <span class="file-mobile-meta">${formatBytes(file.size)} · ${formatDate(file.uploadedAt)}</span>
          </div>
        </div>
        <span class="file-size">${formatBytes(file.size)}</span>
        <time class="file-date" datetime="${escapeHtml(file.uploadedAt)}">${formatDate(file.uploadedAt)}</time>
        <div class="file-actions">
          ${previewAction}
          ${downloadAnchor(file)}
          ${adminActions}
        </div>
      </div>
    `;
  }).join('');
}

function applyFilters() {
  const query = state.query.trim().toLowerCase();
  state.filtered = state.files.filter((file) => {
    if (state.category !== 'all' && file.category !== state.category) return false;
    if (!query) return true;
    const haystack = [
      file.name, file.categoryLabel, file.kind, file.ext,
      formatDate(file.uploadedAt), formatBytes(file.size),
    ].join(' ').toLowerCase();
    return haystack.includes(query);
  });
  $$('.filter').forEach((button) => {
    const active = button.dataset.category === state.category;
    button.classList.toggle('is-active', active);
    button.setAttribute('aria-pressed', active ? 'true' : 'false');
  });
  renderFileList(state.filtered);
}

async function loadFiles() {
  renderSkeleton();
  try {
    const payload = await apiJson('/api/files');
    state.files = Array.isArray(payload.files) ? payload.files : [];
    applyFilters();
  } catch (error) {
    state.loading = false;
    state.files = [];
    state.filtered = [];
    const list = $('#fileList');
    if (list) {
      list.innerHTML = '';
      list.setAttribute('aria-busy', 'false');
    }
    updateCounts();
    if (error instanceof ApiError && error.status === 401) {
      showEmptyState('文件暂未对访客开放', '如果你是这个站点的管理员，请点击右上角的锁登录。');
      return;
    }
    showEmptyState('文件暂时加载失败', '可能是网络或存储配置的问题，稍后刷新再试。');
    toast(error.message || '读取文件列表失败', 'error');
  }
}

async function refreshSession() {
  try {
    const response = await fetch('/api/session', { credentials: 'same-origin' });
    const payload = await response.json();
    state.adminConfigured = payload.adminConfigured !== false;
    setAdminState(Boolean(payload.admin));
  } catch {
    state.adminConfigured = true;
    setAdminState(false);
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
  if (use) use.setAttribute('href', fullscreen ? '/assets/icons.svg#i-collapse' : '/assets/icons.svg#i-expand');
}

function previewLoadingMarkup() {
  return '<div class="preview-loading" role="status"><span class="spinner" aria-hidden="true"></span><p>正在准备预览…</p></div>';
}

function previewLoadErrorMarkup(file) {
  return `<div class="preview-fallback">${iconTag(file?.kind || 'file')}<strong>预览组件加载失败</strong><p>请刷新页面后重试，或下载文件查看。</p></div>`;
}

function loadPreviewModule() {
  if (!previewModulePromise) {
    previewModulePromise = import('./preview.js?v=5').catch((error) => {
      previewModulePromise = null;
      throw error;
    });
  }
  return previewModulePromise;
}

function openPreview(file) {
  if (!file || !file.previewable) {
    triggerDownload(file);
    return;
  }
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

function triggerDownload(file) {
  if (!file) return;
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

async function runUpload(file, ui) {
  ui.item.classList.remove('is-error', 'is-done');
  ui.actions.replaceChildren();
  ui.bar.style.width = '0%';
  ui.pct.textContent = '0%';
  ui.status.textContent = `准备上传 · ${formatBytes(file.size)}`;

  const result = await uploadWithProgress(file, (ratio) => {
    const percent = Math.min(100, Math.round(ratio * 100));
    ui.bar.style.width = `${percent}%`;
    ui.pct.textContent = `${percent}%`;
    if (percent >= 100) ui.status.textContent = '正在保存…';
    else ui.status.textContent = `正在上传 · ${formatBytes(file.size * ratio)} / ${formatBytes(file.size)}`;
  });

  if (result.ok) {
    ui.item.classList.add('is-done');
    ui.bar.style.width = '100%';
    ui.pct.textContent = '100%';
    ui.status.textContent = '上传完成';
    toast(`上传成功：${file.name}`, 'success');
    window.setTimeout(() => ui.item.remove(), 1800);
    await loadFiles();
    return true;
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
  for (const file of files) {
    if (file.size > state.maxUploadMB * 1024 * 1024) {
      toast(`「${file.name}」超过 ${state.maxUploadMB} MB 上限，请压缩或拆分后再上传`, 'error', 4500);
      continue;
    }
    const ui = createUploadItem(file);
    await runUpload(file, ui);
  }
}

/* -------------------------------------------------------------------------
   Wire up
   ------------------------------------------------------------------------- */

function bindEvents() {
  const body = document.body;
  state.maxUploadMB = Number(body.dataset.maxUploadMb) || 100;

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
  });

  $('#previewCloseBtn')?.addEventListener('click', closePreviewDialog);
  $('#previewCloseFoot')?.addEventListener('click', closePreviewDialog);
  $('#previewFullscreenBtn')?.addEventListener('click', () => {
    const dialog = $('#previewDialog');
    if (!dialog) return;
    dialog.classList.toggle('is-fullscreen');
    updateFullscreenUi(dialog);
  });

  $('#categoryFilters')?.addEventListener('click', (event) => {
    const button = event.target.closest('.filter');
    if (!button) return;
    state.category = button.dataset.category || 'all';
    applyFilters();
  });

  $('#searchInput')?.addEventListener('input', (event) => {
    state.query = event.target.value || '';
    applyFilters();
  });

  $('#fileList')?.addEventListener('click', (event) => {
    const trigger = event.target.closest('[data-action]');
    if (!trigger) return;
    if (trigger.tagName === 'A') return;
    const key = trigger.dataset.key;
    const file = state.files.find((entry) => entry.key === key);
    if (!file) return;
    const action = trigger.dataset.action;
    if (action === 'preview') openPreview(file);
    else if (action === 'download') triggerDownload(file);
    else if (action === 'share') openShareDialog(file);
    else if (action === 'delete') deleteFile(file);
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
  bindEvents();
  await refreshSession();
  await loadFiles();
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', init);
} else {
  init();
}
