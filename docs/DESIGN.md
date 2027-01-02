# 设计说明：极简线条

> 目标是把界面收成一张干净的纸：纸白、近黑、发丝线、等宽小标签；蓝色只在选中、焦点和链接上出现。

## 1. 方向

2027-01-02 起，界面从 Fluent / 极光风格改为 **极简线条**，保留原来的信息架构与全部功能：

- 只使用黑、白、灰；蓝色是唯一的强调色，只用于链接、焦点环、选中线、选中态和少量状态提示。
- 主按钮（上传、登录、生成链接、下载、回到首页）使用近黑色实心；深色主题下反转为纸白色实心。
- 边框与分隔线统一为 1px 发丝线；圆角只保留直角与 2–4px 微圆角（按钮/输入框 2px、卡片 3px、面板/弹窗 4px）。
- 不使用渐变、极光、发光、玻璃拟态、指针跟随高光、3D 倾斜或大面积投影；只有浮层（弹窗、悬停卡、toast）保留很轻的阴影。
- 字体不下载 webfont：正文和标题使用系统 Segoe UI / 微软雅黑；文件大小、日期、计数、栏目标签等元信息使用系统等宽字体（Cascadia Mono / Consolas）。
- 浅色 / 深色继续跟随系统自动切换，`color-scheme: light dark`；两套主题都通过 axe-core 扫描。
- 侧栏默认收成 **64px 窄图标栏**，点击顶部按钮可展开为 **248px 全侧栏**，再点收起；展开/收起状态保存在本地。窄屏（≤1023px）仍使用抽屉。
- 品牌也一并改为线条版：圆角方框内的单线 S，搭配细字重 `Sharing`；不再有渐变、星点或悬停流光。

页面仍然只有文件：手记、关于板块和 RSS 均已移除。首页由窄图标栏（或展开的侧栏）、吸顶顶栏和文件工作区组成；文件仍由 R2 + Worker 提供预览、下载和分享。桌面右侧速览、列表 / 网格切换、最近使用和悬停元数据都保留。

## 2. 颜色与主题 Token

全部在 `public/assets/styles.css` 顶部 `:root`，深色主题用 `@media (prefers-color-scheme: dark)` 覆盖。

| Token | 浅色 | 深色 | 用途 |
| --- | --- | --- | --- |
| `--bg` | `#F4F3EF` | `#111111` | 页面、侧栏、顶栏背景 |
| `--surface` | `#FFFFFF` | `#191919` | 文件面板、管理面板、弹窗 |
| `--surface-2` | `#EFEEEA` | `#212121` | 悬停、次要区域 |
| `--surface-3` | `#E5E3DD` | `#2A2A2A` | 按下、图标悬停 |
| `--text` | `#111111` | `#F2F2EF` | 主文字、标题 |
| `--text-2` | `#474745` | `#B9B9B4` | 次要文字、文件图标线稿 |
| `--text-3` | `#6A6A66` | `#8F8F8A` | 日期、大小、等宽小标签 |
| `--border` | `rgba(17,17,17,.14)` | `rgba(242,242,239,.14)` | 发丝线边框与分隔 |
| `--border-strong` | `rgba(17,17,17,.34)` | `rgba(242,242,239,.34)` | 输入框、次要按钮、悬停描边 |
| `--accent` | `#0B57D0` | `#8AB4FF` | 链接、焦点环、选中线/选中态 |
| `--accent-soft` | `rgba(11,87,208,.075)` | `rgba(138,180,255,.11)` | 当前导航项、选中行的浅底 |
| `--ink` / `--on-ink` | `#111111` / `#FFFFFF` | `#F2F2EF` / `#111111` | 实心主按钮与反白文字 |
| `--danger` | `#B3261E` | `#FF8A8A` | 删除、错误 |
| `--success` | `#0F6B3A` | `#7DDC9A` | 上传完成 |
| `--viewer-accent` | `#8AB4FF` | `#8AB4FF` | 深色预览舞台上的焦点与进度 |

对比度（WCAG AA）：浅色 `--text-3` 在背景上 4.89:1、在白色面板上 5.43:1；`--accent` 在背景上 5.75:1、在白色面板上 6.39:1。深色 `--text-3` 在背景上 5.81:1、在面板上 5.41:1；`--accent` 在背景上 9.04:1。主按钮的近黑/纸白对比分别为 18.88:1 与 16.84:1。

文件类型不再使用彩色：`--kind-*` 变量全部指向 `--text-2`，背景透明；图标统一为 1px 线框小方块 + 线稿文件图标，仅保留扩展名文字作为区分。

## 3. 字体与排版

- `--font-sans` / `--font-display`：`"Segoe UI Variable Text" / "Segoe UI Variable Display" / "Segoe UI" / system-ui`，中文回退 `"Microsoft YaHei UI"` / `"Microsoft YaHei"`。
- `--font-mono`：`"Cascadia Mono" / "Cascadia Code" / ui-monospace / Consolas / "Microsoft YaHei"`；用于日期、大小、计数、文件类别、栏目标签、弹窗字段标签和输入框中的链接。
- 不使用 `@font-face`，不下载字体文件；非 Windows 系统回退到 system-ui 与系统等宽字体。
- 字重与字号：
  - 侧栏品牌 `Sharing`：22px / 300（其他页面 17px / 300；移动端顶栏 16px / 400）；字距 `.015em`。
  - 顶栏页面标题：20px / 500，字距 `-.02em`；移动端 18px。
  - 侧栏导航 13px / 450，激活项 550；导航计数与“工作区”标签为 10–10.5px 等宽。
  - 文件名 13.5px / 500；文件类别与元信息 9.5–10px 等宽；网格卡片名 13px / 500。
  - 弹窗标题 20px / 500；分享页标题 `clamp(1.7rem, 3.4vw, 2.3rem)` / 400；错误页标题 24px / 400。
  - 正文 15px，行高 1.6；辅助文字 10–12px。主页面不再有大号 Hero 标题。

## 4. 品牌

- 图形源是 `public/assets/logo-mark.svg`：64×64 画布，圆角方框（`rx=6`）描边 2px，内部是一条连续的单线 S（5.2px 描边、圆头端点）；浅色下为纸白底 + 近黑线，深色下由 SVG 内部的 `prefers-color-scheme` 切换为深色底 + 纸白线。
- 字标只写 `Sharing`，使用 300 字重与 `.015em` 字距；没有下划线、光点、星点或流光。悬停只让字标变为强调蓝，不做位移或缩放。
- 品牌接入：首页展开侧栏 / 窄图标栏、移动端顶栏（S 标 + Sharing + 细分隔线 + 页面标题）、分享页、404 与 Worker 错误页。图标栏中字标被视觉隐藏但仍在无障碍树中，链接名称始终是 “Sharing”。
- `site-audit/browser-tools/make-brand-assets.mjs` 从 `logo-mark.svg` 生成：
  - `favicon.svg`（直接复制，626 B）；
  - `apple-touch-icon.png`（180×180，纸白底 + 线框 S）；
  - `og.jpg`（1200×630 纸白线条卡片：S 标 + 细字重 Sharing + 标语 + 线框文件列表面板 + 蓝色选中条/小方块）。
- OG 图不再使用校园照片；旧的 `site-audit/assets/hero.jpg` 只保留为未引用的历史素材。

## 5. 布局与侧栏收起

- 外壳：`<html>` 默认没有 `is-sidebar-expanded` 时，`.console-shell` 为 `64px + minmax(0, 1fr)`；加上 `is-sidebar-expanded` 后变为 `248px + minmax(0, 1fr)`。侧栏 `position: sticky`、高度 100vh、内容超出时独立滚动（滚到边界后继续带动页面），右缘只有 1px 发丝线；顶栏为实色背景 + 底部 1px 发丝线。
- 收起按钮在侧栏头部（`#sidebarCollapseBtn`）：收起时显示“展开”图标，展开时显示“收起”图标；`aria-controls="consoleSidebar"`、`aria-expanded`、`aria-label` 与 `title` 同步为“展开侧栏 / 收起侧栏”。
- 收起状态：只保留 S 标、展开按钮、8 个导航图标和上传图标；文件计数、导航文字、“工作区”标签、空间概览与上传按钮文字被视觉隐藏（文字仍留在无障碍树中，`title` 提供鼠标悬停提示）。导航项变为 38px 高的居中图标；上传按钮变为 40×40 方形图标按钮。
- 展开状态：品牌、分类导航 + 实时数量、空间概览和“上传文件”按钮完整显示，与旧版信息一致。
- 持久化：`localStorage` 键 `sharing:sidebar`，值为 `expanded` / `collapsed`；默认收起。首页 `<head>` 中一段固定的内联脚本在首屏绘制前读取该值并给 `<html>` 加 class，避免展开用户看到闪动；`app.js` 的 `initSidebarState` / `setSidebarExpanded` / `syncSidebarToggle` 负责同步按钮状态与写入偏好。
- 移动端（≤1023px）：桌面收起逻辑不生效；侧栏是完整的抽屉（`min(284px, 86vw)`），默认 284px 宽，保留关闭按钮；展开按钮在抽屉里隐藏。抽屉打开时主区 `inert`、显示无模糊遮罩、焦点移到关闭按钮。
- 内容最大宽度 1360px；页面背景与侧栏/顶栏共用 `--bg`，文件面板使用 `--surface`，从而只有面板与发丝线需要承载层级。

## 6. 组件

- **顶栏**：左侧是菜单按钮（仅移动端）、移动端品牌、页面标题；右侧依次是下划线式搜索框、列表/网格切换（激活项为近黑实心小方块）、刷新与管理员锁。搜索框默认只有 1px 底边线，聚焦时底边与 1px 光晕变为强调蓝。≤900px 动作区换到第二行。
- **文件面板**：整块 `--surface` 面板，1px 边框 + 4px 圆角，无投影。顶部状态栏为等宽小字（“共 N 个文件 · 总大小” + 操作提示）。
- **列表行**：`34px 图标 / 文件名与元信息 / 操作` 三列；行之间只有 1px 发丝线。文件图标是 34px 发丝线方块 + 20px 线稿图标；文件名 13.5px；第二行是 18px 高的线框类别标签 + 等宽大小/日期。悬停行底色 `--surface-2`、文件名变蓝；当前行浅蓝底 + 左侧 2px 蓝色竖线（`::before`），文件名保持近黑。操作图标 30px，悬停只有底色/颜色变化。
- **网格**：卡片 1px 边框、3px 圆角、8px 内边距；16:10 封面同样是发丝线方块：图片显示原图，其他文件显示已生成的内容封面，没有封面时显示线稿图标；左下角是带 1px 边框的扩展名标签。悬停只改变边框与底色，没有位移、缩放或透视；选中卡片用强调色边框 + 1px 内环。
- **悬停元数据卡**：280px 宽，1px 强边框 + 轻浮层阴影，仅作视觉补充；不抢焦点、不接收指针事件，触屏不出现。
- **空间概览**：展开侧栏底部的无边框区块，顶部一条发丝线；标题/数值/说明都是等宽小字，只用图标而不是色块。文件数、总大小和最近更新来自 `/api/files`。
- **上传 / 管理面板**：与文件面板同宽的 `--surface` 面板；上传区是 1px 虚线框，悬停/拖入变蓝，进度轨道只有 2px 高，进度条使用强调蓝，完成/失败改用成功色/危险色。登录后的“已登录”是蓝色等宽小标签。
- **对话框**：原生 `<dialog>`；卡片 1px 强边框、4px 圆角、轻阴影；遮罩为纯半透明黑（无模糊、无光晕）。标题 20px / 500；字段标签 10px 等宽；输入框 1px 边框 + 2px 圆角，聚焦为蓝色描边 + 1px 光晕。分享有效期选项为线框按钮，选中时强调色描边 + 浅蓝底。
- **分享页**：纸白顶栏 + 发丝线；细字重品牌；大标题 400 字重；白色线框卡片；深色预览舞台；主按钮为近黑实心；底部保留到期提示小字。
- **错误页**：纸白背景 + 居中 480px 线框卡片，细字重 S 标 + Sharing，标题 400 字重，近黑主按钮。
- **预览查看器**：全屏深色舞台保持原有功能；顶部/底部外壳改为纸白/深色表面 + 1px 发丝线，没有模糊玻璃；工具条仍是深色，按钮 2px 圆角、1px 透明描边，激活态用淡蓝底与浅蓝字；文档仍以白色纸页呈现。字体尺寸和格式查看器逻辑不变。
- **Toast**：固定的深色小条，左侧 2px 状态色竖线（默认浅蓝、错误浅红、成功浅绿），无大面积彩色填充。

### 文件封面

- **形态**：全部文件与图片一样有 16:10 的 640×400 JPEG 封面（≤500KB），存放在 R2 的 `thumbs/<文件ID>.jpg`，`/api/files` 为每个文件附加 `thumb: "/thumb/<ID>?v=<时间戳>"`。网格和悬停卡显示封面，列表保持 34px 线框图标，与图片文件原来的行为一致。
- **内容封面**（管理员浏览器生成）：PDF 取完整渲染的首页画布（等 `.is-rendered`，避免抓到半张图）；如果首页几乎是空白（如借阅说明、空白扫描页，墨迹覆盖率低于 3%），会检查前 3 页并选用内容最多的一页。Word 取第一页；Excel 取第一个工作表；PPT 取第一张幻灯片；文本/代码取开头正文；视频取约 5% 处（≤3 秒）的一帧（仅 ≤512MB）；音频画波形、时长与文件名；ZIP 用 JSZip 列出前 9 个条目与总数。PDF 直接取 PDF.js 的页面画布；Office 与文本/代码复用原有自托管预览库，DOM 截图由 html2canvas 完成；整页按顶部裁切为 16:10。
- **类型封面兜底**：旧版 `.doc` / `.ppt`、无法解析的二进制（apk、iso、blend、exe、mph 等）、超过 512MB 的视频、或内容渲染失败/超时的文件，使用纸白线框类型封面：扩展名线框方块、最多两行文件名、类别与大小、“TYPE COVER” 字样。类型封面与实际文件内容无关，仅用于辨识。
- **生成方式**：管理员面板的“补齐封面”按钮会为当前所有缺封面的非图片文件依次生成；上传成功后会自动为本次上传的非图片文件生成。生成过程在页面内显示一个全屏进度层（文件名、计数、进度条、取消），当前文件处理完后停止；生成时页面短暂加重渲染开销，但不阻塞其他用户。
- **限制**：没有服务端渲染或后台队列，封面依赖管理员浏览器；PDF 首页等待上限 90 秒，超时回退为类型封面（探测后续页时单页最多等 20 秒）；大于 512MB 的视频不抽帧；音频封面上限 12MB、压缩包清单上限 25MB；旧 `.doc` / `.ppt` 与未知二进制用类型封面。
- **缓存与清理**：`/thumb/<ID>` 可长期缓存（`public, max-age=31536000, immutable`，公开模式），URL 的 `?v=` 随重新生成的时间戳变化；`thumbs/` 对象使用 `run_worker_first` 交给 Worker 判权。上传封面会清除 `/api/files` 的公开列表缓存；删除文件时一并删除封面。私有模式下 `/thumb/` 只允许管理员读取。
- **隐私**：封面是文档首页或音视频内容的快照。公开模式下访客可在网格与悬停卡看到这些封面（文件本身同样可公开访问）；不希望某类内容出现在封面里时不要生成，或改用私有模式。

### 滚动与页脚

- **滚动归属**：桌面保留文件列表内部滚动，以配合右侧速览的固定高度布局；文件列表、桌面侧栏与快速预览的查看器滚到自身边界后，会把后续滚轮交给页面（`overscroll-behavior` 不设为 `contain`），不需要把鼠标移到空白处才能继续滚动页面。较矮的桌面窗口下，侧栏各区块保持自然高度并由侧栏自身滚动（`.console-sidebar > * { flex: 0 0 auto; }`），分类与空间概览不会互相重叠。全屏预览的查看器仍保留 `contain`，避免滚动时带动背后的主页面。移动端（≤1199px）沿用页面滚动，文件列表没有内部滚动。常见桌面高度下页面按 100vh 排版，通常只有文件列表在滚动；较矮窗口、管理员面板展开或快速预览内容超出时，页面才会出现滚动。
- **页脚**：首页与分享页的 “© 年份 Sharing / Fionn7” 版权页脚已移除；分享页仍保留链接到期提示。对应 CSS（`.console-footer`、`.site-footer`）与 `{{YEAR}}` 占位符一并删除，`index.html` 不再有页脚加载前的隐藏逻辑。

## 7. 动效

装饰性动效已全部移除，`app.js` 不再在文件区监听 `pointermove`，也不再计算 `--mx/-my` 或 `--rx/-ry`。CSS 中不再有极光背景、发光描边、渐变、品牌流光、星点呼吸、标题弹出、空状态浮动或卡片透视。

保留的仅是与操作反馈有关的过渡：

- hover / focus / 选中的背景、边框、文字颜色：150–160ms；
- 主按钮与次要按钮的颜色过渡：160ms；
- 移动端抽屉滑入/滑出：180ms（`transform` + `visibility`）；
- 登录/分享对话框淡入：160ms；toast 上移淡入：180ms；
- 上传进度条宽度：180ms linear；
- 刷新图标旋转 0.8s、预览 spinner 0.9s、加载骨架 shimmer 1.5s（均为功能性加载指示）；
- 分类切换时 `window.scrollTo` 仍为平滑滚动；`prefers-reduced-motion: reduce` 下改为 `auto`，页面滚动恢复默认。

`@media (prefers-reduced-motion: reduce)` 会把所有动画与过渡压到 0.01ms，并禁用平滑滚动。

## 8. 交互与无障碍

- 所有可交互元素有统一的 `:focus-visible` 2px 强调色描边（偏移 2px）；含“跳到正文”跳过链接。
- 折叠侧栏的文字不是 `display:none`，而是视觉隐藏，读屏仍能读到“全部文件 31”等名称与计数；每个导航项另有 `title` 作为鼠标提示。收起按钮带 `aria-controls`、`aria-expanded`，标签随状态在“展开侧栏 / 收起侧栏”间切换；状态变化后焦点留在按钮上。
- 文件列表使用 `role="list"` / `role="listitem"`；图标按钮均有 `aria-label`；筛选按钮有 `aria-pressed`；列表、上传、toast 有 `aria-live`。侧栏筛选是 `role="group"` + `aria-pressed` 的导航按钮，当前分类同步到顶栏 `<h1>`。
- 移动端菜单按钮有 `aria-controls="consoleSidebar"` / `aria-expanded`；抽屉打开时主区 `inert`、焦点移到关闭按钮，关闭（Esc / 遮罩 / 关闭按钮 / 选择分类）后焦点回到菜单按钮。窗口从窄屏拉宽到 ≥1024px 时自动关闭抽屉。
- 视图切换是 `aria-pressed` 的按钮组；列表行/网格卡片以 `.is-selected` 标出当前速览文件，关闭速览后焦点回到对应文件按钮。网格卡片的可访问名称包含“预览/下载 + 文件名 + 类别/大小/日期”，封面与类型徽标设为装饰性；悬停卡只做视觉补充。
- 品牌链接的可访问名称是 “Sharing”；S 标 `<img alt="">` 且外层 `aria-hidden="true"`。品牌不承载除链接以外的任何语义。
- Esc 关闭顺序：先移动端抽屉，再悬停卡，再速览；输入框中的 Esc 不触发速览关闭；打开的原生 `<dialog>` 交给浏览器处理。
- 颜色对比按 WCAG AA 调整；浅色与深色主题均通过 axe-core 扫描（首页、侧栏、空间概览、分享页、移动端、预览弹窗各格式与网格/悬停卡，0 违规）。
- 预览阅读区使用 `role="region"` 并有可读名称；Excel 标签是标准 `tablist`/`tab`/`tabpanel`；复制按钮反馈“已复制/复制失败”；PDF 加载失败有下载兜底，加密 PDF 提供密码输入与错误提示。
- Word 正文保留源文档自身配色，因此预览弹窗的 axe 检查排除 `.office-doc` 正文区域，只检查查看器界面。
- 原生 `<dialog>` 负责焦点管理；上传使用 XHR 显示真实进度（分片上传按已完成分片 + 当前片进度汇总），单片最多重试 3 次，失败可重试/移除；Office 解析库只在预览对应文件时加载。
- 尊重 `prefers-reduced-motion`；首屏没有入场动画。

## 9. 性能

| 指标 | 旧版（深色玻璃拟态） | 当前版本 |
| --- | --- | --- |
| 首页传输体积 | 约 960 KB | 生产约 **71.9–72.8 KiB**（本地约 47.2 KiB）；手记 CSS、首屏大图、关于板块与装饰动效已移除 |
| 首屏数据请求 | `/api/session` → `/api/files` 串行 | 只请求 `/api/files`（`<head>` 提前预取，与 CSS/JS 并行）；公开匿名响应在 Cloudflare 边缘缓存 15 秒 |
| 静态资源缓存 | `max-age=604800`（7 天） | `max-age=31536000, immutable`（1 年，`?v=` 版本化）；HTML `max-age=0, must-revalidate` |
| 构建产物 | 未压缩源文件 | `styles.min.css`（原始体积 −20%）、`app.min.js`（−31%）、`preview.min.js`（−48%）、`share.min.js`、`covers.min.js`（−45%），由 esbuild 生成 |
| webfont | Instrument Serif + Noto Serif SC（约 230 KB） | 无，使用系统字体与系统等宽字体 |
| 首屏第三方脚本 | Tailwind CDN、Font Awesome、Office 解析库 | 无（Office 库按需加载） |
| 预览与封面依赖 | PDF iframe + jsDelivr / esm.sh 上的 Office 库 | 约 7.8 MB 自托管 vendor 全部按需加载，首屏不加载；无运行时 CDN 请求。`covers.min.js` 只在生成封面时导入，html2canvas 仅在管理员生成封面时加载 |
| 大 PDF | 交给浏览器内置查看器 | 292 页 / 20 MB 示例：本地打开约 0.9 s，跳页约 0.5 s（页面懒渲染；查看器逻辑未改，沿用上一轮测量） |
| Lighthouse 移动端（本地） | 63 / 72 / 75 / 83 | **100 / 100 / 100 / 100**（47.2 KiB，FCP 1.0s / LCP 1.3s / TBT 0ms / CLS 0） |
| Lighthouse 移动端（生产） | — | **100 / 100 / 81 / 100**（三次为 98 / 100 / 98，71.9–72.8 KiB） |
| 首屏 FCP / LCP（生产） | FCP 4.9s / LCP 7.1s | FCP 1.1–1.7s / LCP 1.6–2.0s（TBT 40–110ms，CLS 0） |

演进记录：手记版本地首屏 47.8 KiB；侧栏布局约 50.1 KiB；移除关于板块和侧栏/顶栏标签后约 48.3 KiB；加入 10 GB 分片上传客户端后约 49.9 KiB；加入极光品牌与指针/卡片动效后约 56.8 KiB；2027-01-02 改为极简线条后本地 **52.6 KiB**、生产 **75.9–76.8 KiB**；同日访问优化（esbuild 压缩、去掉 `/api/session` 串行请求、`/api/files` 边缘缓存与预取、静态资源 1 年 immutable）后本地 **45.9 KiB**、生产 **69.5–70.4 KiB**；随后加入文件封面（网格懒加载缩略图，生成库仅管理员按需加载）后本地 **47.3 KiB**、生产 **71.3–73.0 KiB**，Lighthouse 本地仍为 100 / 100 / 100 / 100、生产仍为 99 / 100 / 81 / 100；最终版本（移除版权页脚、统一滚动链并修复短窗口侧栏）本地 **47.2 KiB**、生产 **71.9–72.8 KiB**，Lighthouse 本地 100 / 100 / 100 / 100、生产三次 98 / 100 / 98（最佳 100 / 100 / 81 / 100）。

本地 Lighthouse 最终版本（移除页脚、统一滚动链并修复短窗口侧栏后）为 100 / 100 / 100 / 100（47.2 KiB，FCP 1.1s / LCP 1.3s / TBT 0ms / CLS 0）；封面版本此前为 100 / 100 / 100 / 100（47.3 KiB），访问优化版本为 45.8–45.9 KiB。生产端最终版本三次为 98 / 100 / 98（传输 71.9–72.8 KiB，FCP 1.1–1.7s、LCP 1.6–2.0s、TBT 40–110ms、CLS 0），上表取第二次（100 / 100 / 81 / 100，72.7 KiB，FCP 1.1s / LCP 1.6s / TBT 50ms）；封面版本三次为 99 / 100 / 81 / 100，访问优化版本三次为 98 / 99 / 98（69.5–70.4 KiB）。

生产 Lighthouse 的 FCP / LCP 受网络与 CPU 波动影响明显：访问优化版本曾测到 FCP 1.2s / LCP 1.4s，而最终版本采集时为 1.1–1.7s / 1.6–2.0s，因此不宜把 Lighthouse 的 FCP / LCP 变化直接归因于代码；传输体积、请求结构与 Best Practices 则稳定。最终版本首屏传输约 71.9–72.8 KiB，比访问优化版本的 69.5–70.4 KiB 多约 1.5–3.3 KiB（主要是 `app.min.js` 与 `styles.min.css` 的封面逻辑与样式；`covers.min.js` 和 html2canvas 不在首屏加载）。Best Practices 81 来自 Cloudflare 边缘注入的 `/cdn-cgi/challenge-platform/scripts/jsd/main.js`（使用了已弃用 API），本地该项为 100；SEO 为 100。

### 加载路径与缓存

- **首屏只等一次数据请求**：`.file-row` 需要 `/api/files`。首页 `<head>` 的固定内联脚本在读取侧栏偏好后立即发起一次同源 `GET /api/files`（`credentials: 'same-origin'`），与 CSS/JS 并行下载；`app.min.js` 的 `apiJson` 在首次调用时直接复用这个 Promise。`handleGetFiles` 在响应中返回调用者自己的 `admin` 与 `adminConfigured`，因此初始化不再先请求 `/api/session`（该接口仍保留给 API 客户端与 smoke test）。预先发起失败时会以 `{ error }` 形式交回 `loadFiles`，由现有错误界面处理，不会产生未处理的 Promise 拒绝。
- **公开文件列表边缘缓存**：`GET /api/files` 在 `LIBRARY_PUBLIC = "true"` 且请求没有有效管理员 Cookie 时，用固定缓存键（不含 Cookie）写入 Cloudflare Cache API，TTL 15 秒（`PUBLIC_FILES_CACHE_SECONDS`）。命中时直接返回缓存，浏览器侧仍为 `Cache-Control: no-store`；`X-Sharing-Cache: HIT/MISS` 标出缓存状态。管理员 Cookie 请求始终绕过缓存并直接读取 R2；上传、分片完成和删除会调用 `purgeFileListCache` 删除当前节点缓存；其他边缘节点最多陈旧 15 秒。私有模式不写缓存。
- **静态资源缓存**：`public/_headers` 把 `/assets/*` 设为 `Cache-Control: public, max-age=31536000, immutable`，所有 CSS/JS/SVG/OG 引用都带 `?v=`（当前 `?v=18`），`vendor/` 用 `<name>/<version>/` 目录；HTML 仍由 Cloudflare 边缘缓存、浏览器每次重新验证。首页加 `<link rel="modulepreload" href="/assets/app.min.js?v=18">`，让首屏模块与 CSS 同时开始下载。
- **构建期压缩**：`scripts/minify-assets.mjs` 用 esbuild 从 `styles.css` / `app.js` / `preview.js` / `share.js` / `covers.js` 生成 `styles.min.css`（65.6→52.2 KB 原始）、`app.min.js`（60.1→41.7 KB）、`preview.min.js`（60.3→31.5 KB）、`share.min.js`（600→392 B）、`covers.min.js`（22.9→12.7 KB）。页面、`modulepreload` 与动态 `import()` 都引用 `.min` 文件；源文件留在同目录便于修改，`npm run dev` / `npm run build` / `npm run deploy` 都会重新生成。
- **封面按需加载**：访客首屏不加载 `covers.min.js` 或 html2canvas；网格里的封面图是 `loading="lazy"` 的 `/thumb/` 图片，列表视图不请求封面，悬停卡复用已缓存的封面。`/api/files` 在列出文件后额外列出 `thumbs/` 前缀（一次 R2 list），用于给文件附加 `thumb` 字段；响应仍走 15 秒公开边缘缓存。管理员上传或补齐封面时才会加载 `covers.min.js`（约 12 KB）并按需加载 html2canvas（约 200 KB）。

**同机对照（Edge headless，1440×1000，未做 Lighthouse 网络节流）**：优化前后首屏 HTML TTFB 相近（150ms → 163ms，说明网络条件大体可比）。首屏总传输 **40.5 KiB → 35.6 KiB**；`/api/files` 从串行等待变为与 CSS/JS 并行，完成时间约 **1.17s → 0.45s**，`.file-row` 出现时间约 **1.2s → 0.61s**；LCP **1272ms → 808ms**。重复访问（资源命中浏览器缓存）LCP 约 **444ms**、总传输 **7.8 KiB**。`/api/files` 同机 Node 请求：边缘缓存 MISS 约 456ms、HIT 约 132–163ms（优化前约 590–630ms）。以上为单次/少次数测量，数值随网络波动；传输体积与请求瀑布的变化是结构性的。

调优要点：构建期 esbuild 压缩 + `modulepreload`；去掉 `/api/session` 串行 RTT，改为 `<head>` 预取 `/api/files`；公开匿名文件列表边缘缓存 15 秒并在写操作后清除；静态资源 1 年 immutable、HTML 重新验证。此前已完成：去掉吸顶顶栏的 `backdrop-filter`；移除指针监听、极光层、渐变与大部分阴影；`preview.js` 只在第一次打开预览时加载，PDF.js / Office / 高亮库再按格式动态加载；页脚版权行已移除。

## 10. 响应式

- `1200px`：速览断点。以上（含）保留列表 + 右侧速览；以下隐藏速览，点文件回到全屏预览。
- `1023px`：侧栏断点。桌面侧栏与收起按钮隐藏，顶栏显示菜单按钮；侧栏以抽屉打开（284px 宽，完整显示文字、计数和空间概览），带遮罩、焦点恢复与 `inert` 主区；展开偏好在此断点不生效。
- `900px`：顶栏动作区换到第二行。
- `760px`：文件行收紧为三列（34px 图标 / 文件名与元信息 / 操作）。
- `600px`：顶栏/内容区收紧内边距，页面标题 18px，动作区间距 6px，隐藏操作提示；网格改为 `minmax(146px, 1fr)`；有效期选项两列；分享操作纵向排列；预览标题栏隐藏文件图标；toast 下移。
- `480px`：文件行仍保持单行（操作图标留在右侧，不再像之前那样折到第二行）；上传项换行；错误卡片与分享标题略缩小。

## 11. 修改指引

- 改样式 / 脚本：源文件是 `public/assets/styles.css`、`app.js`、`preview.js`、`share.js`、`covers.js`；改完运行 `npm run build`，由 `scripts/minify-assets.mjs` 生成 `.min` 产物。页面、`modulepreload` 与动态 import 都引用 `.min`，不要直接修改 `.min` 文件。
- 改配色 / 线宽 / 圆角：只改 `styles.css` 顶部 `:root` 与深色媒体查询；文件类型不再有独立颜色，若确实要恢复分类色，请同时调整 `--kind-*` 与 `.file-icon` / `.file-cover` 的规则，并重新检查对比度。
- 改文案：`src/index.template.html`、`src/share.template.html`、`src/404.template.html` 与 `src/index.ts` 的错误页；页面描述与 OG 文案在模板 `<head>`。
- 改侧栏 / 收起行为：外壳、收起按钮与导航结构在 `src/index.template.html`；样式在 `styles.css` 的 “Console shell” 区块与 `@media (min-width: 1024px)` 规则；交互在 `app.js` 的 `initSidebarState` / `setSidebarExpanded` / `syncSidebarToggle` / `openSidebar` / `closeSidebar`；偏好键为 `sharing:sidebar`，首屏启动脚本在 `index.template.html` 的 `<head>`（同时预取 `/api/files`）。更改默认宽度时同时改 `.console-shell` 与折叠规则的宽度。
- 空间概览的 ID 为 `driveFileCount` / `driveFileSize` / `driveFileUpdated` / `drivePanelNote`，逻辑在 `app.js` 的 `updateDriveOverview` / `syncDriveNote`。
- 改品牌：图形在 `public/assets/logo-mark.svg`（同时是 favicon 源）；字标排版在 `styles.css` 的 `.brand` 区块；改完运行 `site-audit/browser-tools/make-brand-assets.mjs` 重新生成 `favicon.svg`、`apple-touch-icon.png`、`og.jpg`，并同步 README / DESIGN 与截图。
- 改动效：保持“只做功能性反馈”的原则；任何新动画都要在 `prefers-reduced-motion` 下关闭，且不要重新引入指针跟随、3D 倾斜或全屏渐变层。
- 改图标：`public/assets/icons.svg` 添加 `<symbol>`；UI 图标（如侧栏的 `i-panel-left-open` / `i-panel-left-close`）直接通过 `use` 引用，文件类型图标还需在 `app.js` 的 `ICON_KINDS` 中登记。图标尺寸由 `.icon` 与 `stroke-width: 1.5` 控制。
- 改工作区：结构与速览面板在 `src/index.template.html`，交互在 `public/assets/app.js` 的 File workspace / Quick view 区块，样式在 `styles.css` 的 “File workspace” 区块；速览断点由 JS 的 `matchMedia('(min-width: 1200px)')` 与 CSS 的 `@media (max-width: 1199px)` 保持一致；抽屉断点由 JS 的 `matchMedia('(max-width: 1023px)')` 与 CSS 的同一媒体查询保持一致。
- 改滚动：文件列表与桌面侧栏的滚动链在 `styles.css` 的 `.file-pane` 与 `@media (min-width: 1024px)` 的 `.console-sidebar`（默认 `overscroll-behavior: auto`，不要重新加 `contain`）；快速预览的查看器通过 `.quick-view .viewer-stage { overscroll-behavior: auto; }` 与页面链接，全屏预览的 `.viewer-stage` 保持 `contain`。页脚已删除，不要在模板中重新加入 `.console-footer` / `.site-footer`。
- 改预览：查看器与各格式样式集中在 `styles.css` 的 “Preview dialog and shared viewer” 区块；变量 `--code-*`、`--syn-*` 控制代码浅/深色主题，`--viewer-accent` 控制深色舞台上的蓝色。
- 改封面：内容渲染、裁切与上传在 `public/assets/covers.js`，触发、串行队列与重渲染在 `app.js` 的 `runCoverGeneration` / `scheduleCoverGeneration` / `generateMissingCovers`，生成进度层样式在 `styles.css` 的 “Cover generation overlay” 区块，R2 存储与 `/api/thumbnail`、`/thumb/` 路由在 `src/index.ts`。调整尺寸/质量/超时看 `covers.js` 顶部常量；PDF 首页空白判断与探测页数为 `PDF_MIN_INK` / `PDF_PROBE_PAGES`，首页必须先出现 `.pdf-page.is-rendered` 才会被采用。服务端单张上限 `THUMB_MAX_BYTES` 为 512KB。升级 html2canvas 时同步 `covers.js` 的 `HTML2CANVAS_PATH` 与 `scripts/copy-vendor.mjs`；更新覆盖逻辑后若要重生成现有封面，可调用 `generateCovers(files, { force: true })`（仅管理员）。
- 改 OG / 图标：运行 `site-audit/browser-tools/make-brand-assets.mjs`（会覆盖 `favicon.svg`、`apple-touch-icon.png`、`og.jpg`）。
- 升级预览库：更新 `package.json` 依赖后运行 `npm run vendor`；同步修改 `preview.js` 顶部的 `VENDOR` 版本路径与 `covers.js` 的 html2canvas 路径。`scripts/copy-vendor.mjs` 会重新复制 PDF.js 资源并用 esbuild 打包 pptx-preview 与 html2canvas。
- 改上传：前端阈值在 `app.js` 的 `MULTIPART_THRESHOLD`（32 MiB），服务端每片大小在 `src/index.ts` 的 `MULTIPART_PART_SIZE`（32 MiB），总上限由 `MAX_UPLOAD_MB` 控制（默认 10240）；三者与 `README.md`、`wrangler.toml` 的说明保持一致。
- 改缓存：`/api/files` 的公开边缘缓存 TTL 是 `src/index.ts` 的 `PUBLIC_FILES_CACHE_SECONDS`（15 秒），写操作后调用 `purgeFileListCache`；静态资源策略在 `public/_headers`。调整后同步 README / DESIGN / SECURITY。
- 新增 / 更新静态资源时记得同步 `?v=` 版本号（当前为 `?v=18`）并运行 `npm run build`；图标精灵的引用同样要带版本，如 `/assets/icons.svg?v=18#i-grid`。资源现在缓存 1 年 immutable，忘记提升版本号会让回访用户长期使用旧文件。

## 12. 素材

- 页面与 `og.jpg` 都不再使用校园照片：OG 图是纸白线条卡片（S 标 + 细字重 Sharing + 标语 + 线框文件列表面板），由 `make-brand-assets.mjs` 生成。旧的校园照片素材只保存在 `site-audit/assets/hero.jpg`，不参与线上输出；若以后要用，请先确认图片使用许可。
- 图标为站点自绘 SVG；没有第三方图标库或 webfont 依赖。
- OG 卡片中的文件列表与 “31 FILES / 6.6 GB” 是展示用示例数据，不代表实时文件数；真实数字以页面为准。
