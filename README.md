# Sharing

> 把值得留下的，收进同一个地方。

`Sharing` 现在是一处**个人博客 + 资料库**：手记是静态生成的，资料通过 Cloudflare R2 存储，并由同一个 Worker 提供上传、下载、在线预览、限时分享和后台管理。

- 线上地址：<https://fionn7sharing.site>
- 设计气质：暖纸色、墨黑衬线、单一朱砂强调色、编号与细线、宽留白
- 运行方式：Cloudflare Workers + Workers Static Assets + R2
- 运行时不再依赖 GitHub Releases / Contents 存文件

![Sharing 首页（本地演示数据）](docs/images/home.jpg)

<p align="center"><sub>首页 · 纸页、衬线、编号与宽留白；手记在线可读，资料在下方可预览/下载。</sub></p>

---

## 1. 这版做了什么

| 方面 | 之前 | 现在 |
| --- | --- | --- |
| 文件存储 | GitHub Releases / Contents | Cloudflare R2（私有桶 + Worker 代理） |
| 页面 | 深色玻璃拟态，单页文件工具 | 纸张/编辑部风格的个人博客，手记独立成页 |
| 字体与图标 | Tailwind CDN、Font Awesome CDN、运行时生成 CSS | 自托管 CSS + 自托管开源字体 + 内联 SVG 图标 |
| 首页体积 | 约 960 KB、首屏加载 Excel/Word/PPT 解析库 | 首屏约 376 KB（其中自托管字体 230 KB），Office 库仅在打开对应文档时加载 |
| 后台 | 无鉴权，任何人可上传/删除/生成链接 | 管理员密码 + HttpOnly 签名 Cookie；写操作同源校验 |
| 调试接口 | `/api/debug` 暴露 Token 前缀 | 已移除 |
| 分享链接 | 默认密钥硬编码、签名可能含 `-` 导致失效 | 必须配置 `SHARE_SECRET`；新格式签名稳定 |
| 安全响应头 | 基本没有 | CSP、HSTS、X-Frame-Options、Referrer-Policy 等 |
| 文件列表 | 每次请求都实时访问 GitHub API | R2 `list()`，元数据随对象保存 |

详细的安全说明见 [docs/SECURITY.md](docs/SECURITY.md)，视觉规范见 [docs/DESIGN.md](docs/DESIGN.md)，GitHub 调研见 [docs/RESEARCH.md](docs/RESEARCH.md)。

---

## 2. 目录结构

```
.
├─ public/                     # Workers Static Assets（直接对外提供）
│  ├─ index.html               # 构建生成
│  ├─ 404.html                 # 构建生成
│  ├─ notes/<slug>/index.html  # 构建生成的手记页面
│  ├─ feed.xml / sitemap.xml / robots.txt  # 构建生成
│  ├─ _headers                 # 静态资源安全头 / 缓存策略
│  └─ assets/
│     ├─ styles.css            # 手写设计系统（无 Tailwind 运行时）
│     ├─ app.js                # 首页：资料列表、预览、登录、上传、分享
│     ├─ preview.js            # 供首页与分享页共用的预览渲染器
│     ├─ share.js              # 分享页渲染入口
│     ├─ icons.svg             # 自定义 SVG 图标精灵
│     ├─ fonts/                # 自托管 Instrument Serif + Noto Serif SC
│     ├─ hero-960.webp / hero-1440.webp
│     ├─ og.jpg / favicon.svg / apple-touch-icon.png
├─ src/
│  ├─ index.ts                 # Worker：R2 文件 API、鉴权、分享、预览/下载
│  ├─ index.template.html      # 首页模板
│  ├─ note.template.html       # 手记模板
│  ├─ 404.template.html
│  ├─ share.template.html      # 动态分享页模板（Worker 运行时填充）
│  └─ content/notes/*.md       # 手记 Markdown + front matter
├─ scripts/
│  ├─ build.mjs                # 生成首页、手记、RSS、sitemap、robots
│  ├─ smoke-test.mjs           # API 端到端冒烟测试（22 项）
│  └─ migrate-github-to-r2.mjs # 旧 GitHub 文件 → R2 的一次性迁移脚本
├─ docs/
│  ├─ DESIGN.md
│  ├─ SECURITY.md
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

`npm run dev` 会先构建静态页面，再启动 `wrangler dev`（<http://127.0.0.1:8787>）。本地 R2 由 Wrangler 模拟，不需要登录 Cloudflare。

本地开发密码在 `.dev.vars`（已加入 `.gitignore`）：

```dotenv
ADMIN_PASSWORD=sharing-local-dev-admin
SHARE_SECRET=sharing-local-dev-share-secret
LIBRARY_PUBLIC=true
MAX_UPLOAD_MB=100
```

其他命令：

```powershell
npm run build       # 重新生成 public/ 下的 HTML / RSS / sitemap / robots
npm run typecheck   # TypeScript 检查
npm run test:api    # 需要先启动 npm run dev；默认使用 .dev.vars 里的管理员密码
```

`npm run test:api` 覆盖：健康检查、匿名越权（上传/删除/分享/跨站请求）、登录、R2 上传与元数据、列表、文本预览、Range、下载/HEAD、416、分享页、篡改签名、非预览类型、路径穿越、删除与登出、静态资源与安全头。

> 该测试默认站点处于 `LIBRARY_PUBLIC = "true"`（公开资料库）模式；切到私有模式后，请使用 `scripts/smoke-test.mjs` 中的管理员 Cookie 逻辑，或参考 `docs/SECURITY.md` 的私有模式验收项。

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

### 手记

在 `src/content/notes/` 新增一个 Markdown 文件，例如 `2027-02-14.md`：

```markdown
---
title: 标题
date: 2027-02-14
summary: 首页卡片上的一两句话摘要。
tags:
  - 手记
  - 标签
---

正文……
```

然后：

```powershell
npm run build
npm run deploy
```

构建时会自动生成首页卡片、独立文章页、RSS、sitemap，并按日期排序。手记编号按时间递增：较早的文章是 `No. 01`，最新的一篇编号最大。

> `public/notes/<slug>/` 是构建产物；增删文章后重新构建即可。文章 slug 默认取文件名，也可以用 front matter 的 `slug` 指定。

### 资料库

- 访客：浏览列表、搜索、按类型筛选、预览、下载。
- 管理员：点击右上角锁图标 → 输入密码 → 进入编辑模式。此时才会出现上传区、分享与删除按钮。
- 上传：点击或拖拽多个文件，XHR 展示真实上传进度；保存后列表自动刷新。
- 分享：在文件行点击分享图标 → 选择 1 小时 / 24 小时 / 3 天 / 7 天 → 生成签名链接。
- 删除：会二次确认；删除后旧分享链接自动失效。
- 支持在线预览：图片、PDF、文本/代码、音频、视频、Word（doc/docx）、Excel（xls/xlsx）、PowerPoint（ppt/pptx）。
  - Office 解析库仅在第一次预览对应类型时动态加载，首屏不加载。
  - 文本/代码预览以纯文本呈现，避免把上传的 HTML 当页面执行。
  - SVG 预览由响应头 `Content-Security-Policy: sandbox` 隔离。

### 公开 / 私有模式

`wrangler.toml`：

```toml
[vars]
LIBRARY_PUBLIC = "true"
```

- `"true"`（默认）：资料库对访客公开可读；上传、删除、分享仍需管理员登录。适合博客形态。
- `"false"`：列表、下载、预览都要求管理员 Cookie 或有效的分享链接；分享链接依然可给外部使用。适合纯私人云盘。

### 修改站点标题/文案/配色

- 首页与关于文案：`src/index.template.html`
- 手记页结构：`src/note.template.html`
- 颜色、字体、圆角、排版：`public/assets/styles.css` 顶部的 `:root` 变量与各区块
- 站点域名 / OG 文案：搜索 `fionn7sharing.site`（模板与构建脚本）
- 图标：`public/assets/icons.svg`

---

## 6. 从旧 GitHub 文件迁移到 R2

旧数据（Release 资产 / `files/` 目录）不会自动搬运，需要运行一次迁移脚本。脚本会：

1. 读取旧文件列表（GitHub 仓库或旧站点公开 API）；
2. 下载每个文件并计算 SHA-256；
3. 登录新站点，通过正常的 `/api/upload` 上传到 R2（保留原文件名与上传日期）；
4. 写入 `migration-manifest.json`（已加入 `.gitignore`），可重复运行：已存在的显示名会跳过；
5. 新站点资料列表按显示名去重。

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
git checkout -b redesign/editorial-r2
# 修改、构建、测试……
git add -A
git commit -m "Redesign Sharing: editorial blog + R2 file library"
git push -u origin redesign/editorial-r2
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
- 单文件上限默认 100 MB（Cloudflare Workers 免费/Pro 请求体限制）；超过上限的大文件应改为 R2 S3 预签名直传，Worker 只签发 URL。
- 分享链接没有“提前撤销单个链接”的服务端列表；删除文件或轮换 `SHARE_SECRET` 会让所有相关链接失效。若需要单链接撤销/下载次数限制，可加 D1/KV 记录。
- 登录接口只有 350 ms 失败延迟；建议在 Cloudflare Dashboard 为 `/api/login` 配 Rate Limiting 规则，或启用 Cloudflare Access / Turnstile。
- 手记字体子集覆盖当前站点静态文案；新增文章若出现新汉字，会自动回退到系统宋体（Songti SC / SimSun），不影响阅读。需要完全一致的字体可重新生成 Noto Serif SC 子集。
- 背景照片来自南京师范大学官网，已压缩并自托管；正式对外发布前请确认图片使用许可，或替换成你自己的照片（替换 `public/assets/hero-*.webp`、`og.jpg` 即可）。
- RSS 只输出摘要；如需全文 RSS 可扩展 `scripts/build.mjs`。
- 旧的 `.github/workflows/upload-pdf.yml`、`backup.ps1`、`sync.ps1` 是上一版的遗留文件；不参与新站点运行，可自行删除或按需保留。

---

## 9. 参考与致谢

- 字体：[Instrument Serif](https://github.com/google/fonts/tree/main/ofl/instrumentserif)、[Noto Serif SC](https://github.com/google/fonts/tree/main/ofl/notoserifsc)（SIL Open Font License 1.1，许可证随字体放在 `public/assets/fonts/`）。
- 设计参考：Tufte CSS、QuietPages、Astro Ink 等编辑/纸张风格（见 [docs/RESEARCH.md](docs/RESEARCH.md)）。
- R2 与 Workers 文档、社区项目见 [docs/RESEARCH.md](docs/RESEARCH.md)。

> Sharing 不是仓库管理后台，它只是一处写点东西、收点东西的小角落。
