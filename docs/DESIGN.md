# 设计说明：纸页与档案

> Sharing 不是“网盘后台”，而是一本可以翻阅的电子手记，资料是夹在里面的附录。

![Sharing 首页](images/home.jpg)

<p align="center"><sub>首页：纸页、细线、编号与宽留白。截图中为本地演示资料。</sub></p>

<p align="center">
  <img src="images/note.jpg" alt="手记文章页" width="49%">
  <img src="images/preview.jpg" alt="图片预览" width="49%">
</p>
<p align="center"><sub>手记文章页（左）与图片预览（右）。</sub></p>

## 1. 概念

旧版是深色玻璃拟态 + 大标题 + 文件上传器：功能明确，但像工具面板，缺少个人气质。新版把视觉坐标移到 **纸张、油墨、编辑部手记**：

- 暖纸底 `#F2ECDF`，叠一层极轻的纸张噪点；
- 墨色 `#1D1A16` 作为主文字色，不用纯黑；
- 单一强调色朱砂 `#AD4C2C`，只用于编号、标签、链接下划线与主要按钮；
- 大号衬线展示字 + 小号等宽元信息，形成“杂志扉页 + 目录”的层次；
- 章节编号 `01 / 02 / 03`、细分隔线、宽留白，取代卡片堆叠和阴影；
- 封面照片保留学校四季的意象，但压成低饱和画框，与纸张颜色融在一起。

首页结构：**扉页（Hero） → 手记（Notes） → 资料（Library） → 关于（About） → 页脚**。手记和资料各自拥有独立编号与章节标题，看起来是一本持续更新的小刊物。

## 2. 设计 Token

全部在 `public/assets/styles.css` 顶部 `:root`：

| Token | 值 | 用途 |
| --- | --- | --- |
| `--paper` | `#F2ECDF` | 页面底色 |
| `--paper-soft` | `#F8F3E9` | 卡片/输入框/画框底色 |
| `--paper-deep` | `#E7DECC` | 资料区渐变 |
| `--ink` | `#1D1A16` | 标题、正文强调、深色按钮 |
| `--ink-soft` | `#4B4338` | 正文 |
| `--muted` | `#6B6052` | 辅助信息、日期、标签 |
| `--line` / `--line-strong` | `rgba(29,26,22,.14 / .36)` | 细线、分隔、边框 |
| `--accent` | `#AD4C2C` | 朱砂强调色 |
| `--accent-deep` | `#8C3A21` | hover / 深色文字 |
| `--accent-soft` | `#E6C3AD` | 图框错位色块 |
| `--moss` | `#44574A` | 成功态、次要强调 |
| `--danger` | `#9C3727` | 删除、错误 |

字体：

- `--font-display`：`Instrument Serif`（拉丁单词/数字）+ `Noto Serif SC`（回退到 Songti SC / STSong / SimSun）
- `--font-serif-zh`：`Noto Serif SC`（400 / 600 两个字重子集），回退系统宋体
- `--font-sans`：系统无衬线，用于界面控件、按钮与辅助说明
- `--font-mono`：系统等宽，用于 eyebrow、日期、文件大小、元信息

## 3. 版式与组件

### 首页

- **Hero**：左 7 右 5 的非对称网格；`Sharing.` 用 204px 的 Instrument Serif（随视口 `clamp(5.4rem, 16vw, 12.8rem)`）；右侧照片用纸框 + 错位朱砂色块；底部 `Vol. 01 / Notes · Files · Everyday / 南京` 元信息条。
- **手记**：三栏目录式卡片，无卡片底；顶部 `No. 03 / 日期`，标题用中文衬线，底部标签与箭头。时间从上到下递减，编号从新到旧（最新一篇编号最大），与文章页一致。
- **资料**：外框是一张“档案表”，搜索是下划线输入框，类型筛选是胶囊按钮。桌面端每条 5 列（编号、图标、标题/分类、大小、日期、操作）；移动端变为图标 + 标题/元信息 + 操作行。
- **关于**：左边陈述，右边事实表（`这里有什么 / 怎么找到我 / 订阅 / 关于资料`），像刊物版权页。
- **页脚**：品牌、导航、RSS、回到顶部，以及“写于南京，收于日常”。

### 手记文章页

- 760px 阅读宽度，标题 `clamp(2.15rem, 5.2vw, 3.55rem)`；
- 日期 / 阅读时间 / 标签以等宽小字排成一行；
- 正文用 Noto Serif SC 400，字号约 17–18px、行高 2.05；第一段略大；
- 引用块用朱砂竖线；列表 marker 用朱砂；
- 底部“回到全部手记”与更新/更早一篇导航；
- **无 JavaScript**，直接可读，可打印（`@media print`）。

### 预览

- 使用原生 `<dialog>`，自带焦点管理与 Escape 关闭；
- 顶部纸色工具条（文件名、类型/大小/日期、全屏、关闭），中间是近黑舞台，底部是下载与关闭；
- 图片/视频居中，PDF 以 iframe 全幅显示，Word/Excel/PowerPoint 由懒加载的解析库渲染为白纸；
- 文本/代码以 `<pre>` 安全展示；SVG 预览用响应头 sandbox 隔离。

### 分享页与后台

- 分享页沿用同一套纸张/衬线语言：`SHARED VIA SHARING` → 文件名 → 纸卡片 → 预览/下载 → 到期提示；
- 后台登录是一个纸色小弹窗；登录成功后，资料区下方才出现“编辑模式”虚线框与上传区；
- 上传条目显示真实百分比与“正在写入 R2…”，失败时出现“重试 / 移除”；
- 分享弹窗使用四段时间胶囊；生成后直接显示链接与到期时间。

## 4. 交互与无障碍

- 所有交互元素有 `:focus-visible` 朱砂描边；页面顶部有“跳到正文”跳过链接；
- 图标按钮均有 `aria-label` / `title`；文件列表是 `role="list"`，每行 `role="listitem"`；筛选按钮有 `aria-pressed`；
- 列表、上传、toast 使用 `aria-live` / `role="alert"`；错误信息以文本展示；
- 颜色对比按 WCAG AA 调整（`--muted` 加深、黑色胶囊筛选态、深色 toast）；
- 尊重 `prefers-reduced-motion`；首屏文字不依赖入场动画（避免 LCP 延迟）；
- 使用原生 `<dialog>` 代替手写遮罩，键盘焦点不会跑出弹窗；
- 移动端 390px 宽度无横向溢出；桌面 1440px、移动 390px 均通过 axe-core WCAG 2.1 A/AA 扫描（0 违规）。

## 5. 性能取舍

| 旧版 | 新版 |
| --- | --- |
| Tailwind Play CDN（运行时生成 CSS） | 手写 CSS，约 47 KB 未压缩 / 15 KB 压缩 |
| Font Awesome CDN + 字体（约 100 KB） | 内联 SVG 图标精灵（约 5 KB） |
| 首屏同步加载 xlsx / docx-preview / JSZip | 仅打开 Office 文档时按需加载（带 SRI） |
| 背景图外链 472 KB 直出 | 本地 960/1440 WebP，`srcset` + `fetchpriority="high"`；首屏实际约 100 KB |
| 玻璃态、动画、外部 CDN 依赖 | 全部静态资源自托管，零第三方请求（除预览时的解析库） |
| 约 960 KB、Lighthouse 移动端 63/72/75/83 | 约 376 KB、Lighthouse 移动端 **98/100/100/100**（本地测试） |

> Lighthouse 数据为本地 `wrangler dev` 移动端测试，9 个演示文件时采集；上线后 CDN 与真实网络会带来差异，建议部署后再跑一次。

字体做了按站点用字的子集裁剪：Instrument Serif 约 15 KB ×2，Noto Serif SC 约 108 KB ×2。手记新增生僻字时自动回退系统宋体。

## 6. 响应式断点

- `880px`：Hero 改为单列，资料行改为图标/标题/操作三列布局，关于改为单列；
- `720px`：导航与页眉收紧，搜索/筛选横向排布；
- `560px`：章节编号隐藏、资料行操作移到第二行、分享页按钮全宽、预览工具条简化；
- `390px`：导航字号与品牌字号进一步收紧。

## 7. 修改指引

- 改配色：先改 `:root` 变量，避免在组件里硬编码颜色；
- 改章节标题/文案：`src/index.template.html` 的 `<section>` 与 `src/content/notes/` 的 Markdown；
- 改首页卡片：`src/index.template.html` 中 `{{NOTES_CARDS}}` 由 `scripts/build.mjs` 的 `noteCard()` 生成；
- 改文章页：`src/note.template.html` 与 `styles.css` 的 `.prose` 部分；
- 改字体：替换 `public/assets/fonts/` 与 `@font-face`；Noto 子集可参考 `scripts/build.mjs` 的字符收集逻辑重新生成；
- 新增图标：在 `public/assets/icons.svg` 添加 `<symbol id="i-xxx">`，并在 `app.js` 的 `ICON_KINDS` 里加入 `xxx`。

## 8. 素材与许可

- Instrument Serif、Noto Serif SC：SIL Open Font License 1.1；许可证在 `public/assets/fonts/OFL-*.txt`。
- 图标：站点自绘 SVG（线性风格），无第三方图标库依赖。
- 封面照片：南京师范大学官网风景照（旧站即在使用），已压缩为 WebP 自托管。**公开发布前请确认图片使用许可，或换成自己的照片**（替换 `hero-*.webp`、`og.jpg`、`apple-touch-icon.png` 即可）。
- 手记内容为本次改版的示例文章，请替换成你自己的文字。
