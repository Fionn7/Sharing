// Client-side cover generator (admin only, loaded on demand).
// Renders the first page/sheet/slide (or a content excerpt) with the same
// self-hosted preview libraries, uploads a JPEG to R2, and returns its URL.
import { renderPreview, classifyExt } from './preview.min.js?v=18';

const HTML2CANVAS_PATH = '/assets/vendor/html2canvas/1.4.1/html2canvas.esm.js';
const JSZIP_PATH = '/assets/vendor/jszip/3.10.2/jszip.min.js';
const COVER_W = 640;
const COVER_H = 400;
const MAX_THUMB_BYTES = 500 * 1024;
const MAX_VIDEO_COVER_BYTES = 512 * 1024 * 1024;
const MAX_AUDIO_COVER_BYTES = 12 * 1024 * 1024;
const MAX_ARCHIVE_COVER_BYTES = 25 * 1024 * 1024;
const PDF_MIN_INK = 0.03;
const PDF_PROBE_PAGES = 3;
const FONT_SANS = '"Segoe UI", "Microsoft YaHei UI", "Microsoft YaHei", sans-serif';
const FONT_MONO = '"Cascadia Mono", "Cascadia Code", Consolas, "Microsoft YaHei", monospace';

let activeJob = false;
let html2canvasPromise = null;
let jszipPromise = null;
const loadedScripts = new Set();

function delay(ms) {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

function waitFor(check, timeout = 20000, interval = 100) {
  return new Promise((resolve, reject) => {
    const started = performance.now();
    const tick = () => {
      let value = null;
      try { value = check(); } catch { value = null; }
      if (value) { resolve(value); return; }
      if (performance.now() - started > timeout) { reject(new Error('等待渲染超时')); return; }
      window.setTimeout(tick, interval);
    };
    tick();
  });
}

function waitForImages(root, timeout = 3000) {
  const images = Array.from(root.querySelectorAll('img'));
  return Promise.all(images.map((img) => {
    if (img.complete) return Promise.resolve();
    return new Promise((resolve) => {
      let done = false;
      const finish = () => { if (!done) { done = true; resolve(); } };
      img.addEventListener('load', finish, { once: true });
      img.addEventListener('error', finish, { once: true });
      window.setTimeout(finish, timeout);
    });
  }));
}

function loadScript(src) {
  if (loadedScripts.has(src)) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = src;
    script.async = true;
    script.onload = () => { loadedScripts.add(src); resolve(); };
    script.onerror = () => reject(new Error('脚本加载失败'));
    document.head.appendChild(script);
  });
}

function ensureHtml2canvas() {
  if (!html2canvasPromise) {
    html2canvasPromise = import(HTML2CANVAS_PATH)
      .then((module) => module.default || module)
      .catch((error) => { html2canvasPromise = null; throw error; });
  }
  return html2canvasPromise;
}

function ensureJSZip() {
  if (window.JSZip) return Promise.resolve(window.JSZip);
  if (!jszipPromise) {
    jszipPromise = loadScript(JSZIP_PATH)
      .then(() => window.JSZip)
      .catch((error) => { jszipPromise = null; throw error; });
  }
  return jszipPromise;
}

function previewUrl(file) {
  return `/preview/${String(file.key || '').split('/').map(encodeURIComponent).join('/')}`;
}

function downloadUrl(file) {
  return `/download/${String(file.key || '').split('/').map(encodeURIComponent).join('/')}`;
}

function formatBytes(bytes) {
  const value = Number(bytes);
  if (!Number.isFinite(value) || value <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let n = value;
  let i = 0;
  while (n >= 1024 && i < units.length - 1) { n /= 1024; i += 1; }
  return `${i === 0 ? Math.round(n) : n.toFixed(n >= 100 ? 0 : 1)} ${units[i]}`;
}

function formatDuration(seconds) {
  if (!Number.isFinite(seconds) || seconds <= 0) return '--:--';
  const total = Math.round(seconds);
  const minutes = Math.floor(total / 60);
  const rest = total % 60;
  return `${minutes}:${String(rest).padStart(2, '0')}`;
}

function createCoverCanvas() {
  const canvas = document.createElement('canvas');
  canvas.width = COVER_W;
  canvas.height = COVER_H;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#f4f3ef';
  ctx.fillRect(0, 0, COVER_W, COVER_H);
  return { canvas, ctx };
}

function fitText(ctx, text, maxWidth) {
  const value = String(text || '');
  if (ctx.measureText(value).width <= maxWidth) return value;
  let low = 0;
  let high = value.length;
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    if (ctx.measureText(`${value.slice(0, mid)}…`).width <= maxWidth) low = mid;
    else high = mid - 1;
  }
  return `${value.slice(0, Math.max(0, low))}…`;
}

function wrapLines(ctx, text, maxWidth, maxLines) {
  const value = String(text || '');
  const lines = [];
  let line = '';
  for (const ch of value) {
    if (ctx.measureText(line + ch).width > maxWidth && line) {
      lines.push(line);
      line = ch;
      if (lines.length === maxLines) break;
    } else {
      line += ch;
    }
  }
  if (lines.length < maxLines && line) lines.push(line);
  if (lines.length === maxLines) {
    const consumed = lines.join('').length;
    if (consumed < value.length) {
      let last = lines[maxLines - 1];
      while (last && ctx.measureText(`${last}…`).width > maxWidth) last = last.slice(0, -1);
      lines[maxLines - 1] = `${last}…`;
    }
  }
  return lines.length ? lines : [''];
}

function drawCoverSource(source, mode = 'crop') {
  const sw = Number(source.width || source.videoWidth || 0);
  const sh = Number(source.height || source.videoHeight || 0);
  if (!sw || !sh) throw new Error('没有可用的封面图像');
  const { canvas, ctx } = createCoverCanvas();
  if (mode === 'contain') {
    const scale = Math.min(COVER_W / sw, COVER_H / sh);
    const w = sw * scale;
    const h = sh * scale;
    const x = (COVER_W - w) / 2;
    const y = (COVER_H - h) / 2;
    ctx.drawImage(source, x, y, w, h);
    ctx.strokeStyle = 'rgba(17,17,17,.18)';
    ctx.lineWidth = 1;
    ctx.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);
  } else if (mode === 'cover') {
    const scale = Math.max(COVER_W / sw, COVER_H / sh);
    const w = sw * scale;
    const h = sh * scale;
    ctx.drawImage(source, (COVER_W - w) / 2, (COVER_H - h) / 2, w, h);
  } else {
    const scale = COVER_W / sw;
    const visibleH = Math.min(sh, Math.ceil(COVER_H / scale));
    ctx.drawImage(source, 0, 0, sw, visibleH, 0, 0, COVER_W, Math.min(COVER_H, visibleH * scale));
  }
  return canvas;
}

function drawTypeCover(file) {
  const { canvas, ctx } = createCoverCanvas();
  ctx.strokeStyle = 'rgba(17,17,17,.14)';
  ctx.lineWidth = 1;
  ctx.strokeRect(24.5, 24.5, 591, 351);

  const ext = String(file.ext || 'FILE').toUpperCase().slice(0, 8);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.strokeStyle = 'rgba(17,17,17,.38)';
  ctx.lineWidth = 1.5;
  ctx.strokeRect(266.5, 86.5, 108, 108);
  ctx.fillStyle = '#111111';
  ctx.font = `600 ${ext.length > 5 ? 22 : ext.length > 3 ? 28 : 34}px ${FONT_MONO}`;
  ctx.fillText(ext || 'FILE', 320, 143);

  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = '#111111';
  ctx.font = `500 22px ${FONT_SANS}`;
  const lines = wrapLines(ctx, file.name || '未命名文件', 520, 2);
  let y = 250;
  for (const line of lines) {
    ctx.fillText(line, 320, y);
    y += 30;
  }
  ctx.font = `11px ${FONT_MONO}`;
  ctx.fillStyle = '#6a6a66';
  const meta = [file.categoryLabel, formatBytes(file.size)].filter(Boolean).join(' · ');
  ctx.fillText(meta, 320, y + 12);
  ctx.font = `10px ${FONT_MONO}`;
  ctx.fillStyle = '#8a8a85';
  ctx.fillText('TYPE COVER', 320, 362);
  return canvas;
}

function drawArchiveCover(file, names, total) {
  const { canvas, ctx } = createCoverCanvas();
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = '#111111';
  ctx.font = `600 26px ${FONT_MONO}`;
  ctx.fillText(String(file.ext || 'zip').toUpperCase(), 56, 82);
  ctx.fillStyle = '#6a6a66';
  ctx.font = `11px ${FONT_MONO}`;
  ctx.fillText(`${total} 个文件`, 56, 108);
  ctx.strokeStyle = 'rgba(17,17,17,.18)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(56, 128.5);
  ctx.lineTo(584, 128.5);
  ctx.stroke();
  ctx.fillStyle = '#111111';
  ctx.font = `12px ${FONT_MONO}`;
  let y = 164;
  for (const name of names) {
    ctx.fillText(fitText(ctx, name, 520), 56, y);
    y += 24;
  }
  if (total > names.length) {
    ctx.fillStyle = '#6a6a66';
    ctx.fillText(`… 以及另外 ${total - names.length} 个文件`, 56, y);
  }
  ctx.fillStyle = '#6a6a66';
  ctx.font = `11px ${FONT_SANS}`;
  ctx.fillText(fitText(ctx, file.name || '', 520), 56, 374);
  return canvas;
}

function drawAudioCover(file, audio) {
  const { canvas, ctx } = createCoverCanvas();
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = '#111111';
  ctx.font = `600 16px ${FONT_MONO}`;
  ctx.fillText('AUDIO', 56, 84);
  ctx.fillStyle = '#6a6a66';
  ctx.font = `11px ${FONT_MONO}`;
  ctx.textAlign = 'right';
  ctx.fillText(formatDuration(audio.duration), 584, 84);

  const data = audio.getChannelData(0);
  const bars = 96;
  const left = 56;
  const width = 528;
  const mid = 224;
  const maxHalf = 88;
  ctx.strokeStyle = 'rgba(17,17,17,.16)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(left, mid + 0.5);
  ctx.lineTo(left + width, mid + 0.5);
  ctx.stroke();
  ctx.fillStyle = '#111111';
  const step = Math.max(1, Math.floor(data.length / (bars * 48)));
  for (let i = 0; i < bars; i += 1) {
    const start = Math.floor((i * data.length) / bars);
    const end = Math.max(start + 1, Math.floor(((i + 1) * data.length) / bars));
    let peak = 0;
    for (let j = start; j < end; j += step) peak = Math.max(peak, Math.abs(data[j] || 0));
    const h = Math.max(2, Math.min(1, Math.sqrt(peak)) * maxHalf);
    ctx.fillRect(left + (i * width) / bars, mid - h, 2.6, h * 2);
  }

  ctx.textAlign = 'left';
  ctx.fillStyle = '#111111';
  ctx.font = `500 20px ${FONT_SANS}`;
  ctx.fillText(fitText(ctx, file.name || '', 528), 56, 350);
  ctx.fillStyle = '#6a6a66';
  ctx.font = `11px ${FONT_MONO}`;
  ctx.fillText([file.categoryLabel, formatBytes(file.size)].filter(Boolean).join(' · '), 56, 376);
  return canvas;
}

function clearHost(host) {
  host.replaceChildren();
}

function mountPreview(file, host) {
  host.replaceChildren();
  const container = document.createElement('div');
  container.style.cssText = 'width:960px;height:1200px;background:#ffffff;';
  host.appendChild(container);
  const cleanup = renderPreview({
    ext: String(file.ext || '').toLowerCase(),
    url: previewUrl(file),
    container,
    name: file.name,
    size: Number(file.size) || 0,
  });
  return { container, cleanup };
}

async function captureElement(element) {
  const html2canvas = await ensureHtml2canvas();
  return await html2canvas(element, {
    backgroundColor: '#f4f3ef',
    scale: 1,
    useCORS: true,
    logging: false,
  });
}

async function pdfPageCanvas(container, index, timeout = 90000) {
  let scrolled = false;
  return await waitFor(() => {
    const target = container.querySelectorAll('.pdf-page')[index];
    if (!target) return null;
    if (!target.classList.contains('is-rendered')) {
      if (!scrolled) {
        // The viewer renders pages around the viewport; scroll the hidden
        // preview host so the next page enters its intersection root.
        const stage = container.querySelector('.viewer-stage');
        if (stage) stage.scrollTop = Math.max(0, target.offsetTop - 40);
        scrolled = true;
      }
      return null;
    }
    const candidate = target.querySelector('canvas');
    return candidate && candidate.width > 0 && candidate.height > 0 ? candidate : null;
  }, timeout, 150);
}

function inkCoverage(canvas) {
  try {
    const width = 128;
    const height = Math.max(1, Math.round((width * canvas.height) / canvas.width));
    const sample = document.createElement('canvas');
    sample.width = width;
    sample.height = height;
    const context = sample.getContext('2d', { willReadFrequently: true });
    if (!context) return 1;
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, width, height);
    context.drawImage(canvas, 0, 0, width, height);
    const pixels = context.getImageData(0, 0, width, height).data;
    let ink = 0;
    for (let i = 0; i < pixels.length; i += 4) {
      const luminance = 0.299 * pixels[i] + 0.587 * pixels[i + 1] + 0.114 * pixels[i + 2];
      if (luminance < 240) ink += 1;
    }
    return ink / (width * height);
  } catch {
    return 1;
  }
}

async function renderDocumentCover(file, host, mode) {
  const { container, cleanup } = mountPreview(file, host);
  try {
    if (mode === 'pdf') {
      let canvas = await pdfPageCanvas(container, 0);
      let ink = inkCoverage(canvas);
      // Lending slips, blank scans and similar covers say nothing about the
      // document. If the first page is nearly empty, probe the next pages and
      // use the one with the most visible content (at most the first 3 pages).
      if (ink < PDF_MIN_INK) {
        const count = Math.min(container.querySelectorAll('.pdf-page').length, PDF_PROBE_PAGES);
        for (let index = 1; index < count; index += 1) {
          let candidate = null;
          try {
            candidate = await pdfPageCanvas(container, index, 20000);
          } catch {
            candidate = null;
          }
          if (!candidate) continue;
          const candidateInk = inkCoverage(candidate);
          if (candidateInk > ink) {
            canvas = candidate;
            ink = candidateInk;
          }
          if (ink >= 0.5) break;
        }
      }
      await delay(120);
      return drawCoverSource(canvas, 'crop');
    }
    let target = null;
    if (mode === 'docx') {
      target = await waitFor(() => container.querySelector('.office-doc section.docx'), 30000);
      await waitForImages(target, 3000);
      target.style.boxShadow = 'none';
    } else if (mode === 'xlsx') {
      target = await waitFor(() => container.querySelector('.office-sheet table.sheet-table'), 30000);
    } else if (mode === 'pptx') {
      target = await waitFor(() => container.querySelector('.office-ppt .pptx-preview-slide-wrapper'), 30000);
      await waitForImages(target, 3000);
      target.style.boxShadow = 'none';
    } else {
      target = await waitFor(() => container.querySelector('.text-preview'), 30000);
      await waitForImages(target, 1500);
      target.style.width = '960px';
      target.style.minWidth = '0';
      target.style.maxHeight = '1200px';
      target.style.overflow = 'hidden';
      target.style.fontSize = '18px';
      target.style.lineHeight = '1.6';
    }
    await delay(350);
    const shot = await captureElement(target);
    return drawCoverSource(shot, mode === 'pptx' ? 'contain' : 'crop');
  } finally {
    try { cleanup(); } catch { /* ignore cleanup failures */ }
  }
}

async function renderVideoCover(file, host) {
  if (Number(file.size) > MAX_VIDEO_COVER_BYTES) return null;
  host.replaceChildren();
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.preload = 'metadata';
  video.src = previewUrl(file);
  video.style.cssText = 'width:960px;height:540px;background:#000;';
  host.appendChild(video);
  try {
    await waitFor(() => (video.readyState >= 1 ? video : null), 15000, 150);
    const duration = Number.isFinite(video.duration) ? video.duration : 0;
    const seekTo = duration > 0.5 ? Math.min(3, Math.max(0.1, duration * 0.08)) : 0;
    video.currentTime = seekTo;
    await waitFor(() => (video.readyState >= 2 && Math.abs(video.currentTime - seekTo) < 0.4 ? video : null), 20000, 150).catch(() => {});
    if (!video.videoWidth || !video.videoHeight) return null;
    return drawCoverSource(video, 'cover');
  } finally {
    video.removeAttribute('src');
    try { video.load(); } catch { /* ignore */ }
  }
}

async function fetchBuffer(url, timeoutMs) {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, { credentials: 'same-origin', signal: controller.signal });
    if (!response.ok) throw new Error(`读取失败（HTTP ${response.status}）`);
    return await response.arrayBuffer();
  } finally {
    window.clearTimeout(timer);
  }
}

async function renderAudioCover(file) {
  if (Number(file.size) > MAX_AUDIO_COVER_BYTES) return null;
  const buffer = await fetchBuffer(previewUrl(file), 20000);
  const AudioCtor = window.AudioContext || window.webkitAudioContext;
  if (!AudioCtor) return null;
  const context = new AudioCtor();
  try {
    const audio = await context.decodeAudioData(buffer.slice(0));
    return drawAudioCover(file, audio);
  } finally {
    try { await context.close(); } catch { /* ignore */ }
  }
}

async function renderArchiveCover(file) {
  if (Number(file.size) > MAX_ARCHIVE_COVER_BYTES) return null;
  const buffer = await fetchBuffer(downloadUrl(file), 30000);
  const JSZip = await ensureJSZip();
  if (!JSZip) return null;
  const zip = await JSZip.loadAsync(buffer);
  const entries = Object.values(zip.files).filter((entry) => !entry.dir);
  if (!entries.length) return null;
  return drawArchiveCover(file, entries.slice(0, 9).map((entry) => entry.name), entries.length);
}

async function buildCoverBlob(file, host) {
  let canvas = null;
  const ext = String(file.ext || '').toLowerCase();
  try {
    const type = classifyExt(ext);
    if (type === 'pdf') canvas = await renderDocumentCover(file, host, 'pdf');
    else if (type === 'office' && ['docx', 'xlsx', 'pptx'].includes(ext)) canvas = await renderDocumentCover(file, host, ext);
    else if (type === 'text') canvas = await renderDocumentCover(file, host, 'text');
    else if (type === 'video') canvas = await renderVideoCover(file, host);
    else if (type === 'audio') canvas = await renderAudioCover(file);
    else if (ext === 'zip') canvas = await renderArchiveCover(file);
  } catch (error) {
    console.warn('cover content unavailable, using type cover:', file.name, error && error.message ? error.message : error);
  }
  if (!canvas) canvas = drawTypeCover(file);
  let blob = null;
  for (const quality of [0.86, 0.76, 0.66, 0.56]) {
    blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality));
    if (blob && blob.size <= MAX_THUMB_BYTES) return blob;
  }
  if (!blob) throw new Error('封面编码失败');
  return blob;
}

async function uploadCover(file, blob) {
  const response = await fetch(`/api/thumbnail?key=${encodeURIComponent(file.key)}`, {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'image/jpeg' },
    body: blob,
  });
  let payload = null;
  try { payload = await response.json(); } catch { /* ignore */ }
  if (!response.ok || !payload || !payload.ok || !payload.thumb) {
    throw new Error((payload && payload.message) || `保存封面失败（HTTP ${response.status}）`);
  }
  return payload.thumb;
}

function createOverlay() {
  const host = document.createElement('div');
  host.className = 'cover-host';
  host.setAttribute('aria-hidden', 'true');
  document.body.appendChild(host);

  const overlay = document.createElement('div');
  overlay.className = 'cover-overlay';
  overlay.setAttribute('role', 'dialog');
  overlay.setAttribute('aria-modal', 'true');
  overlay.setAttribute('aria-labelledby', 'coverTitle');
  overlay.innerHTML = [
    '<div class="cover-panel">',
    '<p class="cover-kicker">SHARING / COVERS</p>',
    '<strong class="cover-title" id="coverTitle">正在生成封面</strong>',
    '<p class="cover-file" id="coverFile"></p>',
    '<div class="cover-track" aria-hidden="true"><span class="cover-bar" id="coverBar"></span></div>',
    '<p class="cover-count" id="coverCount"></p>',
    '<div class="cover-actions"><button type="button" class="btn btn-quiet btn-small" id="coverCancelBtn">取消</button></div>',
    '</div>',
  ].join('');
  document.body.appendChild(overlay);
  document.documentElement.classList.add('is-cover-generating');
  return { host, overlay };
}

function updateOverlay(overlay, index, total, file) {
  const bar = overlay.querySelector('#coverBar');
  const count = overlay.querySelector('#coverCount');
  const name = overlay.querySelector('#coverFile');
  if (bar) bar.style.width = `${Math.round((index / Math.max(1, total)) * 100)}%`;
  if (count) count.textContent = `${index + 1} / ${total} · ${formatBytes(file.size)}`;
  if (name) name.textContent = file.name || '';
}

function removeOverlay(host, overlay, previousFocus) {
  document.documentElement.classList.remove('is-cover-generating');
  host.remove();
  overlay.remove();
  if (previousFocus instanceof HTMLElement && previousFocus.isConnected) {
    try { previousFocus.focus({ preventScroll: true }); } catch { /* ignore */ }
  } else {
    try { document.querySelector('#generateCoversBtn')?.focus({ preventScroll: true }); } catch { /* ignore */ }
  }
}

export async function generateCovers(files, options = {}) {
  const targets = (Array.isArray(files) ? files : []).filter((file) => file && file.kind !== 'image' && (options.force || !file.thumb));
  const result = { generated: 0, failed: 0, cancelled: false, failedFiles: [], busy: false };
  if (!targets.length || activeJob) return result;
  activeJob = true;
  const previousFocus = document.activeElement;
  const { host, overlay } = createOverlay();
  let cancelled = false;
  const cancelButton = overlay.querySelector('#coverCancelBtn');
  const cancel = () => {
    cancelled = true;
    if (cancelButton) {
      cancelButton.disabled = true;
      cancelButton.textContent = '正在取消…';
    }
    const title = overlay.querySelector('#coverTitle');
    if (title) title.textContent = '正在取消…';
  };
  cancelButton?.addEventListener('click', cancel);
  try { cancelButton?.focus({ preventScroll: true }); } catch { /* ignore */ }

  try {
    for (let i = 0; i < targets.length; i += 1) {
      if (cancelled) break;
      const file = targets[i];
      updateOverlay(overlay, i, targets.length, file);
      try {
        const blob = await buildCoverBlob(file, host);
        if (cancelled) break;
        const thumb = await uploadCover(file, blob);
        if (typeof options.onCover === 'function') {
          try { options.onCover(file, thumb); } catch { /* keep generating */ }
        }
        result.generated += 1;
      } catch (error) {
        console.error('cover generation failed', file.name, error && error.message ? error.message : error);
        result.failed += 1;
        result.failedFiles.push(file.name);
      } finally {
        clearHost(host);
      }
      await delay(30);
    }
  } finally {
    activeJob = false;
    removeOverlay(host, overlay, previousFocus);
  }
  result.cancelled = cancelled;
  return result;
}
