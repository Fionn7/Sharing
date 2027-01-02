// Shared preview renderer for the home library and share pages.
// Every library is self-hosted under /assets/vendor and loaded only when needed.
// renderPreview() returns a synchronous cleanup function; callers invoke it when
// the preview is closed or another file is opened in the same container.

const VENDOR = {
  pdfjs: '/assets/vendor/pdfjs/6.5.438',
  docx: '/assets/vendor/docx-preview/0.4.1/docx-preview.min.js',
  jszip: '/assets/vendor/jszip/3.10.2/jszip.min.js',
  xlsx: '/assets/vendor/xlsx/0.20.3/xlsx.full.min.js',
  pptx: '/assets/vendor/pptx-preview/1.0.7/pptx-preview.bundle.js',
  highlight: '/assets/vendor/highlight.js/11.13.0/highlight.min.js',
};

const SCRIPT_URLS = {
  docx: VENDOR.docx,
  jszip: VENDOR.jszip,
  xlsx: VENDOR.xlsx,
  highlight: VENDOR.highlight,
};

const IMAGE_EXTS = new Set(['jpg', 'jpeg', 'png', 'gif', 'bmp', 'webp', 'svg', 'avif']);
const VIDEO_EXTS = new Set(['mp4', 'webm', 'mov', 'm4v', 'ogv']);
const AUDIO_EXTS = new Set(['mp3', 'wav', 'ogg', 'flac', 'm4a', 'aac']);
const OFFICE_EXTS = new Set(['doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx']);
const TEXT_EXTS = new Set([
  'txt', 'md', 'markdown', 'csv', 'json', 'log', 'js', 'mjs', 'cjs', 'ts', 'tsx', 'jsx',
  'html', 'htm', 'css', 'scss', 'less', 'py', 'm', 'java', 'c', 'cpp', 'h', 'hpp', 'sh',
  'bash', 'sql', 'yaml', 'yml', 'xml', 'toml', 'ini',
]);
const CODE_EXTS = new Set([
  'json', 'js', 'mjs', 'cjs', 'ts', 'tsx', 'jsx', 'html', 'htm', 'css', 'scss', 'less', 'py', 'm',
  'java', 'c', 'cpp', 'h', 'hpp', 'sh', 'bash', 'sql', 'yaml', 'yml', 'xml', 'toml', 'ini',
]);
const LANGUAGE_BY_EXT = {
  json: 'json', js: 'javascript', mjs: 'javascript', cjs: 'javascript', jsx: 'javascript',
  ts: 'typescript', tsx: 'typescript', html: 'xml', htm: 'xml', xml: 'xml', css: 'css',
  scss: 'scss', less: 'less', py: 'python', java: 'java', c: 'c', cpp: 'cpp', h: 'cpp', hpp: 'cpp',
  sh: 'bash', bash: 'bash', sql: 'sql', yaml: 'yaml', yml: 'yaml', toml: 'ini', ini: 'ini',
  md: 'markdown', markdown: 'markdown',
};

const SCRIPT_PROMISES = new Map();
const MAX_TEXT_BYTES = 2 * 1024 * 1024;
const PDF_PADDING = 32;
// PDF.js renders a 1 pt page unit as 1 CSS px at scale 1, while a conventional
// "100%" zoom maps 72 PDF points to 96 CSS pixels.
const PDF_PERCENT = 96 / 72;
const PDF_ZOOMS = [0.25, 0.33, 0.5, 0.67, 0.75, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4];
const IMAGE_ZOOMS = [0.1, 0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4, 6];
const DOC_ZOOMS = [0.4, 0.5, 0.67, 0.75, 0.9, 1, 1.25, 1.5, 2];
const DOC_MIN_ZOOM = 0.3;
const DOC_MAX_ZOOM = 2;
const SLIDE_FALLBACK_RATIO = 9 / 16;

let viewerUid = 0;

export function classifyExt(ext) {
  const value = String(ext || '').toLowerCase();
  if (IMAGE_EXTS.has(value)) return 'image';
  if (value === 'pdf') return 'pdf';
  if (VIDEO_EXTS.has(value)) return 'video';
  if (AUDIO_EXTS.has(value)) return 'audio';
  if (OFFICE_EXTS.has(value)) return 'office';
  if (TEXT_EXTS.has(value)) return 'text';
  return 'other';
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function iconNode(id) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('class', 'icon');
  svg.setAttribute('aria-hidden', 'true');
  const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
  use.setAttribute('href', `/assets/icons.svg?v=13#i-${id}`);
  svg.appendChild(use);
  return svg;
}

function loadingElement(label = '正在准备预览…') {
  const box = document.createElement('div');
  box.className = 'preview-loading';
  box.setAttribute('role', 'status');
  const spinner = document.createElement('span');
  spinner.className = 'spinner';
  spinner.setAttribute('aria-hidden', 'true');
  const text = document.createElement('p');
  text.textContent = label;
  box.append(spinner, text);
  return box;
}

function fallback(container, title, detail) {
  container.replaceChildren();
  const box = document.createElement('div');
  box.className = 'preview-fallback';
  box.append(iconNode('file'));
  const heading = document.createElement('strong');
  heading.textContent = title;
  box.appendChild(heading);
  if (detail) {
    const p = document.createElement('p');
    p.textContent = detail;
    box.appendChild(p);
  }
  container.appendChild(box);
}

function errorDetail(error, fallbackText) {
  const message = error && typeof error.message === 'string' ? error.message : '';
  return /[\u4e00-\u9fff]/.test(message) ? message.replace(/[。.]$/, '') : fallbackText;
}

function showError(container, error, fallbackText = '请稍后重试') {
  fallback(container, '预览加载失败', `${errorDetail(error, fallbackText)}。请下载后查看。`);
}

function loadScript(key) {
  if (SCRIPT_PROMISES.has(key)) return SCRIPT_PROMISES.get(key);
  const src = SCRIPT_URLS[key];
  if (!src) return Promise.reject(new Error('未知的预览组件'));
  const promise = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = src;
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => reject(new Error('预览组件加载失败'));
    document.head.appendChild(script);
  });
  SCRIPT_PROMISES.set(key, promise);
  promise.catch(() => SCRIPT_PROMISES.delete(key));
  return promise;
}

async function fetchBuffer(url, signal) {
  let response;
  try {
    response = await fetch(url, { signal });
  } catch (error) {
    if (error && error.name === 'AbortError') throw error;
    throw new Error('读取文件失败');
  }
  if (!response.ok) throw new Error(`读取文件失败（HTTP ${response.status}）`);
  return response.arrayBuffer();
}

async function copyText(text) {
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall through to the selection-based fallback.
  }
  try {
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.top = '-1000px';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand('copy');
    area.remove();
    return ok;
  } catch {
    return false;
  }
}

/* --------------------------------------------------------------------------
   Viewer chrome and controls
   -------------------------------------------------------------------------- */

function createViewer(container, variant, badgeText) {
  const viewer = document.createElement('div');
  viewer.className = `viewer viewer--${variant}`;

  const bar = document.createElement('div');
  bar.className = 'viewer-bar';

  const meta = document.createElement('div');
  meta.className = 'viewer-meta';
  const badge = document.createElement('span');
  badge.className = 'viewer-badge';
  badge.textContent = badgeText || '文件';
  const hint = document.createElement('span');
  hint.className = 'viewer-hint';
  meta.append(badge, hint);

  const stage = document.createElement('div');
  stage.className = 'viewer-stage';
  const stageLabels = {
    image: '图片预览',
    video: '视频预览',
    audio: '音频预览',
    code: '代码预览',
    text: '文本预览',
    doc: 'Word 文档预览',
    sheet: 'Excel 工作表预览',
    ppt: 'PPT 预览',
    pdf: 'PDF 预览',
  };
  stage.tabIndex = 0;
  stage.setAttribute('role', 'region');
  stage.setAttribute('aria-label', stageLabels[variant] || '预览内容');

  bar.appendChild(meta);
  viewer.append(bar, stage);
  container.replaceChildren(viewer);
  return { viewer, bar, stage, hint, badge };
}

function viewerButton({ icon, text, label, title, className = '', onClick }) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = `viewer-btn${icon && !text ? ' is-icon' : ''}${className ? ` ${className}` : ''}`;
  if (label) button.setAttribute('aria-label', label);
  if (title) button.title = title;
  if (icon) button.appendChild(iconNode(icon));
  if (text) {
    const span = document.createElement('span');
    span.textContent = text;
    button.appendChild(span);
  }
  if (onClick) button.addEventListener('click', onClick);
  return button;
}

function viewerLink({ icon, label, title, href }) {
  const link = document.createElement('a');
  link.className = 'viewer-btn is-icon';
  link.href = href;
  link.target = '_blank';
  link.rel = 'noopener';
  link.setAttribute('aria-label', label);
  link.title = title || label;
  link.appendChild(iconNode(icon));
  return link;
}

function viewerGroup(label) {
  const group = document.createElement('div');
  group.className = 'viewer-group';
  group.setAttribute('role', 'group');
  group.setAttribute('aria-label', label);
  return group;
}

function pagerInput(label) {
  const input = document.createElement('input');
  input.className = 'viewer-input';
  input.type = 'text';
  input.inputMode = 'numeric';
  input.autocomplete = 'off';
  input.spellcheck = false;
  input.setAttribute('aria-label', label);
  input.title = `${label}，输入后按回车跳转`;
  return input;
}

function setCopyFeedback(button, label, icon, title) {
  button.replaceChildren(iconNode(icon), Object.assign(document.createElement('span'), { textContent: label }));
  button.title = title;
}

/* --------------------------------------------------------------------------
   Image
   -------------------------------------------------------------------------- */

function renderImage({ ext, url, name, container, cleanupFns, stillCurrent }) {
  const viewer = createViewer(container, 'image', ext.toUpperCase() || '图片');
  const { stage, bar, hint } = viewer;
  stage.classList.add('viewer-stage--image');

  const canvas = document.createElement('div');
  canvas.className = 'image-canvas';
  const img = document.createElement('img');
  img.className = 'image-preview';
  img.alt = name ? `${name} 的预览` : '图片预览';
  img.decoding = 'async';
  img.loading = 'eager';
  img.draggable = false;
  canvas.appendChild(img);
  stage.appendChild(canvas);

  const zoomGroup = viewerGroup('图片缩放');
  zoomGroup.className = 'viewer-group viewer-controls';
  const readout = document.createElement('span');
  readout.className = 'viewer-readout';
  readout.textContent = '100%';
  const zoomOut = viewerButton({
    icon: 'minus', label: '缩小', title: '缩小',
    onClick: () => stepZoom(-1),
  });
  const zoomIn = viewerButton({
    icon: 'plus', label: '放大', title: '放大',
    onClick: () => stepZoom(1),
  });
  const fitButton = viewerButton({
    text: '适应', title: '适应窗口', className: 'is-text',
    onClick: () => { applyFit(); },
  });
  const actualButton = viewerButton({
    text: '1:1', title: '实际大小 (100%)', className: 'is-text',
    onClick: () => { fit = false; scale = 1; apply(); },
  });
  zoomGroup.append(zoomOut, readout, zoomIn, fitButton, actualButton);
  bar.appendChild(zoomGroup);

  let ready = false;
  let naturalWidth = 0;
  let naturalHeight = 0;
  let scale = 1;
  let fit = true;
  let resizeObserver = null;

  function fitScale() {
    if (!naturalWidth || !naturalHeight) return 1;
    const availableWidth = Math.max(1, stage.clientWidth - 32);
    const availableHeight = Math.max(1, stage.clientHeight - 32);
    return Math.min(1, availableWidth / naturalWidth, availableHeight / naturalHeight);
  }

  function apply() {
    if (!ready) return;
    const current = fit ? fitScale() : scale;
    if (!fit) scale = clamp(scale, IMAGE_ZOOMS[0], IMAGE_ZOOMS[IMAGE_ZOOMS.length - 1]);
    readout.textContent = `${Math.max(1, Math.round(current * 100))}%`;
    fitButton.setAttribute('aria-pressed', String(fit));
    zoomOut.disabled = current <= IMAGE_ZOOMS[0] + 0.001;
    zoomIn.disabled = current >= IMAGE_ZOOMS[IMAGE_ZOOMS.length - 1] - 0.001;
    if (!naturalWidth || !naturalHeight) {
      img.classList.toggle('image-preview--fit', fit);
      img.style.width = '';
      img.style.height = '';
      return;
    }
    const shown = fit ? current : scale;
    img.style.width = `${naturalWidth * shown}px`;
    img.style.height = `${naturalHeight * shown}px`;
  }

  function stepZoom(direction) {
    if (!ready) return;
    const current = fit ? fitScale() : scale;
    let next;
    if (direction > 0) next = IMAGE_ZOOMS.find((value) => value > current + 0.001) ?? IMAGE_ZOOMS[IMAGE_ZOOMS.length - 1];
    else next = [...IMAGE_ZOOMS].reverse().find((value) => value < current - 0.001) ?? IMAGE_ZOOMS[0];
    fit = false;
    scale = next;
    apply();
  }

  function applyFit() {
    if (!ready) return;
    fit = true;
    apply();
  }

  function disableControls() {
    zoomOut.disabled = true;
    zoomIn.disabled = true;
    fitButton.disabled = true;
    actualButton.disabled = true;
  }

  disableControls();
  fitButton.setAttribute('aria-pressed', 'true');

  img.addEventListener('load', () => {
    if (!stillCurrent()) return;
    ready = true;
    naturalWidth = img.naturalWidth || 0;
    naturalHeight = img.naturalHeight || 0;
    if (naturalWidth && naturalHeight) hint.textContent = `${naturalWidth} × ${naturalHeight}`;
    zoomOut.disabled = false;
    zoomIn.disabled = false;
    fitButton.disabled = false;
    actualButton.disabled = false;
    apply();
  }, { once: true });
  img.addEventListener('error', () => {
    if (!stillCurrent()) return;
    disableControls();
    hint.textContent = '';
    fallback(stage, '图片加载失败', '请稍后重试，或下载查看。');
  }, { once: true });
  img.addEventListener('dblclick', () => {
    if (!ready) return;
    if (fit) { fit = false; scale = 1; apply(); } else { fit = true; apply(); }
  });
  img.src = url;

  resizeObserver = new ResizeObserver(() => {
    if (ready && fit && stillCurrent()) apply();
  });
  resizeObserver.observe(stage);
  cleanupFns.push(() => resizeObserver?.disconnect());
}

/* --------------------------------------------------------------------------
   Video / audio
   -------------------------------------------------------------------------- */

function renderMedia({ ext, url, type, container, cleanupFns, stillCurrent }) {
  const isVideo = type === 'video';
  const viewer = createViewer(container, isVideo ? 'video' : 'audio', ext.toUpperCase() || (isVideo ? '视频' : '音频'));
  const { stage, hint } = viewer;
  stage.classList.add('viewer-stage--media');

  const media = document.createElement(isVideo ? 'video' : 'audio');
  media.className = isVideo ? 'video-preview' : 'audio-preview';
  media.controls = true;
  media.preload = 'metadata';
  if (isVideo) {
    media.playsInline = true;
    media.setAttribute('playsinline', '');
  }
  media.addEventListener('error', () => {
    if (!stillCurrent()) return;
    hint.textContent = '';
    fallback(stage, isVideo ? '视频无法播放' : '音频无法播放', '浏览器可能不支持这个格式，请下载查看。');
  }, { once: true });
  media.src = url;
  stage.appendChild(media);

  cleanupFns.push(() => {
    try {
      media.pause();
      media.removeAttribute('src');
      media.load();
    } catch {
      // The element may already have been removed.
    }
  });
}

/* --------------------------------------------------------------------------
   Text and highlighted code
   -------------------------------------------------------------------------- */

function countLines(text) {
  if (!text) return 0;
  return text.replace(/\r\n/g, '\n').replace(/\n$/, '').split('\n').length;
}

function renderText({ ext, url, size, container, cleanupFns, stillCurrent }) {
  const isCode = CODE_EXTS.has(ext);
  const language = LANGUAGE_BY_EXT[ext] || null;
  const viewer = createViewer(container, isCode ? 'code' : 'text', ext.toUpperCase() || '文本');
  const { stage, bar, hint } = viewer;
  stage.classList.add('viewer-stage--code');

  if (size && size > MAX_TEXT_BYTES) {
    hint.textContent = '文件较大';
    fallback(stage, '文本文件较大', '超过 2 MB，请下载后查看。');
    return;
  }

  const actions = viewerGroup('文本操作');
  actions.className = 'viewer-group viewer-controls';
  const copyButton = viewerButton({
    icon: 'copy', text: '复制', title: '复制全部文本', label: '复制全部文本',
    onClick: () => { void handleCopy(); },
  });
  copyButton.disabled = true;
  actions.appendChild(copyButton);
  bar.appendChild(actions);

  const abort = new AbortController();
  cleanupFns.push(() => abort.abort());
  let feedbackTimer = 0;
  let loadedText = '';
  cleanupFns.push(() => window.clearTimeout(feedbackTimer));

  async function handleCopy() {
    if (!loadedText) return;
    const ok = await copyText(loadedText);
    window.clearTimeout(feedbackTimer);
    if (ok) {
      setCopyFeedback(copyButton, '已复制', 'check', '已复制');
      copyButton.setAttribute('aria-label', '已复制');
    } else {
      setCopyFeedback(copyButton, '复制失败', 'x', '复制失败');
      copyButton.setAttribute('aria-label', '复制失败');
    }
    feedbackTimer = window.setTimeout(() => {
      setCopyFeedback(copyButton, '复制', 'copy', '复制全部文本');
      copyButton.setAttribute('aria-label', '复制全部文本');
    }, 1600);
  }

  void (async () => {
    try {
      let response;
      try {
        response = await fetch(url, { signal: abort.signal });
      } catch (error) {
        if (error && error.name === 'AbortError') return;
        throw new Error('读取文件失败');
      }
      if (!stillCurrent()) return;
      if (!response.ok) throw new Error(`读取文件失败（HTTP ${response.status}）`);
      const text = await response.text();
      if (!stillCurrent()) return;
      loadedText = text;

      let highlighted = null;
      if (language) {
        try {
          await loadScript('highlight');
          const hljs = window.hljs;
          if (hljs && hljs.getLanguage(language)) {
            highlighted = hljs.highlight(text, { language, ignoreIllegals: true }).value;
          }
        } catch {
          highlighted = null;
        }
        if (!stillCurrent()) return;
      }

      const lines = countLines(text);
      hint.textContent = `${isCode ? '代码' : '文本'} · ${lines} 行`;

      const canvas = document.createElement('div');
      canvas.className = `code-canvas ${isCode ? 'is-code' : 'is-text'}`;
      const pre = document.createElement('pre');
      pre.className = `text-preview${isCode ? ' code-preview' : ''}`;
      const code = document.createElement('code');
      if (highlighted !== null) {
        code.className = `hljs language-${language}`;
        code.innerHTML = highlighted;
      } else {
        code.textContent = text;
      }
      pre.appendChild(code);
      canvas.appendChild(pre);
      stage.replaceChildren(canvas);
      copyButton.disabled = false;
    } catch (error) {
      if (!stillCurrent() || (error && error.name === 'AbortError')) return;
      copyButton.disabled = true;
      hint.textContent = '';
      fallback(stage, isCode ? '代码加载失败' : '文本加载失败', `${errorDetail(error, '读取文件失败')}。请下载后查看。`);
    }
  })();
}

/* --------------------------------------------------------------------------
   Word (.docx)
   -------------------------------------------------------------------------- */

function renderWord({ ext, url, container, cleanupFns, stillCurrent }) {
  const viewer = createViewer(container, 'doc', ext.toUpperCase() || 'DOCX');
  const { stage, bar, hint } = viewer;
  stage.classList.add('viewer-stage--doc');

  if (ext === 'doc') {
    hint.textContent = '旧版格式';
    fallback(stage, '无法在线预览', '旧版 .doc 文件无法在浏览器中还原，请下载后用 Word 打开。');
    return;
  }

  const zoomGroup = viewerGroup('Word 缩放');
  zoomGroup.className = 'viewer-group viewer-controls';
  const readout = document.createElement('span');
  readout.className = 'viewer-readout';
  readout.textContent = '100%';
  const zoomOut = viewerButton({ icon: 'minus', label: '缩小', title: '缩小', onClick: () => stepZoom(-1) });
  const zoomIn = viewerButton({ icon: 'plus', label: '放大', title: '放大', onClick: () => stepZoom(1) });
  const fitButton = viewerButton({ text: '适应宽度', title: '适应宽度', className: 'is-text', onClick: () => applyFit() });
  const actualButton = viewerButton({ text: '100%', title: '实际大小 (100%)', className: 'is-text', onClick: () => applyZoom(1, false) });
  zoomGroup.append(zoomOut, readout, zoomIn, fitButton, actualButton);
  bar.appendChild(zoomGroup);

  let wrapper = null;
  let basePageWidth = 0;
  let zoom = 1;
  let fitMode = true;
  let zoomReady = false;
  let resizeObserver = null;

  function disableZoom() {
    zoomOut.disabled = true;
    zoomIn.disabled = true;
    fitButton.disabled = true;
    actualButton.disabled = true;
  }

  function syncButtons() {
    zoomOut.disabled = !zoomReady || zoom <= DOC_MIN_ZOOM + 0.001;
    zoomIn.disabled = !zoomReady || zoom >= DOC_MAX_ZOOM - 0.001;
    fitButton.disabled = !zoomReady;
    actualButton.disabled = !zoomReady;
    fitButton.setAttribute('aria-pressed', String(fitMode));
    readout.textContent = `${Math.round(zoom * 100)}%`;
  }

  function computeFit() {
    if (!basePageWidth) return 1;
    const available = Math.max(1, stage.clientWidth - 2);
    return clamp(available / (basePageWidth + 48), DOC_MIN_ZOOM, 1);
  }

  function applyZoom(next, fit) {
    zoom = clamp(next, DOC_MIN_ZOOM, DOC_MAX_ZOOM);
    fitMode = fit;
    if (wrapper) wrapper.style.zoom = String(zoom);
    syncButtons();
  }

  function applyFit() {
    if (!zoomReady) return;
    applyZoom(computeFit(), true);
  }

  function stepZoom(direction) {
    if (!zoomReady) return;
    let next;
    if (direction > 0) next = DOC_ZOOMS.find((value) => value > zoom + 0.001) ?? DOC_MAX_ZOOM;
    else next = [...DOC_ZOOMS].reverse().find((value) => value < zoom - 0.001) ?? DOC_MIN_ZOOM;
    applyZoom(next, false);
  }

  disableZoom();
  fitButton.setAttribute('aria-pressed', 'true');

  const abort = new AbortController();
  cleanupFns.push(() => abort.abort());

  void (async () => {
    try {
      const buffer = await fetchBuffer(url, abort.signal);
      if (!stillCurrent()) return;
      await loadScript('jszip');
      await loadScript('docx');
      if (!window.docx) throw new Error('Word 预览组件未就绪');
      if (!stillCurrent()) return;

      const docEl = document.createElement('div');
      docEl.className = 'office-doc';
      stage.replaceChildren(docEl);
      await window.docx.renderAsync(buffer, docEl, undefined, {
        className: 'docx',
        inWrapper: true,
        breakPages: true,
        ignoreLastRenderedPageBreak: false,
        renderHeaders: true,
        renderFooters: true,
        renderFootnotes: true,
        renderEndnotes: true,
        useBase64URL: false,
      });
      if (!stillCurrent()) return;

      wrapper = docEl.querySelector('.docx-wrapper');
      const sections = docEl.querySelectorAll('section.docx');
      hint.textContent = `Word 文档 · ${sections.length} 页`;

      if (wrapper && sections.length) {
        basePageWidth = sections[0].getBoundingClientRect().width;
        zoomReady = true;
        applyZoom(computeFit(), true);
        resizeObserver = new ResizeObserver(() => {
          if (!zoomReady || !fitMode || !stillCurrent()) return;
          const target = computeFit();
          if (Math.abs(target - zoom) > 0.01) applyZoom(target, true);
        });
        resizeObserver.observe(stage);
        cleanupFns.push(() => resizeObserver?.disconnect());
      }
    } catch (error) {
      if (!stillCurrent() || (error && error.name === 'AbortError')) return;
      disableZoom();
      hint.textContent = '';
      fallback(stage, 'Word 文档加载失败', `${errorDetail(error, '无法读取这个文档')}。请下载后查看。`);
    }
  })();
}

/* --------------------------------------------------------------------------
   Excel (.xls / .xlsx)
   -------------------------------------------------------------------------- */

function sanitizeSheetTable(table) {
  table.querySelectorAll('script, iframe, object, embed, link, meta, style, base, form, input, button, textarea, select, video, audio, source').forEach((node) => node.remove());
  for (const node of table.querySelectorAll('*')) {
    for (const attribute of [...node.attributes]) {
      const name = attribute.name.toLowerCase();
      const value = attribute.value;
      if (name.startsWith('on')) {
        node.removeAttribute(attribute.name);
      } else if (name === 'id') {
        // SheetJS gives every cell an sjs-* id; repeated sheets would otherwise
        // produce duplicate ids across hidden panels.
        node.removeAttribute(attribute.name);
      } else if (name === 'style' && /url\s*\(|expression\s*\(/i.test(value)) {
        node.removeAttribute(attribute.name);
      } else if ((name === 'href' || name === 'src' || name === 'xlink:href') && /^\s*(javascript|data):/i.test(value)) {
        node.removeAttribute(attribute.name);
      }
    }
  }
  for (const link of table.querySelectorAll('a[target]')) {
    link.setAttribute('rel', 'noopener noreferrer');
  }
  table.classList.add('sheet-table');
  return table;
}

function renderSheet({ ext, url, container, cleanupFns, stillCurrent }) {
  const viewer = createViewer(container, 'sheet', ext.toUpperCase() || 'XLSX');
  const { stage, bar, hint } = viewer;
  stage.classList.add('viewer-stage--sheet');
  stage.replaceChildren(loadingElement('正在读取工作表…'));

  const abort = new AbortController();
  cleanupFns.push(() => abort.abort());

  void (async () => {
    try {
      const buffer = await fetchBuffer(url, abort.signal);
      if (!stillCurrent()) return;
      await loadScript('xlsx');
      if (!window.XLSX) throw new Error('表格预览组件未就绪');
      if (!stillCurrent()) return;
      const workbook = window.XLSX.read(buffer, { type: 'array' });
      const names = Array.isArray(workbook.SheetNames) ? workbook.SheetNames : [];
      if (!names.length) throw new Error('工作簿为空');

      const uid = ++viewerUid;
      const tabs = document.createElement('div');
      tabs.className = 'sheet-tabs viewer-controls';
      tabs.setAttribute('role', 'tablist');
      tabs.setAttribute('aria-label', '工作表');

      const host = document.createElement('div');
      host.className = 'office-sheet';
      const panels = [];
      const dims = names.map((sheetName) => {
        const sheet = workbook.Sheets[sheetName];
        let rows = 0;
        let cols = 0;
        if (sheet && sheet['!ref']) {
          try {
            const range = window.XLSX.utils.decode_range(sheet['!ref']);
            rows = Math.max(0, range.e.r - range.s.r + 1);
            cols = Math.max(0, range.e.c - range.s.c + 1);
          } catch {
            rows = 0;
            cols = 0;
          }
        }
        return { rows, cols };
      });
      const tabsList = [];

      names.forEach((sheetName, index) => {
        const tab = document.createElement('button');
        tab.type = 'button';
        tab.className = 'sheet-tab';
        tab.id = `sheet-tab-${uid}-${index}`;
        tab.setAttribute('role', 'tab');
        tab.setAttribute('aria-controls', `sheet-panel-${uid}-${index}`);
        tab.setAttribute('aria-selected', index === 0 ? 'true' : 'false');
        tab.tabIndex = index === 0 ? 0 : -1;
        tab.textContent = sheetName || `Sheet${index + 1}`;
        tab.title = sheetName || `Sheet${index + 1}`;
        tab.addEventListener('click', () => activate(index, true));
        tabsList.push(tab);
        tabs.appendChild(tab);

        const panel = document.createElement('div');
        panel.className = 'sheet-panel';
        panel.id = `sheet-panel-${uid}-${index}`;
        panel.setAttribute('role', 'tabpanel');
        panel.setAttribute('aria-labelledby', tab.id);
        panel.hidden = index !== 0;
        panel.dataset.sheetIndex = String(index);
        const tableHost = document.createElement('div');
        tableHost.className = 'sheet-table-wrap';
        panel.appendChild(tableHost);
        panels.push({ panel, tableHost, rendered: false, failed: false });
        host.appendChild(panel);
      });

      tabs.addEventListener('keydown', (event) => {
        const keys = ['ArrowLeft', 'ArrowRight', 'Home', 'End'];
        if (!keys.includes(event.key)) return;
        event.preventDefault();
        const current = tabsList.findIndex((tab) => tab.getAttribute('aria-selected') === 'true');
        let next = current;
        if (event.key === 'ArrowLeft') next = (current - 1 + tabsList.length) % tabsList.length;
        else if (event.key === 'ArrowRight') next = (current + 1) % tabsList.length;
        else if (event.key === 'Home') next = 0;
        else if (event.key === 'End') next = tabsList.length - 1;
        activate(next, true);
        tabsList[next]?.focus();
      });

      bar.appendChild(tabs);
      stage.replaceChildren(host);

      function renderSheetTable(index) {
        const entry = panels[index];
        if (!entry || entry.rendered || entry.failed) return;
        entry.rendered = true;
        const sheet = workbook.Sheets[names[index]];
        try {
          if (!sheet) throw new Error('empty');
          const html = window.XLSX.utils.sheet_to_html(sheet);
          const parsed = new DOMParser().parseFromString(html, 'text/html');
          const table = parsed.querySelector('table');
          if (!table) throw new Error('empty');
          sanitizeSheetTable(table);
          entry.tableHost.replaceChildren(document.importNode(table, true));
        } catch {
          entry.failed = true;
          const empty = document.createElement('p');
          empty.className = 'sheet-empty';
          empty.textContent = dims[index].rows ? '这个工作表无法显示。' : '这个工作表是空的。';
          entry.tableHost.replaceChildren(empty);
        }
      }

      function activate(index, focusTab) {
        const target = clamp(index, 0, names.length - 1);
        tabsList.forEach((tab, i) => {
          const active = i === target;
          tab.setAttribute('aria-selected', active ? 'true' : 'false');
          tab.tabIndex = active ? 0 : -1;
        });
        panels.forEach((entry, i) => {
          entry.panel.hidden = i !== target;
        });
        renderSheetTable(target);
        const activeDims = dims[target];
        const sheetLabel = names.length > 1 ? `工作表 ${target + 1} / ${names.length}` : '1 个工作表';
        hint.textContent = activeDims.rows
          ? `${sheetLabel} · ${activeDims.rows} 行 × ${activeDims.cols} 列`
          : sheetLabel;
        stage.scrollTo({ top: 0, left: 0 });
        if (focusTab) tabsList[target]?.focus();
      }

      activate(0, false);
    } catch (error) {
      if (!stillCurrent() || (error && error.name === 'AbortError')) return;
      hint.textContent = '';
      fallback(stage, 'Excel 加载失败', `${errorDetail(error, '无法读取这个工作簿')}。请下载后查看。`);
    }
  })();
}

/* --------------------------------------------------------------------------
   PowerPoint (.pptx)
   -------------------------------------------------------------------------- */

async function readSlideRatio(buffer) {
  try {
    await loadScript('jszip');
    if (!window.JSZip) return SLIDE_FALLBACK_RATIO;
    const zip = await window.JSZip.loadAsync(buffer);
    const file = zip.file('ppt/presentation.xml');
    if (!file) return SLIDE_FALLBACK_RATIO;
    const xml = await file.async('string');
    const tag = xml.match(/<(?:[A-Za-z0-9_]+:)?sldSz\b[^>]*>/);
    if (!tag) return SLIDE_FALLBACK_RATIO;
    const cx = Number((tag[0].match(/\bcx="(\d+)"/) || [])[1]);
    const cy = Number((tag[0].match(/\bcy="(\d+)"/) || [])[1]);
    if (!(cx > 0 && cy > 0)) return SLIDE_FALLBACK_RATIO;
    return clamp(cy / cx, 0.3, 2.5);
  } catch {
    return SLIDE_FALLBACK_RATIO;
  }
}

function renderSlides({ ext, url, container, cleanupFns, stillCurrent }) {
  const viewer = createViewer(container, 'ppt', ext.toUpperCase() || 'PPTX');
  const { stage, bar, hint } = viewer;
  stage.classList.add('viewer-stage--ppt');
  stage.replaceChildren(loadingElement('正在解码幻灯片…'));

  const pager = viewerGroup('幻灯片翻页');
  pager.className = 'viewer-group viewer-controls';
  const prevButton = viewerButton({ icon: 'chevron-left', label: '上一页', title: '上一页', onClick: () => goTo(currentSlide - 1) });
  const pageInput = pagerInput('幻灯片页码');
  const totalLabel = document.createElement('span');
  totalLabel.className = 'viewer-total';
  totalLabel.textContent = '/ —';
  const nextButton = viewerButton({ icon: 'chevron-right', label: '下一页', title: '下一页', onClick: () => goTo(currentSlide + 1) });
  pager.append(prevButton, pageInput, totalLabel, nextButton);
  bar.appendChild(pager);

  let instance = null;
  let module = null;
  let buffer = null;
  let ratio = SLIDE_FALLBACK_RATIO;
  let totalSlides = 0;
  let currentSlide = 1;
  let widthAtMount = 0;
  let ready = false;
  let mountToken = 0;
  let remounting = false;
  let resizeTimer = 0;
  let resizeObserver = null;

  function disablePager() {
    prevButton.disabled = true;
    nextButton.disabled = true;
    pageInput.disabled = true;
  }

  function syncPager() {
    pageInput.value = document.activeElement === pageInput ? pageInput.value : String(currentSlide || 1);
    totalLabel.textContent = `/ ${totalSlides || '—'}`;
    prevButton.disabled = !ready || currentSlide <= 1;
    nextButton.disabled = !ready || currentSlide >= totalSlides;
    pageInput.disabled = !ready || totalSlides === 0;
  }

  function computeWidth() {
    return Math.max(280, Math.min(stage.clientWidth - 32, 1180));
  }

  function goTo(value) {
    if (!ready || !instance || !totalSlides) return;
    const target = clamp(Math.round(Number(value) || 1), 1, totalSlides);
    try {
      instance.renderSingleSlide(target - 1);
    } catch {
      fallback(stage, '幻灯片无法显示', '这一页可能包含无法解析的内容。请下载后查看。');
      ready = false;
      disablePager();
      return;
    }
    currentSlide = target;
    syncPager();
  }

  function jumpFromInput() {
    const value = Number.parseInt(pageInput.value, 10);
    if (!Number.isFinite(value)) {
      pageInput.value = String(currentSlide || 1);
      return;
    }
    goTo(value);
  }

  pageInput.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      jumpFromInput();
    }
  });
  pageInput.addEventListener('change', jumpFromInput);
  pageInput.addEventListener('blur', () => {
    if (ready) pageInput.value = String(currentSlide || 1);
  });
  disablePager();

  async function mount(targetSlide, showLoading) {
    if (!buffer || !module || !stillCurrent()) return;
    const token = ++mountToken;
    if (showLoading) stage.replaceChildren(loadingElement('正在渲染幻灯片…'));
    try {
      instance?.destroy?.();
    } catch {
      // Ignore cleanup errors from an already destroyed instance.
    }
    instance = null;
    ready = false;
    disablePager();

    const width = computeWidth();
    const height = Math.round(width * ratio);
    const host = document.createElement('div');
    host.className = 'office-ppt';
    host.style.minHeight = `${height}px`;
    stage.replaceChildren(host);
    const inst = module.init(host, { width, height, mode: 'slide' });
    instance = inst;
    await inst.preview(buffer);
    if (token !== mountToken || !stillCurrent()) {
      try { inst.destroy?.(); } catch { /* ignore */ }
      return;
    }
    totalSlides = inst.slideCount || 0;
    if (!totalSlides) throw new Error('演示文稿为空');
    currentSlide = clamp(targetSlide, 1, totalSlides);
    if (currentSlide !== 1) inst.renderSingleSlide(currentSlide - 1);
    widthAtMount = width;
    ready = true;
    hint.textContent = `共 ${totalSlides} 页`;
    syncPager();
  }

  function remountForWidth() {
    if (remounting || !ready || !instance || !stillCurrent()) return;
    const width = computeWidth();
    if (Math.abs(width - widthAtMount) < 64) return;
    remounting = true;
    const target = currentSlide;
    void mount(target, false).catch((error) => {
      if (!stillCurrent()) return;
      hint.textContent = '';
      disablePager();
      fallback(stage, 'PPT 加载失败', `${errorDetail(error, '无法读取这个演示文稿')}。请下载后查看。`);
    }).finally(() => {
      remounting = false;
    });
  }

  const abort = new AbortController();
  cleanupFns.push(() => abort.abort());
  cleanupFns.push(() => {
    window.clearTimeout(resizeTimer);
    resizeObserver?.disconnect();
    try { instance?.destroy?.(); } catch { /* ignore */ }
  });

  void (async () => {
    try {
      buffer = await fetchBuffer(url, abort.signal);
      if (!stillCurrent()) return;
      ratio = await readSlideRatio(buffer);
      if (!stillCurrent()) return;
      module = await import(VENDOR.pptx);
      if (!stillCurrent()) return;
      await mount(1, true);
      if (!stillCurrent()) return;
      resizeObserver = new ResizeObserver(() => {
        if (!ready) return;
        window.clearTimeout(resizeTimer);
        resizeTimer = window.setTimeout(remountForWidth, 250);
      });
      resizeObserver.observe(stage);
    } catch (error) {
      if (!stillCurrent() || (error && error.name === 'AbortError')) return;
      hint.textContent = '';
      disablePager();
      fallback(stage, 'PPT 加载失败', `${errorDetail(error, '无法读取这个演示文稿')}。请下载后查看。`);
    }
  })();
}

/* --------------------------------------------------------------------------
   PDF (PDF.js)
   -------------------------------------------------------------------------- */

let pdfjsPromise = null;

function loadPdfJs() {
  if (!pdfjsPromise) {
    pdfjsPromise = import(`${VENDOR.pdfjs}/pdf.min.mjs`).then((pdfjs) => {
      pdfjs.GlobalWorkerOptions.workerSrc = `${VENDOR.pdfjs}/pdf.worker.min.mjs`;
      pdfjs.GlobalWorkerOptions.rendererSrc = `${VENDOR.pdfjs}/pdf.renderer.min.mjs`;
      return pdfjs;
    }).catch((error) => {
      pdfjsPromise = null;
      throw error;
    });
  }
  return pdfjsPromise;
}

function renderPdf({ ext, url, name, container, cleanupFns, stillCurrent }) {
  const viewer = createViewer(container, 'pdf', ext.toUpperCase() || 'PDF');
  const { stage, bar, hint } = viewer;
  stage.classList.add('viewer-stage--pdf');
  stage.replaceChildren(loadingElement('正在载入 PDF…'));

  const pager = viewerGroup('PDF 翻页');
  const prevButton = viewerButton({ icon: 'chevron-left', label: '上一页', title: '上一页', onClick: () => goToPage(currentPage - 1) });
  const pageInput = pagerInput('页码');
  const totalLabel = document.createElement('span');
  totalLabel.className = 'viewer-total';
  totalLabel.textContent = '/ —';
  const nextButton = viewerButton({ icon: 'chevron-right', label: '下一页', title: '下一页', onClick: () => goToPage(currentPage + 1) });
  pager.append(prevButton, pageInput, totalLabel, nextButton);

  const zoomGroup = viewerGroup('PDF 缩放');
  const zoomOut = viewerButton({ icon: 'minus', label: '缩小', title: '缩小', onClick: () => stepZoom(-1) });
  const zoomReadout = document.createElement('span');
  zoomReadout.className = 'viewer-readout';
  zoomReadout.textContent = '100%';
  const zoomIn = viewerButton({ icon: 'plus', label: '放大', title: '放大', onClick: () => stepZoom(1) });
  const fitButton = viewerButton({ text: '适应宽度', title: '适应宽度', className: 'is-text', onClick: () => applyFit() });
  zoomGroup.append(zoomOut, zoomReadout, zoomIn, fitButton);

  const openGroup = viewerGroup('打开方式');
  openGroup.append(viewerLink({ icon: 'external', label: '在新标签页打开 PDF', title: '在新标签页打开（可使用浏览器的查找和链接）', href: url }));

  const controls = document.createElement('div');
  controls.className = 'viewer-controls';
  controls.append(pager, zoomGroup, openGroup);
  bar.appendChild(controls);

  let pdfjs = null;
  let loadingTask = null;
  let pdfDoc = null;
  let pages = [];
  let pageEls = [];
  let pageHost = null;
  let observer = null;
  let resizeObserver = null;
  let baseWidth = 0;
  let baseHeight = 0;
  let scale = 1;
  let fitMode = true;
  let currentPage = 1;
  let totalPages = 0;
  let ready = false;
  let destroyed = false;
  let scrollRaf = 0;
  let resizeRaf = 0;
  let observeQueued = false;

  const rendered = new Set();
  const rendering = new Set();
  const renderTasks = new Map();
  const textLayers = new Map();

  function disableControls() {
    prevButton.disabled = true;
    nextButton.disabled = true;
    pageInput.disabled = true;
    zoomOut.disabled = true;
    zoomIn.disabled = true;
    fitButton.disabled = true;
  }

  function cancelRendering() {
    for (const task of renderTasks.values()) {
      try { task.cancel(); } catch { /* ignore */ }
    }
    renderTasks.clear();
    for (const entry of textLayers.values()) {
      try { entry.layer.cancel(); } catch { /* ignore */ }
    }
    textLayers.clear();
    rendered.clear();
    rendering.clear();
  }

  function stopLoadingTask() {
    const task = loadingTask;
    loadingTask = null;
    if (!task) return;
    try {
      const result = task.destroy();
      if (result && typeof result.catch === 'function') result.catch(() => {});
    } catch {
      // The task may already be destroyed.
    }
  }

  function cleanup() {
    destroyed = true;
    if (scrollRaf) cancelAnimationFrame(scrollRaf);
    if (resizeRaf) cancelAnimationFrame(resizeRaf);
    observer?.disconnect();
    resizeObserver?.disconnect();
    observer = null;
    resizeObserver = null;
    cancelRendering();
    stopLoadingTask();
    pdfDoc = null;
    pages = [];
    pageEls = [];
    pageHost = null;
  }
  cleanupFns.push(cleanup);

  function computeFit() {
    if (!baseWidth) return 1;
    const available = Math.max(1, stage.clientWidth - PDF_PADDING);
    return clamp(available / baseWidth, PDF_ZOOMS[0], PDF_ZOOMS[PDF_ZOOMS.length - 1]);
  }

  function syncZoom() {
    zoomReadout.textContent = `${Math.round((scale / PDF_PERCENT) * 100)}%`;
    zoomOut.disabled = !ready || scale <= PDF_ZOOMS[0] + 0.001;
    zoomIn.disabled = !ready || scale >= PDF_ZOOMS[PDF_ZOOMS.length - 1] - 0.001;
    fitButton.disabled = !ready;
    fitButton.setAttribute('aria-pressed', String(fitMode));
  }

  function syncPager() {
    if (document.activeElement !== pageInput) pageInput.value = String(currentPage || 1);
    totalLabel.textContent = `/ ${totalPages || '—'}`;
    prevButton.disabled = !ready || currentPage <= 1;
    nextButton.disabled = !ready || currentPage >= totalPages;
    pageInput.disabled = !ready || totalPages === 0;
  }

  function layoutPages() {
    for (let index = 0; index < pages.length; index += 1) {
      const viewport = pages[index]
        ? pages[index].getViewport({ scale })
        : { width: baseWidth * scale, height: baseHeight * scale };
      const el = pageEls[index];
      el.style.width = `${viewport.width}px`;
      el.style.height = `${viewport.height}px`;
      el.style.setProperty('--scale-factor', String(scale));
      el.replaceChildren();
      el.classList.remove('is-rendered', 'is-rendering');
      el.removeAttribute('aria-busy');
    }
  }

  function observePages() {
    if (!observer) return;
    for (const el of pageEls) {
      observer.unobserve(el);
      observer.observe(el);
    }
  }

  function applyScale(next, fit) {
    const target = clamp(next, PDF_ZOOMS[0], PDF_ZOOMS[PDF_ZOOMS.length - 1]);
    if (Math.abs(target - scale) < 0.0005 && fitMode === fit) return;
    scale = target;
    fitMode = fit;
    cancelRendering();
    layoutPages();
    syncZoom();
    observePages();
    updateCurrentPage();
  }

  function applyFit() {
    if (!ready) return;
    applyScale(computeFit(), true);
  }

  function stepZoom(direction) {
    if (!ready) return;
    let next;
    if (direction > 0) next = PDF_ZOOMS.find((value) => value > scale + 0.001) ?? PDF_ZOOMS[PDF_ZOOMS.length - 1];
    else next = [...PDF_ZOOMS].reverse().find((value) => value < scale - 0.001) ?? PDF_ZOOMS[0];
    applyScale(next, false);
  }

  function updateCurrentPage() {
    if (!totalPages || !stage.isConnected) return;
    const stageRect = stage.getBoundingClientRect();
    const probe = stageRect.top + Math.min(stageRect.height * 0.35, 220);
    let page = totalPages;
    for (let index = 0; index < pageEls.length; index += 1) {
      if (pageEls[index].getBoundingClientRect().bottom > probe) {
        page = index + 1;
        break;
      }
    }
    if (page !== currentPage) {
      currentPage = page;
      syncPager();
    }
  }

  function goToPage(value) {
    if (!ready || !totalPages) return;
    const target = clamp(Math.round(Number(value) || 1), 1, totalPages);
    const el = pageEls[target - 1];
    if (!el) return;
    const top = stage.scrollTop + el.getBoundingClientRect().top - stage.getBoundingClientRect().top - 12;
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    // Long jumps are instant; smooth scrolling across dozens of pages feels slow
    // and makes the current-page indicator lag behind.
    const instant = reduce || Math.abs(top - stage.scrollTop) > stage.clientHeight * 3;
    stage.scrollTo({ top: Math.max(0, top), behavior: instant ? 'auto' : 'smooth' });
    currentPage = target;
    syncPager();
    void renderPage(target - 1);
    observePages();
  }

  async function renderPage(index) {
    if (destroyed || !stillCurrent() || rendered.has(index) || rendering.has(index)) return;
    const el = pageEls[index];
    if (!el || !pdfDoc || !pdfjs) return;
    const myScale = scale;
    rendering.add(index);
    el.classList.add('is-rendering');
    el.setAttribute('aria-busy', 'true');

    let task = null;
    try {
      // Canvas and text layers are built only when a page approaches the viewport.
      let page = pages[index];
      if (!page) {
        page = await pdfDoc.getPage(index + 1);
        if (destroyed || !stillCurrent() || myScale !== scale) return;
        pages[index] = page;
      }
      const viewport = page.getViewport({ scale: myScale });
      el.style.width = `${viewport.width}px`;
      el.style.height = `${viewport.height}px`;
      const pixelRatio = Math.min(window.devicePixelRatio || 1, 2);
      const canvas = document.createElement('canvas');
      canvas.className = 'pdf-canvas';
      canvas.width = Math.max(1, Math.floor(viewport.width * pixelRatio));
      canvas.height = Math.max(1, Math.floor(viewport.height * pixelRatio));
      canvas.style.width = `${viewport.width}px`;
      canvas.style.height = `${viewport.height}px`;
      canvas.setAttribute('aria-hidden', 'true');
      const textDiv = document.createElement('div');
      textDiv.className = 'textLayer';
      el.replaceChildren(canvas, textDiv);

      // The canvas is sized for the device pixel ratio, so the PDF.js renderer
      // needs the matching extra transform (the viewer does the same).
      const transform = pixelRatio !== 1 ? [pixelRatio, 0, 0, pixelRatio, 0, 0] : null;
      task = page.render({ canvas, viewport, transform, background: '#ffffff' });
      renderTasks.set(index, task);
      await task.promise;
      if (destroyed || !stillCurrent() || myScale !== scale) return;

      const textLayer = new pdfjs.TextLayer({
        textContentSource: page.streamTextContent({ includeMarkedContent: true, disableNormalization: true }),
        container: textDiv,
        viewport,
      });
      textLayers.set(index, { layer: textLayer, div: textDiv });
      await textLayer.render();
      if (destroyed || !stillCurrent() || myScale !== scale) return;
      const end = document.createElement('div');
      end.className = 'endOfContent';
      textDiv.appendChild(end);
      rendered.add(index);
      el.classList.add('is-rendered');
    } catch (error) {
      if (error && (error.name === 'RenderingCancelledException' || error.name === 'AbortException')) return;
      if (destroyed || !stillCurrent() || myScale !== scale) return;
      if (!el.querySelector('.pdf-page-error')) {
        const note = document.createElement('p');
        note.className = 'pdf-page-error';
        note.textContent = '这一页无法显示';
        el.appendChild(note);
      }
    } finally {
      if (renderTasks.get(index) === task) renderTasks.delete(index);
      rendering.delete(index);
      if (!destroyed && el.isConnected && myScale === scale) {
        el.classList.remove('is-rendering');
        el.removeAttribute('aria-busy');
      }
    }
  }

  function releasePage(index) {
    if (rendering.has(index)) return;
    const el = pageEls[index];
    if (!el) return;
    const entry = textLayers.get(index);
    if (entry) {
      try { entry.layer.cancel(); } catch { /* ignore */ }
      textLayers.delete(index);
    }
    el.replaceChildren();
    el.classList.remove('is-rendered');
    rendered.delete(index);
  }

  function onScroll() {
    if (scrollRaf || destroyed) return;
    scrollRaf = requestAnimationFrame(() => {
      scrollRaf = 0;
      if (!destroyed) updateCurrentPage();
    });
  }
  stage.addEventListener('scroll', onScroll, { passive: true });
  cleanupFns.push(() => stage.removeEventListener('scroll', onScroll));

  function jumpFromInput() {
    const value = Number.parseInt(pageInput.value, 10);
    if (!Number.isFinite(value)) {
      pageInput.value = String(currentPage || 1);
      return;
    }
    goToPage(value);
  }
  pageInput.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      jumpFromInput();
    }
  });
  pageInput.addEventListener('change', jumpFromInput);
  pageInput.addEventListener('blur', () => {
    if (ready) pageInput.value = String(currentPage || 1);
  });
  disableControls();

  function showPasswordPrompt(incorrect) {
    if (destroyed || !stillCurrent()) return;
    ready = false;
    disableControls();
    syncZoom();
    hint.textContent = '需要密码';
    const holder = document.createElement('div');
    holder.className = 'pdf-lock';
    const form = document.createElement('form');
    form.className = 'pdf-lock-form';
    form.noValidate = true;
    const icon = iconNode('lock');
    icon.classList.add('pdf-lock-icon');
    const title = document.createElement('h3');
    title.textContent = '这个 PDF 需要密码';
    const lead = document.createElement('p');
    lead.className = 'pdf-lock-lead';
    lead.textContent = incorrect ? '密码不正确，请重新输入。' : '输入打开密码后继续预览。';
    const input = document.createElement('input');
    input.className = 'viewer-input pdf-password';
    input.type = 'password';
    input.autocomplete = 'off';
    input.placeholder = 'PDF 密码';
    input.setAttribute('aria-label', 'PDF 密码');
    const submit = document.createElement('button');
    submit.type = 'submit';
    submit.className = 'btn btn-accent';
    submit.textContent = '解锁';
    form.append(icon, title, lead, input, submit);
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      const password = input.value;
      if (!password) {
        lead.textContent = '请输入密码。';
        input.focus();
        return;
      }
      void openDocument(password);
    });
    holder.appendChild(form);
    stage.replaceChildren(holder);
    input.focus();
  }

  function showPdfError(error) {
    if (destroyed || !stillCurrent()) return;
    ready = false;
    disableControls();
    syncZoom();
    hint.textContent = '加载失败';
    let detail = '无法读取这个 PDF';
    const errorName = error && error.name ? error.name : '';
    if (errorName === 'InvalidPDFException') detail = '文件可能已损坏，或不是有效的 PDF';
    else if (errorName === 'MissingPDFException') detail = '找不到文件，可能已被删除';
    else if (errorName === 'PasswordException') detail = '无法验证 PDF 密码';
    else if (errorName === 'ResponseException' || (error && error.status)) detail = `读取 PDF 失败${error && error.status ? `（HTTP ${error.status}）` : ''}`;
    fallback(stage, 'PDF 加载失败', `${detail}。请下载后查看。`);
  }

  function resetDocument() {
    cancelRendering();
    observer?.disconnect();
    observer = null;
    resizeObserver?.disconnect();
    resizeObserver = null;
    pdfDoc = null;
    pages = [];
    pageEls = [];
    pageHost = null;
    totalPages = 0;
    currentPage = 1;
    ready = false;
    baseWidth = 0;
    baseHeight = 0;
    if (scrollRaf) {
      cancelAnimationFrame(scrollRaf);
      scrollRaf = 0;
    }
    if (resizeRaf) {
      cancelAnimationFrame(resizeRaf);
      resizeRaf = 0;
    }
    disableControls();
  }

  async function prepareDocument(doc) {
    totalPages = doc.numPages;
    if (!totalPages) throw new Error('PDF 没有页面');
    // Resolving page objects is cheap (only page dictionaries are read); it gives
    // every placeholder its exact size, while canvases and text still render on
    // demand around the viewport.
    pages = await Promise.all(Array.from({ length: totalPages }, (_, index) => doc.getPage(index + 1)));
    if (destroyed || !stillCurrent()) return;
    const viewports = pages.map((page) => page.getViewport({ scale: 1 }));
    baseWidth = Math.max(...viewports.map((viewport) => viewport.width));
    baseHeight = Math.max(...viewports.map((viewport) => viewport.height));

    pageHost = document.createElement('div');
    pageHost.className = 'pdf-pages';
    pageEls = pages.map((page, index) => {
      const el = document.createElement('div');
      el.className = 'pdf-page';
      el.dataset.index = String(index);
      el.setAttribute('role', 'group');
      el.setAttribute('aria-label', `第 ${index + 1} 页，共 ${totalPages} 页`);
      pageHost.appendChild(el);
      return el;
    });

    stage.replaceChildren(pageHost);
    totalLabel.textContent = `/ ${totalPages}`;
    pageInput.max = String(totalPages);
    hint.textContent = `共 ${totalPages} 页`;
    scale = computeFit();
    fitMode = true;
    ready = true;
    layoutPages();
    syncZoom();
    syncPager();

    observer = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        const index = Number(entry.target.dataset.index);
        if (!Number.isFinite(index)) continue;
        if (entry.isIntersecting) {
          void renderPage(index);
          continue;
        }
        // Free canvases well outside the reading area. Small scrolls keep pages
        // around; jumping through a 300-page book does not accumulate memory.
        if (rendered.has(index) && !rendering.has(index)) {
          const rect = entry.target.getBoundingClientRect();
          const stageRect = stage.getBoundingClientRect();
          if (rect.bottom < stageRect.top - 1600 || rect.top > stageRect.bottom + 1600) releasePage(index);
        }
      }
    }, { root: stage, rootMargin: '800px 0px' });
    observePages();

    resizeObserver = new ResizeObserver(() => {
      if (!ready || !fitMode || destroyed) return;
      if (resizeRaf) return;
      resizeRaf = requestAnimationFrame(() => {
        resizeRaf = 0;
        if (destroyed || !ready || !fitMode) return;
        const target = computeFit();
        if (Math.abs(target - scale) > 0.005) applyScale(target, true);
      });
    });
    resizeObserver.observe(stage);

    requestAnimationFrame(() => {
      if (destroyed || !ready) return;
      void renderPage(0);
      updateCurrentPage();
    });
  }

  async function openDocument(password) {
    if (destroyed || !stillCurrent()) return;
    stopLoadingTask();
    resetDocument();
    const loader = loadingElement('正在载入 PDF…');
    stage.replaceChildren(loader);
    if (!pdfjs) {
      try {
        pdfjs = await loadPdfJs();
      } catch {
        if (stillCurrent()) showPdfError({ name: 'ComponentError' });
        return;
      }
    }
    if (destroyed || !stillCurrent()) return;

    const task = pdfjs.getDocument({
      url,
      password: password || undefined,
      cMapUrl: `${VENDOR.pdfjs}/cmaps/`,
      cMapPacked: true,
      standardFontDataUrl: `${VENDOR.pdfjs}/standard_fonts/`,
      wasmUrl: `${VENDOR.pdfjs}/wasm/`,
      iccUrl: `${VENDOR.pdfjs}/iccs/`,
      withCredentials: false,
    });
    loadingTask = task;
    task.onProgress = ({ loaded, total }) => {
      if (destroyed || loadingTask !== task) return;
      const text = loader.querySelector('p');
      if (text && total > 0) text.textContent = `正在载入 PDF… ${Math.min(100, Math.round((loaded / total) * 100))}%`;
    };

    try {
      const doc = await task.promise;
      if (destroyed || !stillCurrent() || loadingTask !== task) {
        try { task.destroy(); } catch { /* ignore */ }
        return;
      }
      pdfDoc = doc;
      await prepareDocument(doc);
    } catch (error) {
      if (destroyed || !stillCurrent() || loadingTask !== task) return;
      const name = error && error.name ? error.name : '';
      if (name === 'PasswordException') {
        const code = error && typeof error.code === 'number' ? error.code : 1;
        stopLoadingTask();
        showPasswordPrompt(code === 2);
        return;
      }
      stopLoadingTask();
      showPdfError(error);
    }
  }

  void openDocument();
}

/* --------------------------------------------------------------------------
   Entry point
   -------------------------------------------------------------------------- */

export function renderPreview({ ext, url, container, name, size }) {
  if (!container) return () => {};
  if (typeof container.__viewerCleanup === 'function') {
    try { container.__viewerCleanup(); } catch { /* ignore */ }
    container.__viewerCleanup = null;
  }

  const token = `${Date.now()}-${Math.random()}`;
  container.dataset.renderToken = token;
  let disposed = false;
  const cleanupFns = [];
  const stillCurrent = () => !disposed && container.dataset.renderToken === token;

  function cleanup() {
    if (disposed) return;
    disposed = true;
    for (const fn of cleanupFns.splice(0).reverse()) {
      try { fn(); } catch { /* keep cleaning up */ }
    }
    if (container.__viewerCleanup === cleanup) container.__viewerCleanup = null;
  }
  container.__viewerCleanup = cleanup;

  const extension = String(ext || '').toLowerCase();
  const type = classifyExt(extension);
  const context = { ext: extension, url, container, name, size, cleanupFns, stillCurrent };

  try {
    if (type === 'other' || !url) {
      fallback(container, '无法在线预览', '请下载后查看。');
    } else if (type === 'image') {
      renderImage(context);
    } else if (type === 'video' || type === 'audio') {
      renderMedia({ ...context, type });
    } else if (type === 'text') {
      renderText(context);
    } else if (type === 'office') {
      if (extension === 'docx' || extension === 'doc') renderWord(context);
      else if (extension === 'xls' || extension === 'xlsx') renderSheet(context);
      else if (extension === 'pptx' || extension === 'ppt') {
        if (extension === 'ppt') {
          const viewer = createViewer(container, 'ppt', 'PPT');
          viewer.hint.textContent = '旧版格式';
          fallback(viewer.stage, '无法在线预览', '旧版 .ppt 文件无法在浏览器中还原，请下载后用 PowerPoint 打开。');
        } else {
          renderSlides(context);
        }
      } else {
        fallback(container, '无法在线预览', '请下载后查看。');
      }
    } else if (type === 'pdf') {
      renderPdf(context);
    }
  } catch (error) {
    showError(container, error);
  }

  return cleanup;
}

export { fallback as renderFallback };
