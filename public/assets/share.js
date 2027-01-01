import { renderPreview, renderFallback } from './preview.js';

const container = document.getElementById('sharePreview');
if (container) {
  const url = container.dataset.previewUrl || '';
  const ext = container.dataset.ext || '';
  const name = container.dataset.name || '';
  const size = Number(container.dataset.size) || 0;
  if (!url) {
    renderFallback(container, '这种文件暂时不能在线预览', '点击下方按钮把它下载下来，用熟悉的软件打开吧。');
  } else {
    renderPreview({ ext, url, container, name, size });
  }
}
