# GitHub 调研与取舍

调研时间：2027-01-01（GitHub API 数据为当日快照）。目标：为 `Sharing` 找到可靠的 **Cloudflare R2 文件存储**方案，并参考 GitHub 上的个人云盘与文件分享项目；界面经历多轮调整，当前（2027-01-02 起）为极简线条风格（纸白/近黑、发丝线、等宽小标签、无渐变/发光/3D 动效；早期调研的纸张/编辑风与 Fluent 极光方向均为历史）。同时确认 DSH 接入 GitHub 仓库的方式。

> 原则：参考官方文档与成熟项目的做法，不整站照搬。核心代码按本站的极简需求重新实现。

---

## 1. Cloudflare R2 官方最佳实践

来源：

- [R2 Workers API reference](https://developers.cloudflare.com/r2/api/workers/workers-api-reference/)
- [R2 Workers API usage](https://developers.cloudflare.com/r2/api/workers/workers-api-usage/)
- [R2 limits](https://developers.cloudflare.com/r2/platform/limits/)
- [Workers limits](https://developers.cloudflare.com/workers/platform/limits/)
- [Workers Static Assets](https://developers.cloudflare.com/workers/static-assets/)
- [R2 pricing](https://developers.cloudflare.com/r2/pricing/)

本项目的采用情况：

| 官方建议 | 本项目做法 |
| --- | --- |
| 用 `[[r2_buckets]]` 绑定；`put(key, request.body)`、`get().body` 流式读写 | `wrangler.toml` 中 `FILES` 绑定；上传时直接把 `request.body` 流交给 `FILES.put()`，下载/预览流式返回 |
| 私有桶默认不公开，由 Worker 鉴权后代理 | 桶不挂公开域名；所有读取都经过 Worker；支持公开/私有模式与签名分享 |
| `list()` 单页 ≤1000、带 `include` 时结果更少，必须按 `truncated` / `cursor` 翻页 | `listAllObjects()` 循环翻页，并显式 `include: ['httpMetadata', 'customMetadata']` |
| `customMetadata` / `httpMetadata` 存文件名、类型、日期 | 对象 key 使用无法猜测的 UUID；原始文件名（URI 编码）与上传时间放在 `customMetadata`，`contentType` 放在 `httpMetadata` |
| 预览需要 206 / `Content-Range` | 自行解析单段 `Range`，`FILES.get(key, { range: { offset, length } })`，返回 206 / 416 |
| 条件请求可用 `onlyIf` | 暂未使用；设置了 `ETag` 与 `Accept-Ranges` |
| 大文件分片、预签名直传 | 采用 R2 原生 multipart（Workers binding）：≤32 MiB 直传，更大文件自动按 32 MiB/片上传，单文件上限 10 GB。没有采用 S3 预签名，因为需要另外管理 R2 Access Key 与桶 CORS；分片走现有管理员会话，每片仍受 Workers 请求体限制保护 |
| 静态资源走 Workers Static Assets | 首页、CSS/JS/图片全部由 `[assets]` 直接提供；字体使用系统 Segoe UI，无需下载；Worker 处理 API、下载、预览、分享页与旧手记链接跳转 |
| 分享 token / 下载计数放 D1 / KV | 当前分享 token 为无状态 HMAC；文件元数据随 R2 对象保存。若将来需要“单独撤销链接 / 计数 / 全文检索”，再引入 D1 或 KV |
| 不要把私密桶挂公开域名，不要开放整桶列表 | 桶完全私有；Worker 的 `/api/files` 只返回资料列表，不暴露 R2 凭证或桶地址 |

### 本次实现踩到的两个实践点

1. **Workers Static Assets 的 `not_found_handling = "404-page"` 会拦截浏览器导航**：默认 `run_worker_first = false` 时，`/s/...` 分享页与（旧版 iframe 中的）`/preview/...pdf` 因为带着 `Sec-Fetch-Mode: navigate`，会被当成“找不到静态文件”直接返回 404 页，而不是进入 Worker。PDF 预览现已改为 fetch + PDF.js，但分享页与 `/preview/*` 的直接打开仍依赖 Worker 路由。解决：在 `wrangler.toml` 中显式设置
   ```toml
   run_worker_first = ["/api/*", "/download/*", "/preview/*", "/s/*"]
   ```
   这类问题 Node 端 API 测试发现不了，必须用真实浏览器导航与直接打开文件测试。
2. **`@cloudflare/workers-types` 的 `R2ListOptions` 类型暂时没有 `include` 字段**，但运行时支持；本项目用局部 `as any` 并保持运行期显式 `include`，等待类型包更新后可移除断言。

### 免费额度提醒（个人站通常足够）

- Workers 免费：100,000 请求/日、10 ms CPU、128 MB 内存、50 次 subrequest/请求、请求体 100 MB；博客外壳走静态资源可避免整页渲染占用 CPU。10 GB 文件按 32 MiB 分片约 320 个请求，每片单独进入 Worker 并调用一次 R2 `uploadPart`，避开单次请求体上限。
- R2 免费：10 GB-month 标准存储、1M Class A（写/列/复制等）、10M Class B（读等）、出网免费。List、Put、分片、条件 Put 都算 Class A；Get/Head 算 Class B；Delete 免费。价格与额度会调整，部署前以官网为准。
- 上传入口限制为管理员、单文件上限 10 GB；直传接口 `/api/upload` 仍限 100 MB，分片接口每片 32 MiB。仍建议在 Cloudflare 为 `/api/login`、`/api/upload*` 配置 Rate Limiting，避免密码泄露后额度被刷；R2 免费层的 10 GB-month 存储额度也要留意，一个 10 GB 文件就会占满。

---

## 2. GitHub 上的 R2 文件项目

| 项目 | Star / License（2027-01-01） | 技术栈 | 可借鉴点 |
| --- | --- | --- | --- |
| [cloudflare/templates / r2-explorer-template](https://github.com/cloudflare/templates/tree/main/r2-explorer-template) | 官方模板（父仓库 2,206★ / MIT） | Workers + R2 | 官方推荐结构、对象浏览 |
| [R2-Explorer](https://github.com/G4brym/R2-Explorer) | 667★ / MIT | TypeScript, Workers；[demo](https://demo.r2explorer.com) | 分享链接（密码/过期/下载上限）、分片、预览；模板上游 |
| [FlareDrive](https://github.com/longern/FlareDrive) | 566★ / MIT | TypeScript, React, Pages + Workers；[demo](https://drive.longern.com) | 大文件、缩略图、WebDAV |
| [r2-uploader](https://github.com/jw-12138/r2-uploader) | 311★ / MIT | Vue + Worker；[demo](https://r2.jw1.dev) | 大文件分片、图片压缩 |
| [Davflare](https://github.com/fanchenggang/Davflare) | 135★ / MIT | Workers / Pages；[demo](https://davflare.com/demo/) | 分享码/过期/下载限制、D1 索引 |
| [R2-Manager-Worker](https://github.com/neverinfamous/R2-Manager-Worker) | 55★ / MIT | TypeScript, React, Workers + D1 + Access；[demo](https://r2.adamic.tech/) | 签名分享、批量/ZIP、任务审计 |
| [Cloudflare-ioDrive](https://github.com/devhunk/Cloudflare-ioDrive) | 41★ / GPL-3.0 | TypeScript, Hono, Workers + D1 + Turnstile；[demo](https://demo.iodevo.com) | `/s/:token` 分享、过期、下载计数、分片 |

取舍：

- 没有直接引入任何网盘项目。它们多数是“文件管理器”产品，默认界面偏工具后台；引入 D1、React 会显著增加部署和权限复杂度。后来只借鉴它们的交互方式，自己保留轻量的 Worker + R2 架构；大文件分片最终使用 R2 原生 multipart（每片 32 MiB、上限 10 GB），没有引入外部网盘或 R2 S3 凭证。
- 吸收的交互与数据模型：短期签名分享、R2 对象元数据、对象 key 与显示名分离、私有桶 + Worker 代理、Range 预览、管理员上传区。
- **License 注意**：Cloudflare-ioDrive 为 GPL-3.0；本项目没有复制其代码。其余候选多为 MIT，可参考但不必照搬。

---

## 3. 从 GitHub Releases / Contents 迁移到 R2

GitHub 限制（来源：[Releases API](https://docs.github.com/en/rest/releases/assets)、[Rate limits](https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api)）：

- Release 单资产 < 2 GiB；每 release ≤ 1000 个资产。
- Contents API 每目录 ≤ 1000 项；> 1 MB 文件需要 raw 媒体类型。
- 认证 REST 5,000 次/小时；匿名仅 60 次/小时（本项目实测很容易被匿名限流耗尽）。
- 旧 Worker 获取 release assets 时没有翻页，所以旧站只显示 30 个，而旧仓库实际有 **43 个** Release 资产。

方案对比：

| 方案 | 优点 | 缺点 | 本项目选择 |
| --- | --- | --- | --- |
| Node 脚本：枚举 GitHub / 旧站 API → 下载 → 复用新 `/api/upload` → R2 | 可断点/重跑、可算 SHA-256、本地验证方便、不需要 R2 S3 凭证 | 需要在迁移机器上持有管理员密码 | ✅ |
| Worker 内流式导入 | 无需本地落盘 | 受 subrequest、CPU/内存、超时限制；重试/幂等/进度要自己做 | 未采用 |
| R2 S3 API + rclone / `wrangler r2 object put` | 适合大批量、分片 | 需要额外配置 R2 Access Key；元数据/显示名还原需另写脚本 | 未采用 |
| Super Slurper | 官方数据迁移服务 | 只支持对象存储源（S3/R2/GCS 等），不支持 GitHub Releases | 不适用 |

最终脚本：`scripts/migrate-github-to-r2.mjs`。

- 支持 GitHub API（需 token，推荐）或旧站点公开 API（`LEGACY_SITE`）两种来源；
- 按显示名去重，写 `migration-manifest.json`（SHA-256、源资产 ID、新 key）；
- 上传仍走新 Worker 的鉴权接口，因此 R2 元数据格式与新上传一致；
- 迁移后应撤销旧 `GITHUB_TOKEN`，并清理旧公开仓库里的 Release 资产 / `files/`。

---

## 4. 设计与文件管理参考

调研阶段看过下面这些项目（GitHub 数据为 2027-01-01 快照），它们对信息架构（手记 + 文件 + 归档）有参考价值；最终视觉方向在后续反馈后改为 **Windows 11 / Edge 原生 Fluent**，并未沿用它们的纸张或衬线风格；2027-01-02 又调整为 **极简线条**。**2027-01-01 后续调整：手记与关于板块已移除，站点只保留文件；本节关于博客/文章的部分仅作历史记录。**

| 项目 | Star / License | 借鉴点 |
| --- | --- | --- |
| [Tufte CSS](https://github.com/edwardtufte/tufte-css) | 6,623★ / MIT | ET Book 衬线、边注、论文式档案排版 |
| [Hugo Theme Stack](https://github.com/CaiJimmy/hugo-theme-stack) | 6,489★ / GPL-3.0 | 杂志式首页、归档、目录、相关文章 |
| [AstroPaper](https://github.com/satnaing/astro-paper) | 5,278★ / MIT | 极简博客、明暗主题、TOC、搜索 |
| [QuietPages](https://github.com/xocothemes/quietpages) | 42★ / MIT | Newsreader 衬线阅读栏、主稿/分区/归档搜索、作者页 |
| [Astro Ink](https://github.com/willimt/astro-theme-ink) | 12★ / MIT | 暖纸感、衬线标题、年度归档、版权页 |

`Sharing` 最终的视觉取舍（详见 [DESIGN.md](DESIGN.md)）：

- 2027-01-01 的 Fluent 方向（历史）：`#F3F3F3` 浅色底、白色圆角卡片、`#0067C0` 蓝色强调，深色主题自动跟随系统；
- 2027-01-02 起改为极简线条：纸白 `#F4F3EF` / 近黑 `#111111`、1px 发丝线边框与分隔、2–4px 微圆角、单一蓝色强调（`#0B57D0` / `#8AB4FF`），取消渐变、极光、发光与 3D 动效；默认 64px 窄图标栏，可展开为 248px 侧栏；
- 系统 Segoe UI Variable / Segoe UI + Microsoft YaHei UI + 系统等宽字体，无 webfont；
- 文件库使用原生对话框、细线输入与列表行；
- 文案改成平实的第一人称说明，界面统一使用“文件”，去掉模板化抒情句；手记移除后不再生成文章页与 RSS。

### 文件工作区与侧栏布局参考（2027-01）

在做文件工作区与侧栏布局改版时，又看了一轮成熟产品与开源文件管理器的做法，重点不是照搬外观，而是确定“侧栏 + 工具栏 + 文件主区”和“列表 + 预览”的布局与交互：

| 来源 | 借鉴点 | 落地方式 |
| --- | --- | --- |
| [Dropbox：在 dropbox.com 上预览文件](https://help.dropbox.com/zh-cn/view-edit/preview) | 预览分“全屏”和“速览”两种；速览占浏览器右半部分，左侧保留文件列表与导航 | 桌面 ≥1200px 右侧速览，左侧列表保持可操作；速览可切到全屏再返回 |
| [Microsoft Fluent 2](https://fluent2.microsoft.design/) | 系统字体、克制的圆角与层级、用浅底和描边表示选中；导航、命令栏与内容区层级清楚 | 当时采用 248px 侧栏 + 实色顶栏；2027-01-02 起改为默认 64px 图标栏、1px 发丝线与更克制的选中标记，控件仍保持 28–32px |
| [Google Workspace：Google Drive 悬停卡](https://workspaceupdates-es.googleblog.com/2024/06/obten-una-vista-previa-de-los-archivos.html) | 鼠标悬停在文件上时显示缩略图、类型、修改者/时间等关键信息，而不必先打开 | 悬停约 400ms 后显示 280px 元数据卡（封面、名称、类别/大小/日期、下一步操作）；只在有鼠标的设备出现 |
| [Cloudreve](https://github.com/cloudreve/Cloudreve) | 列表/网格切换，右侧详情/预览面板，文件操作保持就近 | 工具栏视图切换、网格卡片和右侧速览；管理员操作保留在每行/每卡片上 |
| [FileBrowser Quantum](https://github.com/gtsteffaniak/filebrowser) | 面向个人与团队的文件浏览：紧凑列表、预览与元数据并重，移动端退化到单列 | 窄屏隐藏速览回到全屏预览；元数据合并到文件名的第二行 |
| [Nextcloud](https://nextcloud.com/) | 个人云盘把上传入口、存储用量与最近文件放在显眼位置，先文件后其他内容 | 侧栏底部放“空间概览”和“上传文件”；主区顶部是搜索、视图、刷新和管理员入口，去掉博客栏目 |
| [Linear](https://linear.app/) | 低饱和、少量强调色、清楚的层级与克制的操作密度 | 侧栏数量、顶栏按钮、文件表格使用同一套克制层级；最终版文件类型图标与网格封面统一为线框样式，整页只保留一个蓝色强调 |

取舍：没有采用“打开文件后列表消失”的纯预览布局，因为找下一个文件会多一步；也没有把速览做成可拖拽的多栏工作台，保持单文件速览更符合文件站的使用方式。侧栏版把导航放左侧、搜索与视图放顶栏，但主区仍然以文件列表为中心，没有堆叠统计图表或仪表盘卡片。速览只在宽屏出现，移动端继续用全屏预览，侧栏收成抽屉。手记和关于板块后来整体移除，首页不再承担写作与订阅；旧的 `/notes/*`、`/feed.xml` 通过 Worker 301 到文件区或首页。

没有复制任何参考项目的代码；当前版本也不使用任何第三方 webfont 或图标库。

---

## 5. DSH 接入 GitHub 的路径

调研来源：[github/github-mcp-server](https://github.com/github/github-mcp-server)（35,672★，MIT，2027-01-01 仍活跃）、[GitHub CLI 手册](https://cli.github.com/manual/gh_auth_login)、[Fine-grained PAT 权限说明](https://docs.github.com/en/rest/authentication/permissions-required-for-fine-grained-personal-access-tokens)。

结论：**改代码并推送，优先 git + GitHub CLI；MCP 适合只读查询与 PR/Issue 协作。**

### 推荐：git + gh

- `gh auth login` → `gh auth setup-git` → clone / commit / push / `gh pr create`。
- GitHub CLI OAuth token 权限较宽；若追求最小权限，给 fine-grained PAT 并设置 `GH_TOKEN`：
  - 授权范围仅 `Fionn7/Sharing`；
  - Contents: Read and write；
  - Pull requests: Read and write（需要 PR 时）；
  - Metadata: Read；
  - 不需要 Administration / Secrets / Actions / Workflows 写权限。
- DSH 与本机共享文件系统，因此直接在仓库工作区改代码、构建、测试、提交即可；不需要额外插件也能完成。

### 可选：DSH 官方“Change requests & worktrees”插件

`@deepseek-ai/dsh-experimental-forge-bundle`（官方可选插件）可以在会话旁边显示 GitHub PR / GitLab MR、跟进检查和评审；它的 GitHub 功能要求主机已安装 `gh` 并已登录。启用后适合持续维护仓库；代码修改仍走 git。

### 可选：GitHub MCP（偏只读）

官方远程 MCP：`https://api.githubcopilot.com/mcp/`（OAuth 或 PAT Bearer）；本地 Docker 镜像：`ghcr.io/github/github-mcp-server`。`--read-only` / `--toolsets repos,pull_requests,issues` 可用于收窄能力（远程对应 `X-MCP-Readonly` / `X-MCP-Toolsets` 请求头）。

DSH 侧用配置型 bundle 插入 `@deepseek-ai/dsh-mcp-client`。最小只读示例（token 只从环境变量读取）：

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

安全注意：

- MCP 默认只读；若需要写 Issue/PR，使用第二枚最小权限 token；
- Issue/PR/网页内容属于不可信输入，不能当指令执行；
- token 只放环境变量或 DSH 凭据，不进仓库、不进聊天记录、设置过期时间、定期轮换。

---

## 6. 文件预览方案调研

目标：把 PDF 从浏览器 iframe 换成可控的查看器，并让 Office 预览不再依赖 jsDelivr / esm.sh，在私有模式和签名分享页也能工作。

### 方案对比

| 方案 | 保真度 / 能力 | 代价 | 是否采用 |
| --- | --- | --- | --- |
| 浏览器原生 iframe / 新标签打开 PDF | 依赖浏览器内置查看器，行为因设备和浏览器而异；移动端体验不一致 | 无法统一工具栏、页码、缩放和错误兜底；旧版移动端只能显示链接 | 否（现在只作为 PDF 工具栏的“在新标签页打开”兜底） |
| 纯前端解析：PDF.js + docx-preview + SheetJS + pptx-preview | 完全在浏览器运行，支持私有文件和带 token 的 URL；无需上传到第三方 | 复杂排版/字体与 Office 仍有差异；单文件建议 10 MB 级；依赖需自托管并跟进安全更新 | **采用** |
| 服务端转换（LibreOffice / OnlyOffice / kkFileView / WPS） | 版式保真度高、格式覆盖广 | 需要额外服务或第三方，文件必须对转换服务可访问；与 Cloudflare Worker + 私有 R2 的架构冲突，成本和运维增加 | 否 |
| Office Online / Google Docs Viewer | 不维护解析器 | 文件必须公开可访问，依赖外网，和私有模式、分享 token、安全边界不符 | 否 |

### 选型结论

- PDF 使用 **PDF.js 6.5.438**：自建连续滚动查看器，直接使用 PDF.js 的 `TextLayer` 做文字选择；自托管 cmaps、标准字体、wasm 与 ICC，照顾中文和扫描/图像型 PDF。用 `rendererSrc` 的渲染 worker，并把画布按设备像素比放大，避免高分屏半幅问题。
- Word 使用 **docx-preview 0.4.1 + JSZip 3.10.2**；Excel 使用 **SheetJS CE 0.20.3**（官方 CDN 包，避开 npm 0.18.5 的已知高危告警）；PPT 使用 **pptx-preview 1.0.7**，由 esbuild 把它对 tslib / lodash / uuid / ECharts / JSZip 的依赖一起打包成单个本地 ESM 模块。
- 代码高亮使用 **highlight.js 11.13.0** 的 common build（37 种语言，含 JS/TS/Python/C/C++/Java/SQL/JSON/YAML/Markdown/XML/CSS 等），主题色直接在站点 CSS 中定义，以适配浅色/深色。
- 不引入封装型“万能预览”库（如 `@l1yp/file-viewer`、`omni-doc-viewer`、`react-anydoc-viewer`、`@allfile-preview/core`、`vue-office`），因为它们同样依赖上述底层库，且会带来额外 UI/框架耦合；本项目直接使用底层库，便于控制样式、错误兜底和按需加载。
- 预览库全部按版本号放进 `public/assets/vendor/`，由 `scripts/copy-vendor.mjs` 生成/复制；`npm run build` 自动执行。首屏不加载这些文件，只有打开对应格式时才动态 import/插入 script。

### 已知边界

- 预览是浏览器端尽力还原；复杂公式、SmartArt、特殊字体、图表动画等可能和 Office 不完全一致。需要精确排版时以下载文件为准。
- 旧版二进制 `.doc` / `.ppt` 不支持；`.xls` 可由 SheetJS 读取；`.docx` / `.xlsx` / `.pptx` 是主要路径。
- 扫描 PDF 没有文字层，PDF.js 只渲染画面；有文本层的 PDF 可选字、复制。加密 PDF 会弹出密码框，错误密码会提示重试。
- 大 PDF 的页面尺寸先全部测量，但画布/文字层只按视口附近懒渲染。292 页、20 MB 的样本书在本地 headless 环境打开约 0.9 s，跳页约 0.5 s；低配设备或超大扫描件仍可能较慢。
- `npm audit` 关于 ECharts 5.6 和 uuid 10 的传递告警及处理见 [THIRD-PARTY.md](THIRD-PARTY.md)。

### 预览相关来源

- PDF.js：<https://github.com/mozilla/pdf.js>（Apache-2.0）
- docx-preview：<https://github.com/VolodymyrBaydalka/docxjs>（Apache-2.0）
- SheetJS：<https://sheetjs.com/>、<https://docs.sheetjs.com/docs/getting-started/installation/standalone/>（Apache-2.0）
- pptx-preview：<https://www.npmjs.com/package/pptx-preview>（ISC）
- highlight.js：<https://github.com/highlightjs/highlight.js>（BSD-3-Clause）
- Awesome Document File Previewer：<https://github.com/ishandutta2007/Awesome-Document-File-Previewer>
- 文件预览选型对比（纯前端 / kkFileView / WPS / BaseMetas）：<https://cloud.tencent.com.cn/developer/article/2700357>

---

## 7. 来源索引

- Cloudflare R2 Workers API：<https://developers.cloudflare.com/r2/api/workers/workers-api-reference/>
- R2 使用示例：<https://developers.cloudflare.com/r2/api/workers/workers-api-usage/>
- R2 限制：<https://developers.cloudflare.com/r2/platform/limits/>
- R2 上传对象与 multipart 限制：<https://developers.cloudflare.com/r2/objects/upload-objects/>
- R2 multipart 对象：<https://developers.cloudflare.com/r2/objects/multipart-objects/>
- R2 Workers API（`createMultipartUpload` / `uploadPart` / `complete`）：<https://developers.cloudflare.com/r2/api/workers/workers-api-reference/>
- R2 价格：<https://developers.cloudflare.com/r2/pricing/>
- Workers 限制：<https://developers.cloudflare.com/workers/platform/limits/>
- Workers Static Assets：<https://developers.cloudflare.com/workers/static-assets/>
- R2 缓存：<https://developers.cloudflare.com/r2/examples/cache-api/>
- 官方模板：<https://github.com/cloudflare/templates/tree/main/r2-explorer-template>
- R2-Explorer：<https://github.com/G4brym/R2-Explorer>
- FlareDrive：<https://github.com/longern/FlareDrive>
- r2-uploader：<https://github.com/jw-12138/r2-uploader>
- Davflare：<https://github.com/fanchenggang/Davflare>
- R2-Manager-Worker：<https://github.com/neverinfamous/R2-Manager-Worker>
- Cloudflare-ioDrive：<https://github.com/devhunk/Cloudflare-ioDrive>
- Tufte CSS：<https://github.com/edwardtufte/tufte-css>
- AstroPaper：<https://github.com/satnaing/astro-paper>
- Hugo Theme Stack：<https://github.com/CaiJimmy/hugo-theme-stack>
- QuietPages：<https://github.com/xocothemes/quietpages>
- Astro Ink：<https://github.com/willimt/astro-theme-ink>
- GitHub MCP Server：<https://github.com/github/github-mcp-server>
- GitHub CLI：<https://cli.github.com/manual/gh_auth_login>
- GitHub Releases 资产 API：<https://docs.github.com/en/rest/releases/assets>
- GitHub REST 限流：<https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api>
- Fine-grained PAT 权限：<https://docs.github.com/en/rest/authentication/permissions-required-for-fine-grained-personal-access-tokens>
- Microsoft Fluent 2 设计体系：<https://fluent2.microsoft.design/>
- Microsoft Edge：<https://www.microsoft.com/edge>
- PDF.js：<https://github.com/mozilla/pdf.js>
- docx-preview：<https://github.com/VolodymyrBaydalka/docxjs>
- SheetJS：<https://sheetjs.com/>
- pptx-preview：<https://www.npmjs.com/package/pptx-preview>
- highlight.js：<https://github.com/highlightjs/highlight.js>
- Awesome Document File Previewer：<https://github.com/ishandutta2007/Awesome-Document-File-Previewer>
