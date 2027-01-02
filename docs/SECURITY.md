# 安全说明

这份文档记录改版前发现的问题、新版采取的控制，以及上线后仍需你完成的操作。旧版的主机名是 `fionn7sharing.site`，代码在 `Fionn7/Sharing`。

## 1. 旧版实测问题

| 级别 | 问题 | 证据 |
| --- | --- | --- |
| 严重 | `/api/debug` 无需登录，返回 `tokenConfigured: true`、`tokenPrefix`（GitHub Token 前 10 个字符 + `...`）、当前 Token 对应用户名与仓库访问状态 | 实测 `GET /api/debug` 返回 200，`tokenInfo.user = Fionn7` |
| 严重 | `POST /api/upload`、`DELETE /api/files/...`、`POST /api/share` 都没有登录校验；文件列表也公开 | 阅读旧 `src/index.ts` 路由与处理函数确认；匿名可列出 30 个文件 |
| 严重 | 全局 `Access-Control-Allow-Origin: *`，且写接口无鉴权，任意站点可跨域调用删除/上传 | 旧源码 `corsHeaders`；`OPTIONS /api/upload` 实测返回 `Access-Control-Allow-Origin: *` |
| 高 | 分享签名密钥缺省时回退到源码里的固定字符串 `sharing-app-default-secret-key-2026` | 用默认为 `SHARE_SECRET` 生成签名后，对线上分享链接的签名复核一致，证明线上未设置该密钥 |
| 高 | 分享链接校验把签名中的 `-` 当成分隔符；base64url 签名本身可能含 `-`，实测生成链接随即返回 403 | 实测一次生成 token 分成 3 段，访问返回 403 |
| 高 | 文件名可含单引号，前端把文件名直接拼进内联 `onclick="...('${escapeHTML(name)}')"`；`escapeHTML` 不转义单引号，可形成存储型 XSS | 旧 `sanitizeFilenameLight` 只过滤 `\/\?%*:|"<>`；`escapeHTML` 用 textContent，不转义 `'`；模板拼接确认 |
| 中 | 上传处理把完整请求头、表单内容、所有 Release 资产打印到日志 | 旧源码大量 `console.log`；若后续加 Cookie 会泄露会话 |
| 中 | 预览代理会把上传的 SVG 以 `image/svg+xml` 直接同源返回；直接打开时可能执行脚本 | 旧预览白名单含 `svg`，且响应无 sandbox |
| 中 | 缺少 CSP、X-Frame-Options、Referrer-Policy 等响应头 | 旧站响应头实测 |
| 低 | 旧 GitHub 仓库公开保存 43 个 Release 资产（旧站因未翻页只显示 30 个），包含 APK、KMS 工具等 | GitHub API / 旧站 API 对比 |

> 旧版 `/api/debug` 只暴露 Token 前 10 位，本身不足以直接使用 Token，但仍建议**立即轮换旧 GitHub Token**。旧仓库及其 Release 资产在迁移完成前仍是公开的；换站不会自动让它们下线。

## 2. 新版控制

### 身份与授权

- 管理员密码只存于 Cloudflare Secret `ADMIN_PASSWORD`；前端不保存密码。
- 登录成功后下发 `sharing_admin` Cookie：
  - `HttpOnly`（JS 不可读取）；
  - `SameSite=Lax`；
  - `Secure`（HTTPS 下自动加上）；
  - 7 天有效；
  - 值是 `${expires}.HMAC-SHA256("sharing-admin-session:${expires}")`，使用 `ADMIN_PASSWORD` 作为 HMAC 密钥 —— 改密码即让所有旧会话失效。
- 密码比较先做 SHA-256 再做固定时间异或比较；失败延迟 350 ms（建议再配 Cloudflare Rate Limiting）。
- 所有写接口（直传、分片上传、删除、创建分享、提交封面）都要求有效 Cookie + 同源 `Origin` 校验；`SameSite=Lax` 作为第二层 CSRF 防护。
- 未授权 API 返回 401 JSON；管理状态由 `/api/files`（首屏，随响应返回调用者自己的 `admin` / `adminConfigured`）或 `/api/session`（API 客户端）查询，不泄露任何密钥。

### 存储与文件访问

- R2 桶保持私有（不绑定公开域名）；Worker 通过 `FILES` 绑定访问。
- 对象 key 是 `library/<UUID>[.ext]`，不包含用户文件名；原始文件名（URI 编码）与上传时间存 `customMetadata`。
- 上传：仅管理员，单文件上限 10 GB；直传接口 `/api/upload` 限 100 MB，>32 MiB 的文件由页面自动改用 R2 分片（32 MiB/片）。空文件名/非法 Content-Length/超限会被拒绝；`Content-Type` 需通过白名单正则。分片接口 `start` / `part` / `complete` / `abort` 都校验管理员 Cookie 与同源；`part` 限制每片 32 MiB，`complete` 校验分片编号连续且实际对象大小等于开始时的 `expectedSize`，大小不符会删除对象并拒绝；失败时前端调用 `abort`。未完成的分片 R2 默认 7 天后自动清理。
- 列表：公开模式下任何人可读；`LIBRARY_PUBLIC=false` 时仅管理员可读，文件下载/预览需管理员或有效分享签名。
- 分享：
  - `SHARE_SECRET` 必填，缺失时分享功能返回 503；
  - 签名格式 `${expires}.base64url(HMAC-SHA256("share:<key>:<expires>"))`，只签发 1 / 24 / 72 / 168 小时；
  - 签名绑定对象 key，不能拿来访问其他文件；
  - 验证先检查过期时间，再使用 WebCrypto `verify`（固定时间）；
  - 链接只支持 GET/HEAD，页面设置 `Referrer-Policy: no-referrer`，`Cache-Control: no-store`；
  - 删除文件后分享页/预览/下载返回 404；轮换 `SHARE_SECRET` 让全部旧链接失效。
- 下载：`Content-Disposition: attachment`；预览：仅白名单类型允许 `inline`，未知类型 415；支持 Range 但先验证 key 与访问权限。
- 封面：管理员 `POST /api/thumbnail?key=<文件key>` 上传 640×400 JPEG（≤512KB），服务端校验 Cookie、同源、`Content-Type: image/jpeg`、JPEG 魔数、字节数与目标文件存在，写入 R2 `thumbs/<文件ID>.jpg`（`customMetadata` 记录来源文件 key 与生成时间）。对象 key 只含文件 ID，不含文件名；`GET/HEAD /thumb/<ID>` 仅接受 8–80 位 `[A-Za-z0-9_-]` ID。公开模式可被任何人读取并长期缓存，私有模式仅管理员可读（其他情况 404）；不存在的封面返回 404。删除文件会同时删除对应封面；提交封面会清除公开文件列表缓存。`/api/files` 只返回封面地址与版本戳，不暴露 `thumbs/` 中的其他元数据。
- 路径校验：key 必须以 `library/` 开头，不含 `..`、`\`、NUL；长度 ≤300；非法返回 400。
- 预览安全：
  - 文本/代码、HTML 一律以 `text/plain` 返回，前端用 `textContent` 显示；
  - SVG 预览响应带 `Content-Security-Policy: sandbox; default-src 'none'; style-src 'unsafe-inline'; img-src data:`，避免直接打开时执行脚本；
  - HTML 文件不会作为页面预览；
  - 预览不再使用 iframe：PDF、Office、图片、音视频都由同源页面用 fetch / PDF.js / 本地解析库渲染；非 SVG 的 inline `/preview` 响应设置 `frame-ancestors 'none'`，页面级响应为 `X-Frame-Options: DENY`。

### 前端与响应头

- 静态页面 `_headers`：
  - CSP：`script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval' https://static.cloudflareinsights.com`，`connect-src 'self' https://cloudflareinsights.com https://static.cloudflareinsights.com`，`font-src 'self' data: blob:`，`worker-src 'self' blob:`，`frame-ancestors 'none'`，`object-src 'none'`，`base-uri 'self'`，`form-action 'self'`；已移除 jsDelivr 与 esm.sh；
  - `'wasm-unsafe-eval'` 仅允许同源脚本编译 WebAssembly，用于 PDF.js 自托管的 JPEG 2000 / JBIG2 / ICC 解码器（扫描或图像型 PDF 会用到）；它不等同于 `'unsafe-eval'`，不允许字符串 `eval` 或 `new Function`。首页与分享页的 CSP 都已包含该来源。
  - `script-src` 中的 `'unsafe-inline'` 是为了兼容 Cloudflare 在边缘自动注入的 Bot Detection 内联脚本（其含随机 ray/时间戳，哈希每次不同，无法用 hash 白名单）。本站第一方脚本除首页 `<head>` 里一段固定的启动脚本外，全部是外部文件；该脚本只读取 `localStorage` 的 `sharing:sidebar` 给 `<html>` 加 class，并提前发起一次同源 `GET /api/files`（`credentials: 'same-origin'`），不含用户输入或动态拼接。JS 中不使用内联事件处理器，用户数据也不拼入脚本。**如果关闭 Cloudflare 的 Bot Fight Mode / JavaScript Detections，可以删掉 `'unsafe-inline'`（并改用 hash 或外部脚本承载该启动逻辑），恢复更严格的脚本来源限制。**
  - `X-Content-Type-Options: nosniff`、`X-Frame-Options: DENY`、`Referrer-Policy: strict-origin-when-cross-origin`、`Permissions-Policy`；
- 静态资源（`/assets/*`）使用 `Cache-Control: public, max-age=31536000, immutable`，CSS/JS/图标/OG 通过 `?v=` 版本号更新，第三方库按版本号分目录；HTML 由边缘缓存并每次重新验证（`public, max-age=0, must-revalidate`）。修改静态资源后必须提升版本号，否则回访用户可能长期使用旧文件。
- 手记页面与 RSS 已移除，`/notes`、`/notes/*`、`/feed.xml` 只通过 Worker 返回 301 跳转，不再提供旧文章 HTML；相关路径已加入 `wrangler.toml` 的 `run_worker_first`，避免被静态 404 页面接管；
  - `/assets/*` 不再设置 `Access-Control-Allow-Origin: *`；字体使用系统 Segoe UI / 微软雅黑与系统等宽字体，不加载 webfont。
- 分享页与错误页由 Worker 直接返回，单独设置 CSP / `no-referrer` / `DENY`。
- 返回给浏览器的 API 响应仍统一为 `Cache-Control: no-store`。例外只发生在 Cloudflare 内部的边缘缓存：当 `LIBRARY_PUBLIC = "true"` 时，匿名 `GET /api/files` 会以不含 Cookie 的固定缓存键在边缘保存 15 秒（浏览器收到的仍是 `no-store`；响应头 `X-Sharing-Cache: HIT/MISS` 便于诊断）。携带有效管理员 Cookie 的请求始终绕过缓存并直接读取 R2；上传、分片完成和删除会删除当前节点缓存，其他边缘节点最多陈旧 15 秒。缓存内容只有公开的文件元数据（名称、大小、时间、类别）与 `admin: false`，不包含管理员信息或凭证；私有模式（`LIBRARY_PUBLIC = "false"`）不写缓存。`/api/files` 会在响应中返回调用者自己的 `admin` / `adminConfigured` 布尔值，替代首屏原先的 `/api/session` 请求；`/api/session` 接口仍保留。
- 前端所有动态文本/属性用 `escapeHTML()`；文件列表与预览面板不再把文件名拼进内联事件处理器，而是用 `data-key` + 事件委托；`ICON_KINDS` 白名单限制图标 symbol 名称。
- 文件工作区与侧栏状态只在浏览器 `localStorage` 保存视图偏好（`sharing:file-view`）、侧栏展开偏好（`sharing:sidebar`，`expanded` / `collapsed`）和最近打开/下载的文件 key（`sharing:recent-files`，最多 12 个）；不存文件内容、管理员密码、会话 Cookie 或分享令牌，key 仅用于在已加载的公开文件列表中排序与过滤。最近记录在渲染前按当前列表校验，删除文件后自动清理。悬停卡的名称、元数据与提示文字用 `textContent` 写入，封面来自受限的固定模板。
- 侧栏改版没有新增第三方脚本、远端请求或放宽 CSP；侧栏数量与标题是本地计算，刷新按钮只调用既有的 `/api/files`，移动端抽屉遮罩和 `inert` 都是前端状态。桌面速览复用原有的自托管预览库，移动端仍用全屏 `<dialog>`。
- 极简线条改版（2027-01-02）同样没有新增第三方脚本、远端请求或放宽 CSP：线条版 Logo 是本地 SVG（`/assets/logo-mark.svg`），favicon、Apple 图标与 OG 图也都是同源静态资源；新版界面移除了极光背景、指针高光、3D 倾斜与品牌流光，`app.js` 不再监听文件区的 `pointermove`，所有外观变化只由 CSS 变量、颜色过渡与既有组件状态实现，没有引入新依赖。侧栏展开偏好通过 `sharing:sidebar` 保存在本地，并由首页一段固定内联脚本在首屏绘制前读取；开关逻辑在 `app.js`，只切换根元素 class 与 `aria-expanded`。该启动脚本还会提前发起一次页面本来就要做的同源 `/api/files` 请求（按同源规则自动携带 Cookie），不增加请求种类，也不传输额外数据。
- 访问优化（2027-01-02）：新增构建期 esbuild 压缩（`.min` 产物）、`modulepreload` 与模块预取；这些只是同源静态文件与既有 API 请求，不改变 CSP 或信任边界。`/api/files` 的公开边缘缓存只存公开元数据，管理员请求绕过且写操作会主动清除当前节点缓存；没有新增第三方脚本或运行时 CDN 请求。
- 文件封面（2027-01-02）：`covers.min.js` 与 `vendor/html2canvas/1.4.1/html2canvas.esm.js` 都是同源自托管脚本，只在管理员生成封面时动态加载；访客页面不会加载它们，也没有新增 CSP 来源或运行时 CDN 请求。封面图通过同源 `<img>` 加载，URL 由服务端 `thumb` 字段与固定 `/thumb/<ID>` 路由组成；渲染用临时 DOM 中的文件名/正文均按预览器原有方式处理，截图结果只作为图片写回 R2。`wrangler.toml` 的 `run_worker_first` 已加入 `/thumb/*`，确保封面请求经过访问控制而不是被静态资源规则直接返回。私有模式下封面与文件一样只对管理员可见。
- 没有 CORS 通配符，也没有开放 `OPTIONS` 预检的 ACAO；API 只服务同源站点。
- 旧 `/api/debug`、`/api/upload-debug` 已删除；新代码无请求头/表单的详细日志。

### 供应链

- 首页不加载任何第三方脚本；运行时不请求 CDN。
- 所有预览库都自托管在 `public/assets/vendor/<name>/<version>/`，只在打开对应文件时动态加载：
  - PDF.js 6.5.438（Apache-2.0）：`pdf.min.mjs`、主 worker、渲染 worker、cmaps、standard fonts、wasm、iccs；
  - docx-preview 0.4.1（Apache-2.0）与 JSZip 3.10.2（MIT）；
  - SheetJS Community Edition 0.20.3（Apache-2.0，官方 CDN 包，修复了 npm 0.18.5 的 prototype pollution / ReDoS 告警）；
  - pptx-preview 1.0.7（ISC），用 esbuild 打包其依赖 tslib、lodash、uuid、ECharts、ZRender、JSZip；
  - highlight.js 11.13.0（BSD-3-Clause）。
  - html2canvas 1.4.1（MIT）：仅管理员生成文档/表格/PPT 封面时按需加载，由 esbuild 打包为 `html2canvas/1.4.1/html2canvas.esm.js`，许可文件随产物存放。
- `scripts/copy-vendor.mjs` 负责复制 PDF.js 资源和重新打包 pptx-preview 与 html2canvas；`npm run build` / `npm run deploy` 会先执行它。版本与许可清单见 [THIRD-PARTY.md](THIRD-PARTY.md)。
- `npm audit` 仍报告的中危告警集中在 pptx-preview 传递依赖：ECharts 5.6 的 Lines 交互式 tooltip XSS、uuid 10 的 v3/v5/v6 buffer 边界；本站只做静态幻灯片渲染，不调用相关路径。`wrangler` / `miniflare` / `ws` 的告警属于开发工具，不进入 Worker 或浏览器产物。升级上游依赖时再跟随处理。
- 字体使用系统 Segoe UI（不加载 webfont）；图标、背景图与预览库全部自托管。旧的 jsDelivr / esm.sh 地址和 SRI 机制已移除。

## 3. 上线后必须做的事

1. **设置强密钥**：`ADMIN_PASSWORD` 用 24+ 字节随机值；`SHARE_SECRET` 用 32+ 字节随机值。示例（PowerShell）：
   ```powershell
   $bytes = New-Object byte[] 32; [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
   [Convert]::ToBase64String($bytes)
   ```
2. **轮换旧 GitHub Token**：GitHub → Settings → Developer settings → Personal access tokens；撤销旧 token（旧 `/api/debug` 曾暴露前缀）。新版部署时已从 Cloudflare Worker 中删除旧的 `GITHUB_TOKEN` secret；但 GitHub 上的那枚 token 本身仍需要你在 GitHub 设置里撤销。
3. **处理旧公开数据**：迁移并核对后，删除旧仓库 `files` Release 的资产与 `files/` 目录，或把仓库设为私有；否则旧公开下载 URL 仍然有效。
4. **Cloudflare Rate Limiting**：为 `/api/login` 设置如 10 次/分钟/IP，为 `/api/upload` 设置合理上限。可选加 Cloudflare Turnstile 或 Access。
5. **决定资料库可见性**：博客形态保持 `LIBRARY_PUBLIC = "true"`；若含敏感文件，改为 `"false"`，并确认已迁移的分享链接仍可给外部使用。注意：公开模式下，任何人只要拿到 `/download/<key>` 或 `/preview/<key>` 就能读取该文件；key 是随机 UUID，但会出现在 `/api/files` 列表中。
6. **部署后验收**：`/api/health`、管理员登录、上传/删除、分享链接、`/api/debug` 返回 404、跨域请求不带 ACAO、静态页面 CSP 生效（见 `scripts/smoke-test.mjs`）。
7. **旧分享链接**：旧的 `/s/...` 链接使用旧签名格式与旧 GitHub 路径，新 Worker 不会验证通过；请删除后重新生成。旧 `/download/` 与 `/preview/` 也不再指向 GitHub 文件。
8. **备份**：R2 免费额度内可定期用 `rclone` 或 Worker 管理员脚本备份桶；对象 key 为随机 UUID，显示名只存在元数据里，**导出时请一并导出 `customMetadata`**（迁移清单里也有名称与哈希）。
9. **Cloudflare Access（可选）**：若启用 Access 保护整个域名，访客与外部分享接收者都会先被要求登录；需要为 `/s/*`、`/download/*`、`/preview/*` 配置 bypass 策略，或仅用于后台路径。公开博客一般不需要 Access。

## 4. 已知限制

- 只有单管理员密码，没有 2FA、账户体系或登录审计；忘记密码需在 Cloudflare 重新 `wrangler secret put ADMIN_PASSWORD`。
- 分享链接是无状态 bearer token，无法“单独提前撤销某一条”；删除文件或轮换 `SHARE_SECRET` 才会失效。
- 公开模式下，文件列表与文件本身是公开的；这是公开文件站的产品选择，不是漏洞。需要私密时把 `LIBRARY_PUBLIC` 设为 `"false"`。
- 预览全部在浏览器本地完成：复杂 Word/PPT 的保真度受解析库限制；旧版二进制 `.doc` / `.ppt` 不提供在线预览；扫描版 PDF 没有文字层；大 Office 文件在低配设备上解析可能较慢。需要像素级还原时请下载后用 Office 打开。
- 封面也在管理员浏览器内生成：没有服务端渲染或后台队列，管理员需要登录并保持页面打开；PDF 等待超过约 90 秒、视频大于 512MB、旧 `.doc` / `.ppt` 以及其他无法解析的二进制文件会使用类型封面。内容封面是文件内容的快照，公开模式下访客可见；如不希望暴露首页/首帧内容，请不要生成封面或切换为私有模式。
- Workers 单次请求体仍限 100 MB，所以大文件必须走 32 MiB 分片的 R2 multipart；直传 API 上限 100 MB，总单文件上限 10 GB。R2 免费层只有 10 GB-month 存储，上传接近 10 GB 的文件会占满免费额度。
- 旧的 GitHub 仓库历史（含早期提交）可能仍保留已删除的文件；仅删除 Release 资产不够彻底，需评估是否需要清理历史或重建仓库。

## 5. 事件响应备忘

- 若怀疑管理员密码泄露：立即 `npx wrangler secret put ADMIN_PASSWORD`（所有旧 Cookie 失效），检查 R2 对象列表与分享链接，必要时轮换 `SHARE_SECRET`。
- 若怀疑 `SHARE_SECRET` 泄露：轮换后所有分享链接失效，重新生成需要的链接。
- 若 R2 数据被误删：检查 Cloudflare 回收站/版本（如已启用），或从 `migration-manifest.json` 与本地备份恢复。
- 若旧 GitHub 仓库发现异常上传/删除：检查 Releases 审计，撤销 token，启用 branch protection。
