# 设计说明：Windows 11 / Edge 原生 Fluent 风格

> 目标不是“做一个好看的个人主页”，而是让页面看起来像 Edge 浏览器里本来就该出现的那一页：干净、熟悉、没有多余的装饰。

## 1. 方向

上一版用了纸张、衬线、编辑部排版，个人风格很强，但和「简洁大方、适配 Edge 原生风格」的要求不符。当前版本改为 **Windows 11 / Microsoft Edge 的 Fluent 设计语言**：

- 系统字体：`Segoe UI Variable` / `Segoe UI`，中文回退 `Microsoft YaHei UI`；不使用 webfont。
- 浅色 / 深色主题自动跟随系统，`color-scheme: light dark`。
- 浅色底 `#F3F3F3`、白色卡片 `#FFFFFF`；深色底 `#202020`、卡片 `#2B2B2B`。
- 单一强调色：浅色 `#0067C0`，深色 `#4CC2FF`；只用于主按钮、链接、选中状态和少量图标。
- 圆角：控件 6px、卡片 10–12px，尺寸克制；阴影很轻，只在卡片悬浮和对话框上出现。
- 顶栏使用实色表面（去掉 backdrop-filter，减少首屏主线程的绘制成本）、细分隔线、标准输入框与按钮，不使用玻璃拟态、渐变文字、装饰编号或大段留白。
- 桌面为 248px 侧栏 + 主区，主区内容最大宽度 1360px；移动端 390px 无横向滚动。

当前首页只有文件：手记和关于板块都已移除，页面不再出现这两个入口。首页采用 **侧栏布局**：左侧 248px 侧栏放品牌、工作区 / 分类导航（带数量）、空间概览和上传入口；主区顶栏放页面标题、搜索、列表/网格切换、刷新和管理员锁；下面是文件工作区。文件仍由 R2 + Worker 提供预览、下载和分享；桌面右侧速览、列表/网格切换、最近使用与悬停元数据继续保留，窄屏退回全屏预览。旧 `/notes/*` 与 `/feed.xml` 在 Worker 中 301 到首页，不保留旧文章内容。

## 2. 颜色与主题 Token

全部在 `public/assets/styles.css` 顶部 `:root`，深色主题用 `@media (prefers-color-scheme: dark)` 覆盖。

| Token | 浅色 | 深色 | 用途 |
| --- | --- | --- | --- |
| `--bg` | `#F3F3F3` | `#202020` | 页面背景 |
| `--surface` | `#FFFFFF` | `#2B2B2B` | 卡片、对话框 |
| `--surface-2` | `#F7F7F7` | `#323232` | 悬停、次要区域 |
| `--surface-3` | `#EDEDED` | `#3A3A3A` | 按下、图标悬停 |
| `--text` | `#1B1B1B` | `#FFFFFF` | 主文字 |
| `--text-2` | `#5C5C5C` | `#C9C9C9` | 正文、次要信息 |
| `--text-3` | `#666666` | `#A6A6A6` | 日期、大小等辅助文字（已按 WCAG AA 调整） |
| `--border` | `rgba(0,0,0,.08)` | `rgba(255,255,255,.08)` | 卡片/分隔线 |
| `--accent` | `#0067C0` | `#4CC2FF` | 强调色 |
| `--on-accent` | `#FFFFFF` | `#002B45` | 强调色上的文字 |
| `--danger` | `#B3261E` | `#FF99A4` | 删除/错误 |

文件类型图标使用一组低饱和色（PDF 红、Word 蓝、Excel 绿、PPT 橙、图片紫、视频洋红、音频青、压缩包琥珀、代码青蓝），浅色/深色各有一套变量，避免整页只有一种蓝色。

## 3. 字体与字号

- `--font-display` / `--font-sans` 均为系统字体栈：`"Segoe UI Variable Text" / "Segoe UI" / system-ui`，中文 `"Microsoft YaHei UI"`。
- 不使用 `@font-face`，不下载字体文件；Edge / Windows 11 上直接获得原生渲染，其他系统自动回退到系统 sans。
- 顶栏页面标题 20px / 600，品牌 16px / 600，区块标题 22px / 600，卡片标题 17px / 600，正文 15px，辅助文字 11.5–13px。没有文章正文样式；主页不再有大号 Hero 标题。

## 4. 组件

- **整体外壳**：左侧 248px 侧栏（吸顶、占满视口高度、可独立滚动）＋右侧主区；侧栏与主区之间用 1px 分隔线。移动端侧栏变成从左侧滑出的抽屉，主区占满宽度。
- **侧栏**：顶部蓝色 `S` 品牌块 + “Sharing”；下面是“工作区”导航——全部文件、最近使用、文档、图像、影音、压缩包、代码、其他，每项有图标和实时数量，当前项使用强调色浅底；底部是空间概览卡片与“上传文件”按钮。
- **顶栏**：实色吸顶栏；左侧动态页面标题（全部文件 / 文档 / 图像等），右侧依次为搜索框、列表/网格切换、刷新按钮和管理员锁。≤900px 时动作区换到第二行，≤600px 收紧内边距和图标尺寸。
- **文件**：主区一张白色卡片，顶部是状态栏（“共 N 个文件 · 总大小”与操作提示）；下面是文件工作区：紧凑列表行（文件类型图标、文件名、类别 · 大小 · 日期合并到第二行、预览/下载，管理员额外有分享/删除），以及可选的右侧速览面板。图标按钮 32px，悬停有浅灰底；行悬停为浅灰背景，当前文件用强调色浅底与描边标出。
- **对话框**：原生 `<dialog>`，白/深色卡片 + 12px 圆角；登录、分享、预览都使用标准表单控件。预览为全屏深色舞台，顶部白/深色标题栏，底部下载与关闭按钮；阅读区使用自带查看器工具栏，文档以白色纸页承载。桌面速览复用同一套查看器，只是把它放进右侧面板。
- **分享页**：同款顶栏、标题、白色卡片与预览区；分享文件信息只保留文件名、大小、有效期。

### 空间概览与入口

- 数据来自 `/api/files` 的返回结果：文件数、`size` 总和、最大的 `uploadedAt`；加载中显示“—”，读取失败也保持“—”，不会误报为 0。上传或删除后随列表一起刷新；工具栏状态同时显示“共 N 个文件 · 总大小”。
- **侧栏数量**：`全部文件` 是当前列表总数，`最近使用` 是仍然存在的最近记录数，其余按文件类别计数；加载前显示“—”，读取失败也保持“—”。打开预览、下载、上传或删除后同步更新。
- **上传文件**：左侧栏底部按钮；访客点击会打开管理员登录对话框，已登录时直接触发隐藏的 `#fileInput`（与管理员面板的上传是同一个入口）。管理员面板在文件列表上方；登录成功后定位到上传区，方便拖拽多个文件；上传成功后清空搜索与分类条件并切回“全部”，保证新文件立刻出现在列表里。单文件上限 10 GB：≤32 MiB 用 `/api/upload` 直传，更大的文件自动切成 32 MiB 一片，经 `/api/upload/multipart/*` 调用 R2 原生 multipart；每片传完更新进度，单片失败最多重试 3 次，失败会 abort。
- **最近使用**：侧栏的“最近使用”与分类共用同一套筛选；点击后标题变为“最近使用”并回到页面顶部。没有记录时显示“暂无最近记录 / 打开或下载过的文件会出现在这里。”
- **刷新**：顶栏刷新按钮重新请求 `/api/files`，图标在请求期间旋转，完成后用隐藏的 `role="status"` 区域播报“文件列表已刷新”。
- **移动端抽屉**：点菜单按钮打开；打开时给主区设置 `inert`、显示遮罩、焦点移到关闭按钮；点遮罩、关闭按钮、Esc 或选择分类都会关闭并恢复焦点。窗口从窄屏拉宽到 ≥1024px 时自动重置抽屉状态。
- **搜索快捷键**：在输入框之外按 `/` 会把焦点移到搜索框；有 `<dialog>` 打开或在输入框中时不拦截。

### 文件工作区

- **列表 / 网格**：顶栏右侧两个 28px 图标切换；选择记在 `localStorage` 的 `sharing:file-view`（默认列表）。网格用 `auto-fill, minmax(180px, 1fr)`，图片显示缩略图，其他类型显示低饱和类型封面 + 扩展名徽标；窄屏改为 `minmax(146px, 1fr)`。
- **桌面速览（≥1200px）**：点击文件在右侧打开速览，左侧列表保留并可继续切换文件；两栏比例约 `0.92fr / 1.08fr`，工作区固定 `clamp(520px, calc(100vh - 200px), 780px)`，初始无预览时按内容自适应高度（`.file-pane` 上限同值，超出内部滚动）。速览标题区显示图标、文件名、类别/大小/日期，右上角有全屏与关闭；底部显示“按 Esc 关闭”和下载按钮。
- **全屏往返**：速览右上角的全屏按钮把同一个文件交给全屏 `<dialog>`；全屏关闭后，若仍在宽屏布局且文件存在，会自动回到同一文件的速览。窗口从宽屏缩到 1200px 以下时，打开中的速览切换到全屏预览。
- **最近使用**：打开预览或下载时把文件 key 写入 `sharing:recent-files`（最多 12 个，按最近顺序），分类栏的“最近”按此顺序列出；文件被删除后自动清理。只存文件 key 与视图偏好，不存文件内容、密码或分享令牌。
- **悬停元数据**：仅在 `(hover: hover) and (pointer: fine)` 且非触屏时出现；悬停约 400ms 或键盘焦点进入文件行/卡片时，在指针或元素下方显示封面、名称、类别/大小/日期和下一步操作提示。卡片刻意窄（280px）、`pointer-events: none`，离开、滚动、按 Esc、打开速览都会收起；刚完成列表重绘/开关速览后的 400ms 内不弹，避免鼠标静止时误触发。
- **窄屏**：≤1199px 不显示速览栏，点文件仍用全屏 `<dialog>`；列表/网格偏好与最近记录保留。≤1023px 侧栏收成抽屉。

### 预览器

- 统一结构：`.viewer`（深色舞台）→ `.viewer-bar`（类型徽标、页数/行列/尺寸提示与工具）→ `.viewer-stage`（可滚动阅读区）。查看器由 `public/assets/preview.js` 在首页弹窗和分享页复用。
- PDF：PDF.js 渲染画布 + 透明文字层，连续滚动；工具栏有上一页/下一页、页码输入、缩放、适应宽度和新标签打开。页面尺寸先全部测量、画布与文字层按视口懒加载；`100%` 按 72 pt = 96 CSS px 的惯例换算。
- Word：docx-preview 渲染 `.docx` 页面，保留源文档段落与配色；工具栏支持缩放和适应宽度。`.doc` 旧二进制格式只提供下载。
- Excel：SheetJS 解析 `.xls` / `.xlsx`，按工作表分标签，标签支持左右方向键/Home/End；只渲染当前工作表，切换时显示行×列数。`.xls` 旧格式可用，`.xlsx` 表格保留单元格样式但去掉脚本/事件等危险属性。
- PPT：pptx-preview 渲染 `.pptx`，每次只挂载一页，按页翻页；渲染宽度按容器和幻灯片宽高比计算，超大/超宽时在阅读区内滚动。
- 图片：适应窗口 / 1:1 / 缩放；文本与代码：等宽字体、highlight.js 主题色（浅/深色各一套）、复制；音视频：原生控件并在关闭预览时停止播放。
- 所有按钮 32px 高、4px 圆角、深色工具条；`.viewer-stage` 可聚焦并用方向键滚动，工具栏在窄屏自动换行。

## 5. 交互与无障碍

- 所有可交互元素有 `:focus-visible` 蓝色描边；含“跳到正文”跳过链接。
- 文件列表使用 `role="list"` / `role="listitem"`；图标按钮均有 `aria-label`；筛选按钮有 `aria-pressed`；列表、上传、toast 有 `aria-live`。
- 侧栏筛选是 `role="group"` + `aria-pressed` 的导航按钮；每项数量随列表更新，当前分类同步到顶栏 `<h1>`。移动端菜单按钮有 `aria-controls="consoleSidebar"` / `aria-expanded`；抽屉打开时主区设为 `inert`、焦点移到关闭按钮，关闭后焦点回到菜单按钮。
- 视图切换是 `aria-pressed` 的按钮组；列表行/网格卡片以 `.is-selected` 标出当前速览文件，关闭速览后焦点回到对应文件按钮。网格卡片的可访问名称包含“预览/下载 + 文件名 + 类别/大小/日期”，封面与类型徽标设为装饰性；悬停卡只做视觉补充，不抢焦点，也不作为唯一信息来源。
- 按 Esc 的关闭顺序是：先关闭移动端抽屉（如果打开），再收起悬停卡，再关闭速览（有 `<dialog>` 打开时交给原生对话框处理）；在输入框中按 Esc 不触发速览关闭。切换速览后用一个 `role="status"` 的隐藏区域播报当前文件，避免读屏用户失去上下文。
- 颜色对比按 WCAG AA 调整；浅色和深色主题均通过 axe-core 扫描（首页、侧栏导航、空间概览、分享页、移动端，以及预览弹窗的工具栏、PDF、Excel、PPT、代码与图片区域，0 违规）。
- 预览阅读区使用 `role="region"` 并有可读名称；Excel 标签是标准 `tablist`/`tab`/`tabpanel`；复制按钮会反馈“已复制/复制失败”；PDF 加载失败时有下载兜底，加密 PDF 提供密码输入与错误提示。
- Word 文档正文保留源文档自身的配色，站点不强制改写；因此预览弹窗的 axe 检查排除了 `.office-doc` 正文区域，只检查查看器界面。若需要强制正文对比度，应由文档作者调整原文件。
- 原生 `<dialog>` 负责焦点管理；上传使用 XHR 显示真实进度（分片上传按已完成分片 + 当前片进度汇总），单片最多重试 3 次，失败可重试/移除；Office 解析库只在预览对应文件时加载。
- 尊重 `prefers-reduced-motion`；首屏不使用入场动画，避免 LCP 延迟。

## 6. 性能

| 指标 | 旧版（深色玻璃拟态） | 当前版本 |
| --- | --- | --- |
| 首页传输体积 | 约 960 KB | 生产约 **70 KiB**（本地约 49.9 KiB）；手记 CSS、首屏大图与关于板块已移除 |
| webfont | Instrument Serif + Noto Serif SC（约 230 KB） | 无，使用系统字体 |
| 首屏第三方脚本 | Tailwind CDN、Font Awesome、Office 解析库 | 无（Office 库按需加载） |
| 预览依赖 | PDF iframe + jsDelivr / esm.sh 上的 Office 库 | 7.6 MB 自托管 vendor 全部按需加载，首屏不加载；无运行时 CDN 请求 |
| 大 PDF | 交给浏览器内置查看器 | 292 页 / 20 MB 示例：本地打开约 0.9 s，跳页约 0.5 s（页面懒渲染） |
| Lighthouse 移动端（本地） | 63 / 72 / 75 / 83 | **100 / 100 / 100 / 100**（FCP 0.9s / LCP 1.5s / TBT 0 / CLS 0） |
| Lighthouse 移动端（生产） | — | **98 / 100 / 81 / 100** |
| 首屏 FCP / LCP（生产） | FCP 4.9s / LCP 7.1s | FCP 1.1s / LCP 2.1s（TBT 130ms，CLS 0） |

移除手记后，首页不再加载约 104 KB 的 Hero WebP，也不再输出手记卡片、文章页和 RSS；对应 CSS（笔记卡片、文章正文、翻页、打印样式）一并删除，构建脚本也移除了 gray-matter / marked 与手记生成逻辑。手记版本地首屏 47.8 KiB；侧栏布局约 50.1 KiB；移除关于板块和侧栏/顶栏标签后约 48.3 KiB；加入 10 GB 分片上传客户端后本地约 49.9 KiB、生产约 70 KiB，本地 Lighthouse 为 100 / 100 / 100 / 100（FCP 0.9s / LCP 1.5s / TBT 0 / CLS 0）。调优时去掉了吸顶顶栏的 `backdrop-filter`（避免首屏 Style & Layout 长任务），并在首次读取 `/api/files` 期间先对页脚使用 `visibility: hidden`，避免文件列表把下方内容顶下去导致 CLS；无 JS 时由 `<noscript>` 样式恢复显示。生产端两次采集为 95 / 98（传输 69.9–71.1 KiB，FCP 1.1–1.5s、LCP 2.1–2.7s、TBT 110–130ms、CLS 0），上表取第二次（98 / 100 / 81 / 100，FCP 1.1s / LCP 2.1s / TBT 130ms）；Best Practices 81 仍来自 Cloudflare 注入脚本，SEO 100。

## 7. 内容与文案原则（去 AI 味）

- 第一人称、具体、短句优先；不用“把值得留下的，收进同一个地方”“一处小小的个人角落”“写点东西，收点东西”这类对称、抒情、模板化的句子。
- 说清楚这里放什么、怎么用：文件叫“文件”，不叫“资料库”；按钮叫“上传文件”“最近使用”“登录”“生成链接”。首页不再出现“手记”“笔记”“博客”等栏目名。
- 界面里的提示语尽量短： “暂无文件 / 还没有上传文件。” “正在加载…” “上传成功：文件名” “已退出登录”。
- 空状态、错误页、分享页脚注都用直白说明，不使用“Sharing 只负责把文件递到你手里”这类拟人化文案。

## 8. 响应式

- `1200px`：速览断点。以上（含）保留左侧列表 + 右侧速览；以下隐藏速览，点文件回到全屏预览，文件区恢复单列自适应高度。
- `1023px`：侧栏断点。以下隐藏桌面侧栏，顶栏显示菜单按钮；侧栏以抽屉形式打开，带遮罩、焦点恢复和 `inert` 主区。
- `900px`：顶栏动作区（搜索、视图切换、刷新、管理员）换到第二行。
- `760px`：文件行改为紧凑三列（图标 / 文件名与元数据 / 操作）。
- `600px`：顶栏与内容区收紧内边距，页面标题改为 18px；动作区间距 6px；隐藏操作提示；网格改为两列（146px 最小宽）；分享按钮全宽；预览器工具条换行，按钮缩到 30px，PDF/PPT 在阅读区内滚动，不产生页面横向溢出。
- `480px`：文件行把操作按钮放到第二行；上传项换行。

## 9. 修改指引

- 改配色：只改 `:root` 与 `@media (prefers-color-scheme: dark)` 里的变量。
- 改文案：`src/index.template.html`、`src/share.template.html`、`src/404.template.html`；页面描述与 OG 文案在模板 `<head>`。
- 改侧栏布局：外壳结构在 `src/index.template.html`（`.console-shell` / `.console-sidebar` / `.console-topbar` / `.console-content`），样式在 `styles.css` 的 “Console shell” 区块，交互在 `app.js` 的 `openSidebar` / `closeSidebar` / `updateNavCounts` / `bindEvents`。菜单按钮 `sidebarToggle`、抽屉 `consoleSidebar`、移动端遮罩 `sidebarBackdrop`、侧栏上传 `sideUploadBtn`、刷新 `refreshFilesBtn`、页面标题 `workspaceTitle`。
- 空间概览的 ID 为 `driveFileCount` / `driveFileSize` / `driveFileUpdated` / `drivePanelNote`，更新逻辑在 `app.js` 的 `updateDriveOverview` / `syncDriveNote`。
- 旧手记链接：跳转规则在 `src/index.ts` 的 `legacyNoteUrl` 分支；`/notes`、`/notes/*`、`/feed.xml` 必须同时列在 `wrangler.toml` 的 `run_worker_first` 中，否则 Static Assets 会先返回 404 页面。
- 改图标：`public/assets/icons.svg` 添加 `<symbol>`，并在 `app.js` 的 `ICON_KINDS` 中加入 id。
- 改工作区：结构与速览面板在 `src/index.template.html`，交互在 `public/assets/app.js` 的 File workspace / Quick view 区块，样式在 `styles.css` 的 “File workspace: quick view, grid and hover card” 区块；速览断点由 JS 的 `matchMedia('(min-width: 1200px)')` 与 CSS 的 `@media (max-width: 1199px)` 保持一致；抽屉断点由 JS 的 `matchMedia('(max-width: 1023px)')` 与 CSS 的同一媒体查询保持一致，两处要一起改。
- 新增/更新静态资源时记得同步 `?v=` 版本号（`styles.css`、`app.js`、`preview.js`、`icons.svg` 等）；图标精灵的引用也要带版本，如 `/assets/icons.svg?v=8#i-grid`，否则回访用户可能拿到旧缓存。
- 改 OG/图标：参考 `site-audit/make_fluent_assets.py`（生成 `og.jpg`、`favicon.svg`、`apple-touch-icon.png`）。
- 新增文件类型图标颜色：在 CSS 的 `--kind-*` 变量与 `.file-icon[data-kind="..."]` 规则里补充。
- 升级预览库：更新 `package.json` 依赖后运行 `npm run vendor`；同步修改 `preview.js` 顶部的 `VENDOR` 版本路径。`scripts/copy-vendor.mjs` 会重新复制 PDF.js 资源并用 esbuild 打包 pptx-preview。
- 调整预览样式：查看器与各格式样式集中在 `styles.css` 的“Preview dialog and shared viewer”区块；变量 `--code-*`、`--syn-*` 控制代码浅/深色主题。
- 改上传：前端阈值在 `app.js` 的 `MULTIPART_THRESHOLD`（32 MiB），服务端每片大小在 `src/index.ts` 的 `MULTIPART_PART_SIZE`（32 MiB），总上限由 `MAX_UPLOAD_MB` 控制（默认 10240）；三者与 `README.md`、`wrangler.toml` 的说明保持一致。

## 10. 素材

- 首页已不使用封面照片；`public/assets/og.jpg`（Open Graph 分享图）右侧仍保留一张来自南京师范大学官网的校园照片。公开发布前请确认图片使用许可，或替换成自己的图片后重新生成（`site-audit/make_fluent_assets.py`）。
- 图标为站点自绘 SVG；没有第三方图标库或 webfont 依赖。
