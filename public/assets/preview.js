// Shared preview renderer for the home library and share pages.
// Heavy Office libraries are loaded only when a document is actually previewed.

const IMAGE_EXTS = new Set(['jpg', 'jpeg', 'png', 'gif', 'bmp', 'webp', 'svg', 'avif']);
const VIDEO_EXTS = new Set(['mp4', 'webm', 'mov', 'm4v', 'ogv']);
const AUDIO_EXTS = new Set(['mp3', 'wav', 'ogg', 'flac', 'm4a', 'aac']);
const OFFICE_EXTS = new Set(['doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx']);
const TEXT_EXTS = new Set([
  'txt', 'md', 'markdown', 'csv', 'json', 'log', 'js', 'mjs', 'cjs', 'ts', 'tsx', 'jsx',
  'html', 'htm', 'css', 'scss', 'less', 'py', 'm', 'java', 'c', 'cpp', 'h', 'hpp', 'sh',
  'bash', 'sql', 'yaml', 'yml', 'xml', 'toml', 'ini',
]);

const CDN = 'https://cdn.jsdelivr.net/npm';
const LIBRARIES = {
  jszip: {
    url: `${CDN}/jszip@3.10.1/dist/jszip.min.js`,
    integrity: 'sha384-+mbV2IY1Zk/X1p/nWllGySJSUN8uMs+gUAN10Or95UBH0fpj6GfKgPmgC5EXieXG',
  },
  docx: {
    url: `${CDN}/docx-preview@0.3.3/dist/docx-preview.min.js`,
    integrity: 'sha384-s/vTi3qXvt33gUqVDnRUSa35s/ktzUQGMKTIiGHXHx55PJ8MHQ3561te3qd7tT6P',
  },
  xlsx: {
    url: `${CDN}/xlsx@0.18.5/dist/xlsx.full.min.js`,
    integrity: 'sha384-vtjasyidUo0kW94K5MXDXntzOJpQgBKXmE7e2Ga4LG0skTTLeBi97eFAXsqewJjw',
  },
};

const scriptPromises = new Map();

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

function loadScript(key) {
  const lib = LIBRARIES[key];
  if (!lib) return Promise.reject(new Error('未知的预览组件'));
  if (scriptPromises.has(key)) return scriptPromises.get(key);
  const promise = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = lib.url;
    script.integrity = lib.integrity;
    script.crossOrigin = 'anonymous';
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => reject(new Error('预览组件加载失败，请检查网络后重试'));
    document.head.appendChild(script);
  });
  scriptPromises.set(key, promise);
  promise.catch(() => scriptPromises.delete(key));
  return promise;
}

function loadingMarkup() {
  return '<div class="preview-loading"><span class="spinner" aria-hidden="true"></span><p>正在准备预览…</p></div>';
}

function fallback(container, title, detail) {
  container.replaceChildren();
  const box = document.createElement('div');
  box.className = 'preview-fallback';
  const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  icon.setAttribute('class', 'icon');
  icon.setAttribute('aria-hidden', 'true');
  const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
  use.setAttribute('href', '/assets/icons.svg#i-file');
  icon.appendChild(use);
  const heading = document.createElement('strong');
  heading.textContent = title;
  box.append(icon, heading);
  if (detail) {
    const p = document.createElement('p');
    p.textContent = detail;
    box.appendChild(p);
  }
  container.appendChild(box);
}

function showError(container, error) {
  const message = error && error.message ? error.message : '未知错误';
  fallback(container, '预览加载失败', `${message}。可以下载后查看。`);
}

async function renderOffice(ext, url, container) {
  container.innerHTML = loadingMarkup();
  const response = await fetch(url);
  if (!response.ok) throw new Error(`文档读取失败（HTTP ${response.status}）`);
  const buffer = await response.arrayBuffer();

  if (['doc', 'docx'].includes(ext)) {
    await loadScript('jszip');
    await loadScript('docx');
    if (!window.docx) throw new Error('docx 预览组件未就绪');
    container.innerHTML = '<div class="office-doc"></div>';
    await window.docx.renderAsync(buffer, container.firstElementChild);
    return;
  }

  if (['xls', 'xlsx'].includes(ext)) {
    await loadScript('xlsx');
    if (!window.XLSX) throw new Error('表格预览组件未就绪');
    const workbook = window.XLSX.read(buffer, { type: 'array' });
    container.innerHTML = '<div class="office-sheet"></div>';
    const target = container.firstElementChild;
    for (const sheetName of workbook.SheetNames) {
      const heading = document.createElement('h3');
      heading.textContent = sheetName;
      target.appendChild(heading);
      const tableHost = document.createElement('div');
      tableHost.className = 'office-sheet-table';
      tableHost.innerHTML = window.XLSX.utils.sheet_to_html(workbook.Sheets[sheetName]);
      const table = tableHost.querySelector('table');
      if (table) table.style.borderCollapse = 'collapse';
      target.appendChild(tableHost);
    }
    return;
  }

  if (['ppt', 'pptx'].includes(ext)) {
    const viewer = await import('https://esm.sh/pptx-preview@1.0.7?region=cn');
    const available = Math.max(320, Math.min((container.clientWidth || window.innerWidth) - 48, 1080));
    const width = Math.max(640, available);
    const height = Math.round((width * 9) / 16);
    container.innerHTML = '<div class="office-ppt"><div class="office-ppt-page"></div></div>';
    const page = container.querySelector('.office-ppt-page');
    page.style.width = `${width}px`;
    page.style.height = `${height}px`;
    const instance = viewer.init(page, { width, height });
    await instance.preview(buffer);
    return;
  }

  throw new Error('该文档类型暂不支持预览');
}

export async function renderPreview({ ext, url, container, name, size }) {
  const token = `${Date.now()}-${Math.random()}`;
  container.dataset.renderToken = token;
  const stillCurrent = () => container.dataset.renderToken === token;
  const extension = String(ext || '').toLowerCase();
  const type = classifyExt(extension);
  container.innerHTML = loadingMarkup();

  try {
    if (type === 'other' || !url) {
      fallback(container, '这种文件暂时不能在线预览', '把它下载下来，用熟悉的软件打开吧。');
      return;
    }

    if (type === 'image') {
      container.replaceChildren();
      const img = document.createElement('img');
      img.src = url;
      img.alt = name ? `${name} 的预览` : '图片预览';
      img.decoding = 'async';
      img.loading = 'eager';
      img.addEventListener('error', () => fallback(container, '图片加载失败', '图片可能已被移除，或暂时无法访问。'), { once: true });
      container.appendChild(img);
      return;
    }

    if (type === 'pdf') {
      container.replaceChildren();
      // Mobile browsers generally cannot embed the PDF viewer in an iframe.
      // Offer a clear open/download fallback instead of a blank dark frame.
      if (window.matchMedia('(max-width: 720px)').matches) {
        const box = document.createElement('div');
        box.className = 'preview-fallback';
        const heading = document.createElement('strong');
        heading.textContent = 'PDF 文件';
        const note = document.createElement('p');
        note.textContent = '手机浏览器通常不内嵌显示 PDF，点击下方按钮可以直接打开。';
        const open = document.createElement('a');
        open.className = 'btn btn-accent';
        open.href = url;
        open.target = '_blank';
        open.rel = 'noopener';
        open.textContent = '打开 PDF';
        box.append(heading, note, open);
        container.appendChild(box);
        return;
      }
      const frame = document.createElement('iframe');
      frame.src = url;
      frame.title = name || 'PDF 预览';
      frame.loading = 'eager';
      container.appendChild(frame);
      return;
    }

    if (type === 'video') {
      container.replaceChildren();
      const video = document.createElement('video');
      video.controls = true;
      video.playsInline = true;
      video.preload = 'metadata';
      video.src = url;
      video.addEventListener('error', () => fallback(container, '视频无法播放', '浏览器可能不支持这种格式，可以下载后查看。'), { once: true });
      container.appendChild(video);
      return;
    }

    if (type === 'audio') {
      container.replaceChildren();
      const audio = document.createElement('audio');
      audio.controls = true;
      audio.preload = 'metadata';
      audio.src = url;
      audio.addEventListener('error', () => fallback(container, '音频无法播放', '浏览器可能不支持这种格式，可以下载后查看。'), { once: true });
      container.appendChild(audio);
      return;
    }

    if (type === 'text') {
      if (size && size > 2 * 1024 * 1024) {
        fallback(container, '文本文件比较大', '为了避免页面卡顿，超过 2 MB 的文本请下载后查看。');
        return;
      }
      const response = await fetch(url);
      if (!response.ok) throw new Error(`读取失败（HTTP ${response.status}）`);
      const text = await response.text();
      if (!stillCurrent()) return;
      container.replaceChildren();
      const pre = document.createElement('pre');
      pre.className = 'text-preview';
      pre.textContent = text;
      container.appendChild(pre);
      return;
    }

    if (type === 'office') {
      await renderOffice(extension, url, container);
      if (!stillCurrent()) return;
      return;
    }
  } catch (error) {
    if (stillCurrent()) showError(container, error);
  }
}

export { fallback as renderFallback };
