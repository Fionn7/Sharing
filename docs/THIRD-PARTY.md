# 第三方组件与许可

文件预览与封面生成用到的库全部**自托管**在 `public/assets/vendor/<name>/<version>/`，运行时不请求 jsDelivr、esm.sh 或 Office Online。版本号记录在目录名、`preview.js` 的 `VENDOR` 常量与 `covers.js` 的 `HTML2CANVAS_PATH` 中；`npm run vendor`（`npm run build` 会先执行它）负责复制资源、重新打包 PPTX 渲染器与 html2canvas。

| 组件 | 版本 | 许可 | 用途 / 产物 |
| --- | --- | --- | --- |
| [PDF.js](https://github.com/mozilla/pdf.js) | 6.5.438 | Apache-2.0 | PDF 渲染：`pdf.min.mjs`、`pdf.worker.min.mjs`、`pdf.renderer.min.mjs`、cmaps、standard fonts、wasm、iccs |
| [docx-preview](https://github.com/VolodymyrBaydalka/docxjs) | 0.4.1 | Apache-2.0 | `.docx` 渲染 |
| [JSZip](https://github.com/Stuk/jszip) | 3.10.2 | MIT 或 GPL-3.0-or-later | docx-preview 依赖；本项目使用 MIT 选项 |
| [SheetJS Community Edition](https://sheetjs.com/) | 0.20.3 | Apache-2.0 | `.xls` / `.xlsx` 解析与表格输出 |
| [pptx-preview](https://www.npmjs.com/package/pptx-preview) | 1.0.7 | ISC | `.pptx` 渲染；由 esbuild 打包为 `pptx-preview.bundle.js` |
| [highlight.js](https://github.com/highlightjs/highlight.js) | 11.13.0 | BSD-3-Clause | 文本/代码语法高亮 |
| [html2canvas](https://github.com/niklasvh/html2canvas) | 1.4.1 | MIT | 管理员生成文档/表格/PPT 封面时把渲染好的 DOM 截成图片；由 esbuild 打包为 `html2canvas/1.4.1/html2canvas.esm.js`，只在生成封面时按需加载，访客不加载 |
| [tslib](https://github.com/microsoft/tslib) | 2.9.1 | 0BSD | 随 pptx-preview 打包 |
| [lodash](https://lodash.com/) | 4.18.1 | MIT | 随 pptx-preview 打包 |
| [uuid](https://github.com/uuidjs/uuid) | 10.0.0 | MIT | 随 pptx-preview 打包 |
| [Apache ECharts](https://echarts.apache.org/) | 5.6.0 | Apache-2.0 | 随 pptx-preview 打包，用于幻灯片图表 |
| [ZRender](https://github.com/ecomfe/zrender) | 5.6.1 | BSD-3-Clause | ECharts 依赖，随 pptx-preview 打包 |
| [esbuild](https://esbuild.github.io/) | 0.27.2 | MIT | 仅构建时打包，不进入浏览器产物 |

`SheetJS` 从 [官方 CDN 的 0.20.3 包](https://cdn.sheetjs.com/xlsx-0.20.3/xlsx-0.20.3.tgz) 安装，因为 npm registry 上的 `xlsx` 停留在 0.18.5；0.20.3 修复了旧版的 prototype pollution 与 ReDoS 告警。运行时仍然只加载 `public/assets/vendor/xlsx/0.20.3/` 下的本地文件。

许可文件随产物一起放在各 `vendor/<name>/<version>/` 目录（html2canvas 为 `vendor/html2canvas/1.4.1/LICENSE`）；pptx-preview 打包依赖的许可放在 `vendor/pptx-preview/1.0.7/licenses/`。`pptx-preview` 自身没有在 npm 包里附带 LICENSE 文件，其 `package.json` 声明为 ISC。

## 已知依赖告警

截至本次更新（加入 html2canvas 1.4.1 之后），`npm audit` 仍报告 6 个告警（3 中危、3 高危），与加入 html2canvas 之前相同；html2canvas 1.4.1 没有新增告警：

- `pptx-preview` 传递依赖的 ECharts 5.6.0（中危，Lines 系列交互式 tooltip 的 XSS）与 uuid 10（中危，v3/v5/v6 的 buffer 边界检查）。预览器只使用 pptx-preview 的静态幻灯片渲染，不提供可交互的 ECharts tooltip；uuid 的 v3/v5/v6 路径也未在本站使用。等上游升级依赖后可跟随更新。
- `wrangler` / `miniflare` / `ws` 的告警属于本地开发与部署工具，不会打包进 Worker 或浏览器端代码；升级 wrangler 时单独处理。

所有 Office 文件都只能由管理员通过后台上传；若未来开放访客上传，应重新评估这些解析库的风险，并考虑服务端转换或隔离。
