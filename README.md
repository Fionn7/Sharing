# Sharing

> 文件放在这里。

`Sharing` 是一个存放和浏览文件的站点：文件通过 Cloudflare R2 存储，由同一个 Worker 提供上传、下载、在线预览、限时分享和后台管理。首页只做一件事：把文件放好、找得到。

- 线上地址：<https://fionn7sharing.site>
- 界面：极简线条风格的文件管理界面：默认 64px 窄图标栏（可展开为 248px 侧栏）+ 顶栏搜索/视图切换 + 文件工作区；纸白/近黑、发丝线边框、等宽小标签，浅色/深色自动适配
- 运行方式：Cloudflare Workers + Workers Static Assets + R2
- 运行时不再依赖 GitHub Releases / Contents 存文件

![Sharing 首页](docs/images/home.jpg)

<p align="center"><sub>首页（展开后的侧栏）：默认是 64px 窄图标栏，点击顶部按钮展开为 248px 侧栏；纸白/近黑、发丝线与等宽小标签，蓝色只做选中线、焦点和链接。</sub></p>

![Sharing 默认图标栏](docs/images/home-rail.jpg)

<p align="center"><sub>默认视图：64px 图标栏只保留 S 标、导航图标与上传图标；再点按钮即可展开，偏好会记在浏览器里。</sub></p>

---

## 1. 这版做了什么

| 方面 | 之前 | 现在 |
| --- | --- | --- |
| 文件存储 | GitHub Releases / Contents | Cloudflare R2（私有桶 + Worker 代理） |
| 上传上限 | 单次直传 100 MB | 单文件 **10 GB**：≤32 MiB 直传，更大自动走 R2 分片（32 MiB/片），单片重试、失败中止 |
| 页面 | 深色玻璃拟态，单页文件工具 | 极简线条风格的文件管理界面：默认 64px 图标栏（可展开 248px）+ 顶栏 + 文件工作区 |
| 布局 | 顶部 Hero + 单列卡片 | 默认 64px 窄图标栏（S 标、导航图标、上传图标），点按钮展开为 248px 全侧栏（工作区 / 分类 / 空间概览 / 上传），偏好记在本地；窄屏仍收成抽屉 |
| 品牌 | 蓝色方块 `S` + 系统字 “Sharing” | 线条版 S 标（圆角方框 + 单线 S）+ 细字重 Sharing 字标；favicon、Apple 图标与 OG 图使用同一图形，OG 为纸白线条风格；不再使用校园照片 |
| 动效 | 静态列表 | 装饰性动效全部移除：无渐变、极光、发光、指针高光与 3D 倾斜；只保留 hover/focus 颜色过渡、抽屉、加载 spinner 与弹窗淡入，并在 `prefers-reduced-motion` 下关闭 |
| 手记 | 手写/静态博客、RSS、独立文章页 | 已移除；旧 `/notes/*` 与 `/feed.xml` 301 跳转到首页 |
| 文件预览 | PDF 用 iframe；Office 库从 jsDelivr / esm.sh 加载；Excel 工作表纵向堆叠 | PDF.js 自托管查看器；Office 库全部本地化；Excel 工作表标签、代码高亮、图片缩放、PDF 密码提示 |
| 文件工作区 | 单一列表，点文件只能开全屏弹窗 | 桌面右侧速览（列表保留在旁）、列表/网格切换、最近使用筛选、悬停元数据卡；窄屏与移动端仍用全屏预览 |
| 文件封面 | 只有图片在网格里显示缩略图，其他文件是图标 | 图片保持原图；PDF / Word / Excel / PPT / 文本代码 / 视频 / 音频 / ZIP 生成内容封面（首屏、工作表、幻灯片、正文、视频帧、波形、压缩包清单）；无法解析的二进制用类型封面兜底；网格与悬停卡显示，列表保持图标 |
| 字体与图标 | Tailwind CDN、Font Awesome CDN、运行时生成 CSS | 自托管 CSS + 系统 Segoe UI / 微软雅黑 + Cascadia Mono / Consolas 等宽小标签 + 自绘线框 SVG 图标（无 webfont） |
| 首页体积 | 960 KB 左右、首屏加载 Excel/Word/PPT 解析库 | 首屏约 71.9–72.8 KiB（生产；本地约 47.2 KiB），无 webfont、无首屏大图；只发一次 `/api/files` 数据请求（`<head>` 预取并行；公开匿名响应边缘缓存 15 秒）；预览与封面库仅在需要时加载 |
| 文案 | 偏抒情的模板化文案与示例手记 | 平实、具体的第一人称说明；界面统一使用“文件”，不再出现“手记 / 资料库” |
| 后台 | 无鉴权，任何人可上传/删除/生成链接 | 管理员密码 + HttpOnly 签名 Cookie；写操作同源校验 |
| 调试接口 | `/api/debug` 暴露 Token 前缀 | 已移除 |
| 分享链接 | 默认密钥硬编码、签名可能含 `-` 导致失效 | 必须配置 `SHARE_SECRET`；新格式签名稳定 |
| 安全响应头 | 基本没有 | CSP、HSTS、X-Frame-Options、Referrer-Policy 等 |
| 文件列表 | 每次请求都实时访问 GitHub API | R2 `list()`，元数据随对象保存 |

详细的安全说明见 [docs/SECURITY.md](docs/SECURITY.md)，视觉规范见 [docs/DESIGN.md](docs/DESIGN.md)，预览依赖与许可见 [docs/THIRD-PARTY.md](docs/THIRD-PARTY.md)，调研记录见 [docs/RESEARCH.md](docs/RESEARCH.md)。

---

## 2. 目录结构

```
.
├─ public/                     # Workers Static Assets（直接对外提供）
│  ├─ index.html               # 构建生成
│  ├─ 404.html                 # 构建生成
│  ├─ sitemap.xml / robots.txt # 构建生成
│  ├─ _headers                 # 静态资源安全头 / 缓存策略
│  └─ assets/
│     ├─ styles.css            # 手写设计系统源文件（构建生成 styles.min.css，页面加载 .min）
│     ├─ styles.min.css        # 构建产物（esbuild 压缩）
│     ├─ app.js                # 首页交互源文件（构建生成 app.min.js）
│     ├─ app.min.js            # 构建产物（首个模块；复用 <head> 预取的 /api/files）
│     ├─ preview.js / preview.min.js # 供首页与分享页共用的预览渲染器（源文件 / 构建产物）
│     ├─ share.js / share.min.js     # 分享页渲染入口（源文件 / 构建产物）
│     ├─ covers.js / covers.min.js   # 管理员生成内容封面（按需加载；源文件 / 构建产物）
│     ├─ vendor/               # 按版本自托管的预览库与封面截图库（PDF.js、Office、html2canvas 等）
│     ├─ icons.svg             # 自定义 SVG 图标精灵
│     ├─ logo-mark.svg         # 线条版 S 标（同时用于 favicon）
│     └─ og.jpg / favicon.svg / apple-touch-icon.png
├─ src/
│  ├─ index.ts                 # Worker：R2 文件 API、鉴权、分享、预览/下载
│  ├─ index.template.html      # 首页模板
│  ├─ 404.template.html
│  └─ share.template.html      # 动态分享页模板（Worker 运行时填充）
├─ scripts/
│  ├─ build.mjs                # 生成首页、404、sitemap、robots（并清理旧手记产物）
│  ├─ copy-vendor.mjs          # 复制/打包预览库与封面截图库到 public/assets/vendor
│  ├─ minify-assets.mjs        # 用 esbuild 压缩 CSS/JS，输出 .min 资产（npm run build 自动执行）
│  ├─ smoke-test.mjs           # API 端到端冒烟测试（26 项，含分片上传）
│  └─ migrate-github-to-r2.mjs # 旧 GitHub 文件 → R2 的一次性迁移脚本
├─ docs/
│  ├─ DESIGN.md
│  ├─ SECURITY.md
│  ├─ THIRD-PARTY.md           # 预览库版本、许可与已知依赖告警
│  └─ RESEARCH.md
├─ wrangler.toml
├─ package.json
└─ tsconfig.json
```

---

## 3. 本地运行

环境要求：Node.js ≥ 20（开发时使用 Node 24）、npm。

```powershell
npm install
npm run dev
```

`npm run dev` 会先构建静态页面（含 esbuild 压缩的 `.min` 资产），再启动 `wrangler dev`（<http://127.0.0.1:8787>）。本地 R2 由 Wrangler 模拟，不需要登录 Cloudflare。

本地开发密码在 `.dev.vars`（已加入 `.gitignore`）：

```dotenv
ADMIN_PASSWORD=sharing-local-dev-admin
SHARE_SECRET=sharing-local-dev-share-secret
LIBRARY_PUBLIC=true
MAX_UPLOAD_MB=10240
```

其他命令：

```powershell
npm run build       # 重新生成 public/ 下的首页、404、sitemap、robots 与压缩后的 .min 资产
npm run vendor      # 只重新复制/打包预览库；build 与 deploy 已自动执行
npm run typecheck   # TypeScript 检查
npm run test:api    # 需要先启动 npm run dev；默认使用 .dev.vars 里的管理员密码
```

`npm run test:api` 覆盖：健康检查、匿名越权（直传/分片/删除/分享/跨站请求）、登录、R2 上传与元数据、列表、文本预览、Range、下载/HEAD、416、分享页、篡改签名、非预览类型、路径穿越、删除与登出、旧手记与 RSS 地址跳转、静态资源与安全头；另验证分片上传完成与超过 10 GB 时的拒绝。

> 该测试默认站点处于 `LIBRARY_PUBLIC = "true"`（公开文件库）模式；切到私有模式后，请使用 `scripts/smoke-test.mjs` 中的管理员 Cookie 逻辑，或参考 `docs/SECURITY.md` 的私有模式验收项。

---

## 4. Cloudflare 部署

先把 GitHub 仓库推上去（或用你自己的方式部署），然后在 Cloudflare 账号下执行：

```powershell
npx wrangler login

# 1) 首次创建 R2 桶（已存在可跳过）
npx wrangler r2 bucket create sharing-files

# 2) 设置两个密钥（不要写进仓库）
npx wrangler secret put ADMIN_PASSWORD
npx wrangler secret put SHARE_SECRET

# 3) 构建并部署
npm run deploy
```

说明：

- `wrangler.toml` 中的 Worker 名称仍是 `sharing`，静态目录是 `./public`，R2 绑定名 `FILES`、桶名 `sharing-files`。
- `ADMIN_PASSWORD` 是后台登录密码；`SHARE_SECRET` 用于签发/验证分享链接的 HMAC。建议用 32 字节以上随机值。
- 自定义域名 `fionn7sharing.site` 继续指向这个 Worker 即可（Custom Domain / Route 不需要变化）。部署后访问 `https://fionn7sharing.site/api/health`，应看到 `storage: "cloudflare-r2"` 和 `r2Bound: true`。
- 若要换成别的桶名：修改 `wrangler.toml` 的 `bucket_name` 后重新部署。
- `SITE_URL` 已默认设为 `https://fionn7sharing.site`，因此分享链接始终使用正式域名（即使从 workers.dev 地址生成）；本地开发可在 `.dev.vars` 中留空或不设置。

> 部署前请确认已停止旧的 GitHub 存储逻辑；旧站点上公开的 `/api/debug`、匿名上传/删除等接口会随新 Worker 一起消失。

### 首次部署后的验收

```powershell
$env:BASE_URL="https://fionn7sharing.site"
$env:ADMIN_PASSWORD="<你设置的密码>"
npm run test:api
```

`/missing-page` 与 404 检查、静态资源、R2 上传均会真实走线上。测试会创建并删除一个临时文本文件。

---

## 5. 日常使用与管理

### 我的文件

- 侧栏收起：默认是 64px 图标栏，只显示 S 标、导航图标和上传图标；悬停/聚焦可以看名称。点顶部按钮展开为 248px 全侧栏，再点收起；展开/收起偏好记在浏览器本地（`sharing:sidebar`），语音助手仍可读到被隐藏的文字。
- 侧栏导航：全侧栏显示“全部文件 / 最近使用 / 文档 / 图像 / 影音 / 压缩包 / 代码 / 其他”，每项带实时数量；点击后顶栏标题同步变化，页面回到文件区顶部。
- 空间概览：全侧栏底部显示文件数、占用空间、最近更新日期和单文件上限；文件列表状态栏也会显示总大小。
- 顶栏：标题、搜索框（按 `/` 聚焦）、列表/网格切换、刷新按钮和管理员锁；刷新会重新请求 `/api/files`。
- 访客：列表或网格浏览、搜索、按类型筛选、“最近”筛选、悬停看元数据、预览、下载。按 `/` 可以直接聚焦搜索框。
- 上传入口：左侧栏底部“上传文件”按钮；访客点击会先弹出管理员登录，登录后直接打开文件选择器。管理员面板在文件列表上方，仍支持一次选择或拖拽多个文件。
- 桌面（≥1200px）：点击文件在右侧打开速览，左侧列表保留并高亮当前文件；速览可放大到全屏，关闭全屏后回到同一文件的速览。按 Esc 先关闭速览。
- 移动端：≤1023px 时左侧栏收成抽屉，点左上角菜单按钮打开；Esc、点遮罩或选择分类后关闭，抽屉打开时主区不可交互；≤1199px 不显示速览栏，点文件仍打开全屏预览。
- 视图切换：列表 / 网格两种方式，选择会记在浏览器里；网格里图片显示原图，其他文件显示已生成的内容封面（没有封面时回退到线框图标与扩展名）。
- 文件封面：管理员登录后，上传成功的非图片文件会自动生成封面；历史文件或缺少封面时，在管理员面板点“补齐封面”。封面由管理员浏览器用现有预览库渲染（PDF 封面页、Word 首页、Excel 工作表、PPT 首页、文本/代码开头、视频帧、音频波形、ZIP 文件清单），无法解析的二进制文件用类型封面（扩展名 + 文件名 + 分类）兜底；超过 512MB 的视频不抽帧，直接用类型封面。PDF 会等页面完整渲染；如果首页几乎是空白（如借阅说明、空白扫描页），会查看前 3 页并选用内容最多的一页。生成后以 640×400 JPEG 存到 R2 `thumbs/`（≤500KB），在网格和悬停卡显示；列表保持线框图标（与图片文件一致）。
- 滚动：文件列表、桌面侧栏和快速预览保留自己的滚动区域；当它们滚到边界后，继续滚动会自然带动页面，不需要把鼠标移到空白处才能滚动页面。较矮窗口下侧栏会自身滚动，分类与空间概览不会重叠。全屏预览仍会拦截滚动，避免带动背后的页面。首页和分享页底部的版权页脚已移除。
- 最近使用：打开预览或下载会记录到“最近”，最多保留 12 个；清除站点数据即可重置。
- 网格在手机上自动减为两列；分类筛选、最近使用和空间概览都在抽屉里。
- 管理员：点击右上角锁图标 → 输入密码 → 登录。此时才会出现上传区、分享与删除按钮。
- 上传：点击或拖拽多个文件，XHR 展示真实上传进度；保存后列表自动刷新。单文件上限 10 GB：≤32 MiB 直接上传，超过后自动切成 32 MiB 一片的 R2 分片上传；每片传完更新进度，单片失败最多重试 3 次，失败会中止本次分片。
- 分享：在文件行点击分享图标 → 选择 1 小时 / 24 小时 / 3 天 / 7 天 → 生成签名链接。
- 删除：会二次确认；删除后旧分享链接自动失效。
- 支持在线预览：图片、PDF、文本/代码、音频、视频、Word（`.docx`）、Excel（`.xls` / `.xlsx`）、PowerPoint（`.pptx`）。
  - PDF：PDF.js 连续滚动、翻页与页码跳转、缩放/适应宽度、文字选择（有文本层的 PDF）、加密 PDF 密码提示，以及在新标签页打开；页面按需渲染，大文件不会一次性解码全部页面。
  - Word：docx-preview 本地渲染，支持缩放与适应宽度；Excel：SheetJS 本地解析，按工作表标签切换；PPT：pptx-preview 本地渲染，按页翻页。
  - 图片支持适应窗口、1:1 与缩放；文本/代码使用 highlight.js 高亮并支持一键复制；超长文本（>2 MB）提示下载。
  - 旧版二进制 `.doc` / `.ppt` 不标为可预览，直接下载；扫描版 PDF 没有文字层时只显示页面图像。
- 所有预览库都自托管并按需加载；首屏不加载，运行时不访问 jsDelivr、esm.sh 或 Office Online，私有模式和分享页同样可用。
- 文本/代码预览以纯文本/转义后的 HTML 呈现，避免把上传的 HTML 当页面执行。
- SVG 预览由响应头 `Content-Security-Policy: sandbox` 隔离。

![速览：左侧文件列表保留，右侧 PDF.js 查看器、文字层与工具栏](docs/images/preview.jpg)

![深色主题下的速览](docs/images/preview-dark.jpg)

![Excel 预览：工作表标签与行列数提示](docs/images/preview-xlsx.jpg)

![网格视图：PDF 封面、视频帧、音频波形、ZIP 清单、代码开头与类型封面](docs/images/preview-grid.jpg)

### 公开 / 私有模式

`wrangler.toml`：

```toml
[vars]
LIBRARY_PUBLIC = "true"
```

- `"true"`（默认）：文件对访客公开可读；上传、删除、分享仍需管理员登录。适合把文件分享给朋友或公开访问。
- `"false"`：列表、下载、预览都要求管理员 Cookie 或有效的分享链接；分享链接依然可给外部使用。适合只给自己使用。

### 访问与缓存

- **首屏请求**：首页 `<head>` 中的固定内联脚本会读取侧栏偏好，并提前发起一次同源 `GET /api/files`；`app.min.js` 启动后直接复用这个响应。`/api/files` 现在同时返回 `admin` / `adminConfigured`，因此首次加载不再先请求 `/api/session`（该接口仍保留给 API 客户端与测试）。
- **公开文件列表缓存**：当 `LIBRARY_PUBLIC = "true"` 且访客未携带管理员 Cookie 时，匿名 `GET /api/files` 会在 Cloudflare 边缘缓存 **15 秒**（响应头 `X-Sharing-Cache: HIT/MISS`），浏览器端仍返回 `Cache-Control: no-store`；管理员 Cookie 请求始终绕过缓存，直接读取 R2。上传、分片完成和删除会清除当前边缘节点的缓存，其他节点最多陈旧 15 秒。因此访客在文件变更后可能看到约 15 秒的旧列表，管理员始终立即看到最新。
- **静态资源缓存**：`/assets/*` 使用 `Cache-Control: public, max-age=31536000, immutable`，通过 `?v=` 版本号更新（当前 `?v=18`）；HTML 由 Cloudflare 边缘缓存并每次重新验证（`max-age=0, must-revalidate`）。修改静态资源后必须同步提升版本号。
- **构建压缩**：`npm run build` 会运行 `scripts/minify-assets.mjs`，用 esbuild 生成 `styles.min.css` / `app.min.js` / `preview.min.js` / `share.min.js` / `covers.min.js`；页面、模块预加载和动态 `import()` 都引用 `.min` 版本，源文件仍保留在同目录便于修改。首页额外用 `<link rel="modulepreload">` 提前加载 `app.min.js`。
- **封面服务**：`POST /api/thumbnail?key=<文件key>` 由管理员提交 640×400 JPEG（≤512KB；校验管理员 Cookie、同源、JPEG 魔数与文件存在），写入 R2 `thumbs/<文件ID>.jpg`；`/api/files` 随每个文件返回 `thumb` 字段（`/thumb/<文件ID>?v=<时间戳>`）。公开模式下 `/thumb/` 可被访客读取并长期缓存，私有模式仅管理员；生成封面会清除文件列表缓存，删除文件会同步删除封面。`wrangler.toml` 的 `run_worker_first` 已包含 `/thumb/*`。

### 修改站点标题/文案/配色

- 首页文案：`src/index.template.html`
- 侧栏布局与空间概览：侧栏、顶栏、抽屉与收起按钮的结构在 `src/index.template.html`；计数、标题、抽屉开关、侧栏展开/收起与持久化在 `public/assets/app.js` 的 `updateDriveOverview` / `updateNavCounts` / `openSidebar` / `initSidebarState` / `setSidebarExpanded` / `bindEvents`
- 颜色、字体（含等宽小标签）、线宽、圆角、排版：`public/assets/styles.css` 顶部的 `:root` 变量与各区块。改完源码后运行 `npm run build` 重新生成 `.min` 产物；页面实际加载的是 `.min` 文件。
- 文件封面：渲染与上传在 `public/assets/covers.js`，触发与队列在 `public/assets/app.js` 的 `runCoverGeneration` / `scheduleCoverGeneration` / `generateMissingCovers`，存储与访问在 `src/index.ts` 的 `handleThumbnailUpload` / `serveThumbnail` / `listThumbnails`，生成进度层样式在 `styles.css` 的 “Cover generation overlay” 区块。改封面尺寸、质量或等待超时看 `covers.js` 顶部常量；服务端单张上限为 `THUMB_MAX_BYTES`（512KB）。升级 html2canvas 时同步修改 `covers.js` 的 `HTML2CANVAS_PATH` 与 `scripts/copy-vendor.mjs`。
- 站点域名 / OG 文案：搜索 `fionn7sharing.site`（模板与构建脚本）
- 图标：`public/assets/icons.svg`

---

## 6. 从旧 GitHub 文件迁移到 R2

旧数据（Release 资产 / `files/` 目录）不会自动搬运，需要运行一次迁移脚本。脚本会：

1. 读取旧文件列表（GitHub 仓库或旧站点公开 API）；
2. 下载每个文件并计算 SHA-256；
3. 登录新站点，通过正常的 `/api/upload` 上传到 R2（保留原文件名与上传日期）；
4. 写入 `migration-manifest.json`（已加入 `.gitignore`），可重复运行：已存在的显示名会跳过；
5. 新站点文件列表按显示名去重。

### 推荐方式：GitHub API（需 token，避免 60 次/小时的匿名限流）

```powershell
$env:BASE_URL="https://fionn7sharing.site"
$env:ADMIN_PASSWORD="<你的管理员密码>"
$env:GITHUB_TOKEN="<最小权限的 GitHub token>"
npm run migrate
```

先小范围试跑：

```powershell
$env:MAX_MB="1"       # 只迁移小于 1 MB 的文件
$env:LIMIT="10"       # 只看前 10 个
npm run migrate
```

或者只列出、不下载：

```powershell
$env:DRY_RUN="1"; npm run migrate
```

迁移完成后可逐个文件复核大小与 SHA-256（会重新下载全部文件，适合最终验收）：

```powershell
$env:BASE_URL="https://fionn7sharing.site"
npm run verify:migration
```

### 备选：旧站点仍在线时

```powershell
$env:LEGACY_SITE="https://fionn7sharing.site"
$env:ADMIN_PASSWORD="<新站管理员密码>"
npm run migrate
```

> 如果先用新代码覆盖了 `fionn7sharing.site`，旧站点 API 就不存在了；这时请使用 GitHub API + token，或者先把新 Worker 部署到临时 workers.dev 地址，从旧站迁移完成后再切换自定义域名。

### 迁移检查清单

- [ ] 对比旧站点/旧仓库文件数量与迁移后列表数量（旧仓库实际有 43 个 Release 资产；旧站点因 GitHub API 默认分页只显示 30 个）。
- [ ] 抽查大文件（PPTX、PDF、视频、压缩包）的下载与预览。
- [ ] 若有 GitHub 资产处于非 `uploaded` 状态（例如 `starter`），脚本会跳过并在日志中说明；这类文件需要从本地原文件手动补传。
- [ ] `migration-manifest.json` 中记录 SHA-256，可用于复核。
- [ ] 确认新站无误后，撤销旧 `GITHUB_TOKEN`（旧 `/api/debug` 曾暴露其前缀），并把旧仓库 Release 资产 / `files/` 清理或把仓库设为私有——**旧的公开 GitHub 下载链接不会因为换站自动失效**。
- [ ] 迁移后新 Worker 不再需要 `GITHUB_TOKEN`；如曾为迁移设置，请 `npx wrangler secret delete GITHUB_TOKEN`。

---

## 7. 用 DeepSeek Harness 接入 GitHub 仓库

最简单的路径是 **git + GitHub CLI**（DSH 与本机共享文件系统，直接在工作区里改代码、测试、提交即可）：

```powershell
# 安装 GitHub CLI 后
gh auth login
gh auth setup-git

git remote -v          # 应指向 https://github.com/Fionn7/Sharing.git
git status
git checkout -b feat/your-change
# 修改、构建、测试……
git add -A
git commit -m "Update Sharing"
git push -u origin feat/your-change
gh pr create --fill   # 或者直接合并到 main
```

建议使用**仅授权 `Fionn7/Sharing` 一个仓库的 fine-grained PAT**（或 SSH deploy key）：

- Contents: Read and write
- Pull requests: Read and write（需要走 PR 时）
- Metadata: Read
- 不要授予 Administration / Secrets / Actions / Workflows 写权限，除非确实需要改工作流。

GitHub CLI 的 OAuth 登录令牌权限较宽；如果希望最小权限，可用 `GH_TOKEN` 环境变量注入 fine-grained PAT。

### 在 DSH 里使用官方插件（可选）

DSH 有一个官方可选插件「Change requests & worktrees / 变更请求与 worktree」，它可以把 GitHub PR 显示在会话旁边、跟进检查和评审；**要求主机上已安装 `gh` 并已登录**。启用后适合持续维护这个仓库；它不是 git 本身的替代品，代码修改仍走本地 git。

### 通过 MCP 接入（可选，偏只读）

如果希望 DSH 直接在对话里查询仓库的 Issues/PR/代码，可配置 GitHub MCP server（`github/github-mcp-server`）。最小只读配置示例（PAT 从环境变量读取，**不要把 token 写进仓库**）：

```yaml
- insert:
    - id: mcp-github
      name: '@deepseek-ai/dsh-mcp-client'
      config:
        serverName: github
        transport: streamable-http
        url: https://api.githubcopilot.com/mcp/
        headers:
          Authorization: !!js '`Bearer ${process.env.GITHUB_MCP_PAT}`'
          X-MCP-Toolsets: repos,pull_requests,issues
          X-MCP-Readonly: "true"
```

更多资料见 [docs/RESEARCH.md](docs/RESEARCH.md#5-dsh-接入-github-的路径)。

---

## 8. 已知限制与后续可做

- 列表直接使用 R2 `list()`（单次最多 1000 个对象并自动翻页），目前适合几十到几百个文件；如果未来需要全文搜索、下载计数、缩略图或权限分级，建议把索引放进 D1 或 KV，R2 只存字节。
- 单文件上限 10 GB（`MAX_UPLOAD_MB = 10240`）。≤32 MiB 走直传；更大的文件自动走 R2 分片上传（32 MiB/片）。直传接口 `/api/upload` 仍限制 100 MB，因为 Workers 单次请求体有上限；分片接口每片 32 MiB，绕过该限制。分片上传经 Worker 绑定调用 R2 的 multipart API，每个分片都会校验管理员会话与同源请求，完成时核对实际大小与开始时声明的大小；失败会主动 abort，未完成的分片 R2 默认 7 天后自动清理。
- R2 免费层只有 10 GB-month 标准存储：上传一个接近 10 GB 的文件会占满免费存储额度（并影响现有文件）；需要长期存放大文件时请先确认 R2 套餐。
- 公开模式下匿名 `GET /api/files` 有 15 秒 Cloudflare 边缘缓存：上传、删除或分片完成后，访客最多可能看到约 15 秒的旧列表（管理员 Cookie 请求始终绕过缓存并立即看到最新）。
- 静态资源（`/assets/*`）采用 1 年 `immutable` 缓存；每次改动静态资源都要同步提升 `?v=` 版本号并运行 `npm run build`，否则回访用户可能长期使用旧文件。
- 封面生成在管理员浏览器中完成：生成时会重新读取文件并用全屏进度层阻塞页面（可取消）；PDF/Office/视频封面依赖浏览器渲染，大 PDF 首页超过约 90 秒仍未渲染完成会回退为类型封面，超过 512MB 的视频不抽帧，旧版 `.doc` / `.ppt` 以及无法解析的二进制文件使用类型封面。没有服务端后台生成队列。
- 封面是文档/音视频内容的快照：公开模式下所有访客都能在列表里看到这些缩略图（与文件本身可公开访问一致）；如果某类内容不应出现在封面里，请不要生成封面，或切换为私有模式。删除文件会同时删除其封面。
- `html2canvas` 只在管理员生成封面时按需加载，访客首屏不会加载；封面图在网格里 `loading="lazy"`，不会让首屏请求变重。
- 分享链接没有“提前撤销单个链接”的服务端列表；删除文件或轮换 `SHARE_SECRET` 会让所有相关链接失效。若需要单链接撤销/下载次数限制，可加 D1/KV 记录。
- 登录接口只有 350 ms 失败延迟；建议在 Cloudflare Dashboard 为 `/api/login` 配 Rate Limiting 规则，或启用 Cloudflare Access / Turnstile。
- 字体使用系统 Segoe UI / Microsoft YaHei，等宽小标签使用 Cascadia Mono / Consolas；不下载 webfont；在非 Windows 系统会回退到 system-ui 或系统等宽字体，视觉细节会略有不同。
- 速览是桌面布局（≥1200px，侧栏同时显示）；更窄的窗口会回退到全屏预览。悬停元数据卡只在有鼠标的设备上出现，触屏用点击预览即可。
- 手记板块已移除，不再生成文章页和 RSS；旧 `/notes/*`、`/notes` 会 301 到 `/#library`，`/feed.xml` 会 301 到首页。
- 品牌图标与 OG 图由线条版 Logo 生成，不再使用校园照片：`site-audit/browser-tools/make-brand-assets.mjs` 会输出 `favicon.svg`、`apple-touch-icon.png` 与 `og.jpg`（源文件：`public/assets/logo-mark.svg`）。
- 旧的 `.github/workflows/upload-pdf.yml`、`backup.ps1`、`sync.ps1` 是上一版的遗留文件；不参与新站点运行，可自行删除或按需保留。

---

## 9. 参考与致谢

- 界面方向：极简线条——纸白/近黑、发丝线边框、等宽小标签、直角与 2–4px 微圆角，系统字体、浅/深色自动切换；沿用左侧栏 + 顶栏的信息架构，但不再使用渐变、极光、发光或 3D 动效。
- 品牌：线条版 S 标 + 细字重 Sharing 字标；`logo-mark.svg` 是唯一图形源，OG 与各尺寸图标由 `site-audit/browser-tools/make-brand-assets.mjs` 生成。
- 文件工作区与侧栏布局参考：Dropbox 的快速预览、OneDrive / SharePoint 的 Fluent 2 列表与详情、Google Drive 的悬停卡、Cloudreve 的网格 + 侧栏、Nextcloud 的导航与存储用量、Linear 的层级与克制用色；只借鉴交互方式，未复制代码或素材（详见 [docs/RESEARCH.md](docs/RESEARCH.md) 第 4 节）。
- 文件预览与封面组件：[PDF.js](https://github.com/mozilla/pdf.js)、[docx-preview](https://github.com/VolodymyrBaydalka/docxjs)、[JSZip](https://github.com/Stuk/jszip)、[SheetJS CE](https://sheetjs.com/)、[pptx-preview](https://www.npmjs.com/package/pptx-preview)、[highlight.js](https://github.com/highlightjs/highlight.js)、[html2canvas](https://github.com/niklasvh/html2canvas)，均按各自许可自托管；版本、许可与 `npm audit` 备注见 [docs/THIRD-PARTY.md](docs/THIRD-PARTY.md)。
- 调研过程中参考过的博客与文件分享项目见 [docs/RESEARCH.md](docs/RESEARCH.md)；旧的纸张/衬线方案已弃用。
- R2 与 Workers 文档、社区项目见 [docs/RESEARCH.md](docs/RESEARCH.md)。

> Sharing 是一个放文件的地方，界面尽量保持简单。
