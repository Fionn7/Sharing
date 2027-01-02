import { renderPreview, renderFallback } from './preview.min.js?v=18';

const container = document.getElementById('sharePreview');
if (container) {
  const url = container.dataset.previewUrl || '';
  const ext = container.dataset.ext || '';
  const name = container.dataset.name || '';
  const size = Number(container.dataset.size) || 0;
  if (!url) {
    renderFallback(container, '无法在线预览', '请下载后查看。');
  } else {
    const cleanup = renderPreview({ ext, url, container, name, size });
    window.addEventListener('pagehide', cleanup, { once: true });
  }
}
