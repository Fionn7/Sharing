import shareTemplate from './share.template.html';

interface Env {
  FILES: R2Bucket;
  ADMIN_PASSWORD?: string;
  SHARE_SECRET?: string;
  SITE_URL?: string;
  LIBRARY_PUBLIC?: string;
  MAX_UPLOAD_MB?: string;
}

const LIBRARY_PREFIX = 'library/';
const THUMBS_PREFIX = 'thumbs/';
const THUMB_MAX_BYTES = 512 * 1024;
const THUMB_ID_RE = /^[A-Za-z0-9_-]{8,80}$/;
const COOKIE_NAME = 'sharing_admin';
const SESSION_TTL_SECONDS = 7 * 24 * 60 * 60;
const SHARE_TTL_HOURS = [1, 24, 72, 168];
const DEFAULT_MAX_UPLOAD_MB = 10240;
const MAX_UPLOAD_LIMIT_MB = 10240;
const SINGLE_UPLOAD_MAX_MB = 100;
const MULTIPART_PART_SIZE = 32 * 1024 * 1024;
const MULTIPART_MAX_PARTS = 10000;
// Public file listings are edge-cached briefly; admin writes purge the cache.
const PUBLIC_FILES_CACHE_SECONDS = 15;
const encoder = new TextEncoder();

const IMAGE_EXTS = new Set(['jpg', 'jpeg', 'png', 'gif', 'bmp', 'webp', 'svg', 'avif']);
const VIDEO_EXTS = new Set(['mp4', 'webm', 'mov', 'm4v', 'ogv']);
const AUDIO_EXTS = new Set(['mp3', 'wav', 'ogg', 'flac', 'm4a', 'aac']);
const ARCHIVE_EXTS = new Set(['zip', 'rar', '7z', 'tar', 'gz', 'bz2', 'xz']);
const OFFICE_EXTS = new Set(['doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx']);
// Legacy binary .doc/.ppt files cannot be rendered faithfully in the browser;
// they stay downloadable but do not advertise an inline preview.
const PREVIEWABLE_OFFICE_EXTS = new Set(['docx', 'xls', 'xlsx', 'pptx']);
const TEXT_EXTS = new Set([
  'txt', 'md', 'markdown', 'csv', 'json', 'log', 'js', 'mjs', 'cjs', 'ts', 'tsx', 'jsx',
  'html', 'htm', 'css', 'scss', 'less', 'py', 'm', 'java', 'c', 'cpp', 'h', 'hpp', 'sh',
  'bash', 'sql', 'yaml', 'yml', 'xml', 'toml', 'ini',
]);
const CODE_EXTS = new Set([
  'js', 'mjs', 'cjs', 'ts', 'tsx', 'jsx', 'html', 'htm', 'css', 'scss', 'less', 'py', 'm',
  'java', 'c', 'cpp', 'h', 'hpp', 'sh', 'bash', 'sql', 'yaml', 'yml', 'xml', 'json', 'toml', 'ini',
]);

const MIME_BY_EXT: Record<string, string> = {
  pdf: 'application/pdf',
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', bmp: 'image/bmp',
  webp: 'image/webp', svg: 'image/svg+xml', avif: 'image/avif',
  mp4: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime', m4v: 'video/mp4', ogv: 'video/ogg',
  mp3: 'audio/mpeg', wav: 'audio/wav', ogg: 'audio/ogg', flac: 'audio/flac', m4a: 'audio/mp4', aac: 'audio/aac',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  ppt: 'application/vnd.ms-powerpoint',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  txt: 'text/plain; charset=utf-8', md: 'text/markdown; charset=utf-8', csv: 'text/csv; charset=utf-8',
  json: 'application/json; charset=utf-8', html: 'text/html; charset=utf-8', css: 'text/css; charset=utf-8',
  js: 'text/javascript; charset=utf-8', xml: 'application/xml; charset=utf-8',
  zip: 'application/zip', rar: 'application/vnd.rar', '7z': 'application/x-7z-compressed',
  tar: 'application/x-tar', gz: 'application/gzip',
};

const BASE_HEADERS: Record<string, string> = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
};

const SHARE_PAGE_CSP = [
  "default-src 'self'",
  // 'unsafe-inline' is required for the bot-detection script Cloudflare injects
  // into HTML at the edge (its hash changes per request). All first-party
  // scripts remain external files and the app never builds inline handlers.
  // 'wasm-unsafe-eval' lets the self-hosted PDF.js compile its WebAssembly
  // decoders (JPEG 2000, JBIG2, ICC) without enabling string eval.
  "script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval' https://static.cloudflareinsights.com",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data: blob:",
  "connect-src 'self' https://cloudflareinsights.com https://static.cloudflareinsights.com",
  "media-src 'self' blob:",
  "frame-src 'self'",
  "worker-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

function escapeHtml(value: unknown): string {
  return String(value ?? '').replace(/[&<>"']/g, (ch) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' } as Record<string, string>
  )[ch] || ch);
}

function base64UrlEncode(buffer: ArrayBuffer): string {
  return btoa(String.fromCharCode(...new Uint8Array(buffer)))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

function base64UrlDecode(value: string): Uint8Array {
  const padded = value.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (value.length % 4)) % 4);
  return Uint8Array.from(atob(padded), (c) => c.charCodeAt(0));
}

function extOf(name: string): string {
  const base = (name || '').split('/').pop() || '';
  const dot = base.lastIndexOf('.');
  if (dot <= 0 || dot === base.length - 1) return '';
  return base.slice(dot + 1).toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 16);
}

function kindOf(ext: string): string {
  if (ext === 'pdf') return 'pdf';
  if (['doc', 'docx', 'rtf', 'odt'].includes(ext)) return 'word';
  if (['xls', 'xlsx', 'ods', 'csv'].includes(ext)) return 'excel';
  if (['ppt', 'pptx', 'odp'].includes(ext)) return 'ppt';
  if (IMAGE_EXTS.has(ext)) return 'image';
  if (VIDEO_EXTS.has(ext)) return 'video';
  if (AUDIO_EXTS.has(ext)) return 'audio';
  if (ARCHIVE_EXTS.has(ext)) return 'archive';
  if (CODE_EXTS.has(ext)) return 'code';
  if (['txt', 'md', 'markdown', 'log'].includes(ext)) return 'text';
  return 'file';
}

function categoryOf(ext: string): { slug: string; label: string } {
  if (['pdf', 'doc', 'docx', 'rtf', 'odt', 'txt', 'md', 'markdown', 'ppt', 'pptx', 'odp', 'xls', 'xlsx', 'ods', 'csv'].includes(ext)) {
    return { slug: 'docs', label: '文档' };
  }
  if (IMAGE_EXTS.has(ext)) return { slug: 'images', label: '图像' };
  if (VIDEO_EXTS.has(ext) || AUDIO_EXTS.has(ext)) return { slug: 'media', label: '影音' };
  if (ARCHIVE_EXTS.has(ext)) return { slug: 'archives', label: '压缩包' };
  if (CODE_EXTS.has(ext)) return { slug: 'code', label: '代码' };
  return { slug: 'others', label: '其他' };
}

function isPreviewable(ext: string): boolean {
  return IMAGE_EXTS.has(ext) || ext === 'pdf' || VIDEO_EXTS.has(ext) || AUDIO_EXTS.has(ext)
    || PREVIEWABLE_OFFICE_EXTS.has(ext) || TEXT_EXTS.has(ext);
}

function mimeFor(ext: string): string {
  return MIME_BY_EXT[ext] || 'application/octet-stream';
}

function maxUploadMB(env: Env): number {
  const parsed = Number(env.MAX_UPLOAD_MB);
  if (!Number.isFinite(parsed) || parsed <= 0) return DEFAULT_MAX_UPLOAD_MB;
  return Math.min(Math.max(Math.floor(parsed), 1), MAX_UPLOAD_LIMIT_MB);
}

function libraryIsPublic(env: Env): boolean {
  return String(env.LIBRARY_PUBLIC ?? 'true').toLowerCase() !== 'false';
}

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const index = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const value = bytes / Math.pow(1024, index);
  return `${value >= 10 || index === 0 ? value.toFixed(0) : value.toFixed(1)} ${units[index]}`;
}

function formatDateTime(iso: string): string {
  try {
    return new Intl.DateTimeFormat('zh-CN', {
      timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', hour12: false,
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

function json(data: unknown, status = 200, extraHeaders: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...BASE_HEADERS,
      ...extraHeaders,
    },
  });
}

function htmlError(status: number, title: string, message: string): Response {
  const html = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<meta name="color-scheme" content="light dark">
<meta name="theme-color" media="(prefers-color-scheme: light)" content="#f4f3ef">
<meta name="theme-color" media="(prefers-color-scheme: dark)" content="#111111">
<title>${escapeHtml(title)} · Sharing</title>
<link rel="stylesheet" href="/assets/styles.min.css?v=16">
</head>
<body class="error-page">
<main class="error-card">
<a class="brand" href="/" title="Sharing 首页"><span class="brand-mark" aria-hidden="true"><img src="/assets/logo-mark.svg?v=16" alt="" width="30" height="30"></span><span class="brand-word">Sharing</span></a>
  <h1>${escapeHtml(title)}</h1>
  <p>${escapeHtml(message)}</p>
  <a class="btn btn-accent" href="/">回到首页</a>
</main>
</body>
</html>`;
  return new Response(html, {
    status,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      ...BASE_HEADERS,
      'X-Frame-Options': 'DENY',
      'Content-Security-Policy': "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self'; img-src 'self' data:; base-uri 'self'; form-action 'self'; frame-ancestors 'none'",
    },
  });
}

function sanitizeDisplayName(input: string): string {
  let name = String(input || '')
    .replace(/[\u0000-\u001F\u007F]/g, '')
    .replace(/[\\/]/g, '_')
    .replace(/\s+/g, ' ')
    .trim();
  if (!name || name === '.' || name === '..') return '';
  const chars = Array.from(name);
  if (chars.length > 180) {
    const ext = extOf(name);
    const suffix = ext ? `.${ext}` : '';
    name = chars.slice(0, Math.max(1, 180 - suffix.length)).join('') + suffix;
  }
  return name;
}

function isValidMime(value: string): boolean {
  return value.length <= 120 && /^[a-z0-9][a-z0-9!#$&^_.+-]*\/[a-z0-9][a-z0-9!#$&^_.+-]*$/i.test(value);
}

function fileKeyIsValid(key: string): boolean {
  return key.startsWith(LIBRARY_PREFIX) && key.length > LIBRARY_PREFIX.length && key.length <= 300
    && !key.includes('..') && !key.includes('\\') && !key.includes('\0');
}

function decodeFileKey(raw: string): string | null {
  let decoded: string;
  try {
    decoded = decodeURIComponent(raw);
  } catch {
    return null;
  }
  decoded = decoded.replace(/^\/+/, '');
  return fileKeyIsValid(decoded) ? decoded : null;
}

function rawFileKey(value: unknown): string | null {
  const key = String(value ?? '').replace(/^\/+/, '');
  return fileKeyIsValid(key) ? key : null;
}

// ---------------------------------------------------------------------------
// Authentication (HttpOnly signed cookie)
// ---------------------------------------------------------------------------

function parseCookies(header: string | null): Record<string, string> {
  const result: Record<string, string> = {};
  if (!header) return result;
  for (const part of header.split(';')) {
    const eq = part.indexOf('=');
    if (eq < 0) continue;
    const name = part.slice(0, eq).trim();
    if (!name) continue;
    const raw = part.slice(eq + 1).trim();
    try {
      result[name] = decodeURIComponent(raw);
    } catch {
      result[name] = raw;
    }
  }
  return result;
}

async function hmacKey(secret: string, usages: ('sign' | 'verify')[]): Promise<CryptoKey> {
  return crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, usages);
}

async function signWithKey(secret: string, message: string, usages: ('sign' | 'verify')[]): Promise<ArrayBuffer> {
  const key = await hmacKey(secret, usages);
  return crypto.subtle.sign('HMAC', key, encoder.encode(message));
}

async function verifyWithKey(secret: string, message: string, signature: Uint8Array): Promise<boolean> {
  try {
    const key = await hmacKey(secret, ['verify']);
    return await crypto.subtle.verify('HMAC', key, signature, encoder.encode(message));
  } catch {
    return false;
  }
}

async function safeEqual(a: string, b: string): Promise<boolean> {
  const [ha, hb] = await Promise.all([
    crypto.subtle.digest('SHA-256', encoder.encode(a)),
    crypto.subtle.digest('SHA-256', encoder.encode(b)),
  ]);
  const ua = new Uint8Array(ha);
  const ub = new Uint8Array(hb);
  let diff = 0;
  for (let i = 0; i < ua.length; i += 1) diff |= ua[i] ^ ub[i];
  return diff === 0;
}

async function createSessionToken(expires: number, password: string): Promise<string> {
  const signature = await signWithKey(password, `sharing-admin-session:${expires}`, ['sign']);
  return `${expires}.${base64UrlEncode(signature)}`;
}

async function verifySessionToken(token: string, password: string): Promise<boolean> {
  const dot = token.indexOf('.');
  if (dot <= 0) return false;
  const expires = Number(token.slice(0, dot));
  if (!Number.isFinite(expires) || expires * 1000 <= Date.now()) return false;
  try {
    return await verifyWithKey(password, `sharing-admin-session:${expires}`, base64UrlDecode(token.slice(dot + 1)));
  } catch {
    return false;
  }
}

async function isAdmin(request: Request, env: Env): Promise<boolean> {
  if (!env.ADMIN_PASSWORD) return false;
  const token = parseCookies(request.headers.get('Cookie'))[COOKIE_NAME];
  if (!token) return false;
  return verifySessionToken(token, env.ADMIN_PASSWORD);
}

function isSameOrigin(request: Request): boolean {
  const origin = request.headers.get('Origin');
  if (!origin) return true;
  try {
    return new URL(origin).origin === new URL(request.url).origin;
  } catch {
    return false;
  }
}

function sessionCookie(token: string, maxAge: number, secure: boolean): string {
  return `${COOKIE_NAME}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure ? '; Secure' : ''}`;
}

async function handleLogin(request: Request, env: Env): Promise<Response> {
  if (!env.ADMIN_PASSWORD) {
    return json({ ok: false, message: '服务端尚未配置 ADMIN_PASSWORD' }, 503);
  }
  let body: any;
  try {
    body = await request.json();
  } catch {
    return json({ ok: false, message: '请求格式不正确' }, 400);
  }
  const supplied = typeof body?.password === 'string' ? body.password : '';
  if (!supplied || !(await safeEqual(supplied, env.ADMIN_PASSWORD))) {
    await new Promise((resolve) => setTimeout(resolve, 350));
    return json({ ok: false, message: '密码不正确' }, 401);
  }
  const expires = Math.floor(Date.now() / 1000) + SESSION_TTL_SECONDS;
  const token = await createSessionToken(expires, env.ADMIN_PASSWORD);
  const secure = new URL(request.url).protocol === 'https:';
  return json({ ok: true, admin: true, expiresAt: new Date(expires * 1000).toISOString() }, 200, {
    'Set-Cookie': sessionCookie(token, SESSION_TTL_SECONDS, secure),
  });
}

async function handleLogout(request: Request, env: Env): Promise<Response> {
  const secure = new URL(request.url).protocol === 'https:';
  return json({ ok: true }, 200, {
    'Set-Cookie': sessionCookie('', 0, secure),
  });
}

async function handleSession(request: Request, env: Env): Promise<Response> {
  return json({
    ok: true,
    admin: await isAdmin(request, env),
    adminConfigured: Boolean(env.ADMIN_PASSWORD),
    libraryPublic: libraryIsPublic(env),
  });
}

async function handleHealth(env: Env): Promise<Response> {
  return json({
    ok: Boolean(env.FILES),
    storage: 'cloudflare-r2',
    r2Bound: Boolean(env.FILES),
    libraryPublic: libraryIsPublic(env),
    adminConfigured: Boolean(env.ADMIN_PASSWORD),
    shareConfigured: Boolean(env.SHARE_SECRET),
    maxUploadMB: maxUploadMB(env),
  });
}

// ---------------------------------------------------------------------------
// R2 helpers
// ---------------------------------------------------------------------------

function customName(object: any): string {
  const encoded = object?.customMetadata?.name;
  if (typeof encoded === 'string' && encoded) {
    try {
      return decodeURIComponent(encoded);
    } catch {
      return encoded;
    }
  }
  const last = String(object?.key || '').split('/').pop() || 'file';
  return last;
}

function fileFromObject(object: any): any {
  const name = customName(object);
  const ext = extOf(name);
  const category = categoryOf(ext);
  const uploaded = object?.customMetadata?.uploadedAt;
  const uploadedAt = typeof uploaded === 'string' && Number.isFinite(Date.parse(uploaded))
    ? new Date(uploaded).toISOString()
    : (object?.uploaded instanceof Date ? object.uploaded.toISOString() : new Date(object?.uploaded || Date.now()).toISOString());
  return {
    key: object.key,
    name,
    size: Number(object.size) || 0,
    uploadedAt,
    ext,
    kind: kindOf(ext),
    category: category.slug,
    categoryLabel: category.label,
    previewable: isPreviewable(ext),
  };
}

async function listAllObjects(env: Env): Promise<any[]> {
  const all: any[] = [];
  let cursor: string | undefined;
  do {
    const page = await env.FILES.list({
      prefix: LIBRARY_PREFIX,
      limit: 1000,
      cursor,
      include: ['httpMetadata', 'customMetadata'],
    } as any);
    all.push(...page.objects);
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  return all;
}

function fileIdFromKey(key: string): string {
  const base = String(key || '').split('/').pop() || '';
  const dot = base.lastIndexOf('.');
  const id = dot > 0 ? base.slice(0, dot) : base;
  return THUMB_ID_RE.test(id) ? id : '';
}

function thumbKeyForFile(key: string): string {
  const id = fileIdFromKey(key);
  return id ? `${THUMBS_PREFIX}${id}.jpg` : '';
}

function thumbUrlFor(id: string, version: number): string {
  return `/thumb/${id}${version ? `?v=${version}` : ''}`;
}

async function listThumbnails(env: Env): Promise<Map<string, number>> {
  const thumbs = new Map<string, number>();
  let cursor: string | undefined;
  do {
    const page = await env.FILES.list({ prefix: THUMBS_PREFIX, limit: 1000, cursor } as any);
    for (const object of page.objects || []) {
      const key = String(object?.key || '');
      if (!key.startsWith(THUMBS_PREFIX) || !key.endsWith('.jpg')) continue;
      const id = key.slice(THUMBS_PREFIX.length, -4);
      if (!THUMB_ID_RE.test(id)) continue;
      const uploaded = object?.uploaded instanceof Date ? object.uploaded.getTime() : Date.parse(String(object?.uploaded || '')) || 0;
      thumbs.set(id, uploaded);
    }
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  return thumbs;
}

function fileListCacheKey(request: Request): Request {
  const url = new URL(request.url);
  return new Request(`${url.origin}/api/files?cache=public`, { method: 'GET' });
}

function fileListCache(): Cache | null {
  try {
    return (caches as any).default || null;
  } catch {
    return null;
  }
}

async function purgeFileListCache(request: Request): Promise<void> {
  const cache = fileListCache();
  if (!cache) return;
  try {
    await cache.delete(fileListCacheKey(request));
  } catch {
    // Cache API may be unavailable in local or non-standard runtimes.
  }
}

async function handleGetFiles(request: Request, env: Env, adminState?: boolean): Promise<Response> {
  if (!env.FILES) return json({ ok: false, message: 'R2 存储尚未绑定（请检查 FILES binding）', files: [], count: 0 }, 500);
  const admin = adminState ?? await isAdmin(request, env);
  if (!libraryIsPublic(env) && !admin) {
    return json({ ok: false, code: 'UNAUTHORIZED', message: '文件暂未对访客开放，请先登录。', files: [], count: 0 }, 401);
  }
  try {
    const objects = await listAllObjects(env);
    let thumbs = new Map<string, number>();
    try {
      thumbs = await listThumbnails(env);
    } catch {
      // Covers are optional; a thumbnail listing failure must not break the library.
    }
    const files = objects
      .map(fileFromObject)
      .sort((a, b) => (a.uploadedAt < b.uploadedAt ? 1 : a.uploadedAt > b.uploadedAt ? -1 : 0))
      .map((file) => {
        const id = fileIdFromKey(file.key);
        const version = id ? thumbs.get(id) : undefined;
        return version ? { ...file, thumb: thumbUrlFor(id, version) } : file;
      });
    return json({ ok: true, files, count: files.length, admin, adminConfigured: Boolean(env.ADMIN_PASSWORD) });
  } catch (error) {
    console.error('list files failed', error instanceof Error ? error.message : error);
    return json({ ok: false, message: '读取文件列表失败，请稍后重试。', files: [], count: 0 }, 500);
  }
}

async function handleGetFilesCached(request: Request, env: Env, ctx?: ExecutionContext): Promise<Response> {
  const admin = await isAdmin(request, env);
  const cache = libraryIsPublic(env) && !admin ? fileListCache() : null;
  if (!cache) return handleGetFiles(request, env, admin);
  const key = fileListCacheKey(request);
  try {
    const cached = await cache.match(key);
    if (cached) {
      const headers = new Headers(cached.headers);
      headers.set('Cache-Control', 'no-store');
      headers.set('X-Sharing-Cache', 'HIT');
      return new Response(cached.body, { status: cached.status, headers });
    }
  } catch {
    // Cache read failure: fall through to the fresh R2 listing.
  }
  const fresh = await handleGetFiles(request, env, admin);
  if (fresh.status !== 200) return fresh;
  try {
    const body = await fresh.clone().text();
    const baseHeaders = new Headers(fresh.headers);
    baseHeaders.delete('X-Sharing-Cache');
    const cacheHeaders = new Headers(baseHeaders);
    cacheHeaders.set('Cache-Control', `public, max-age=${PUBLIC_FILES_CACHE_SECONDS}`);
    const cacheCopy = new Response(body, { status: 200, headers: cacheHeaders });
    if (ctx && typeof ctx.waitUntil === 'function') ctx.waitUntil(cache.put(key, cacheCopy).catch(() => {}));
    else cache.put(key, cacheCopy).catch(() => {});
    const clientHeaders = new Headers(baseHeaders);
    clientHeaders.set('Cache-Control', 'no-store');
    clientHeaders.set('X-Sharing-Cache', 'MISS');
    return new Response(body, { status: 200, headers: clientHeaders });
  } catch {
    return fresh;
  }
}

async function handleThumbnailUpload(request: Request, env: Env): Promise<Response> {
  if (!env.FILES) return json({ ok: false, message: 'R2 存储尚未绑定（请检查 FILES binding）' }, 500);
  const url = new URL(request.url);
  const fileKey = rawFileKey(url.searchParams.get('key'));
  if (!fileKey) return json({ ok: false, message: '无效的文件标识' }, 400);
  const id = fileIdFromKey(fileKey);
  if (!id) return json({ ok: false, message: '该文件不支持封面' }, 400);
  const type = (request.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
  if (type !== 'image/jpeg') return json({ ok: false, message: '封面只接受 JPEG 图片' }, 415);
  const declared = Number(request.headers.get('content-length') || '');
  if (Number.isFinite(declared) && declared > THUMB_MAX_BYTES) {
    return json({ ok: false, message: '封面文件过大' }, 413);
  }
  let bytes: Uint8Array;
  try {
    bytes = new Uint8Array(await request.arrayBuffer());
  } catch {
    return json({ ok: false, message: '没有收到封面数据' }, 400);
  }
  if (!bytes.length || bytes.length > THUMB_MAX_BYTES) {
    return json({ ok: false, message: bytes.length ? '封面文件过大' : '没有收到封面数据' }, bytes.length > THUMB_MAX_BYTES ? 413 : 400);
  }
  if (!(bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff)) {
    return json({ ok: false, message: '封面不是有效的 JPEG 图片' }, 415);
  }
  const existing = await env.FILES.head(fileKey);
  if (!existing) return json({ ok: false, message: '文件不存在或已被删除' }, 404);
  try {
    const object = await env.FILES.put(`${THUMBS_PREFIX}${id}.jpg`, bytes, {
      httpMetadata: { contentType: 'image/jpeg' },
      customMetadata: { fileKey, generatedAt: new Date().toISOString() },
    });
    await purgeFileListCache(request);
    const version = object?.uploaded instanceof Date ? object.uploaded.getTime() : Date.now();
    return json({ ok: true, thumb: thumbUrlFor(id, version) });
  } catch (error) {
    console.error('thumbnail upload failed', error instanceof Error ? error.message : error);
    return json({ ok: false, message: '保存封面失败，请稍后重试。' }, 500);
  }
}

async function serveThumbnail(request: Request, env: Env, id: string): Promise<Response> {
  if (!env.FILES || !THUMB_ID_RE.test(id)) {
    return new Response('Not Found', { status: 404, headers: { 'Content-Type': 'text/plain; charset=utf-8', ...BASE_HEADERS } });
  }
  const object = await env.FILES.get(`${THUMBS_PREFIX}${id}.jpg`);
  if (!object) {
    return new Response('Not Found', { status: 404, headers: { 'Content-Type': 'text/plain; charset=utf-8', ...BASE_HEADERS } });
  }
  const headers = new Headers(BASE_HEADERS);
  headers.set('Content-Type', 'image/jpeg');
  headers.set('Content-Length', String(object.size));
  headers.set('Cache-Control', libraryIsPublic(env) ? 'public, max-age=31536000, immutable' : 'private, max-age=3600');
  if (object.httpEtag) headers.set('ETag', object.httpEtag);
  if (request.method === 'HEAD') return new Response(null, { status: 200, headers });
  return new Response(object.body, { status: 200, headers });
}

async function handleUpload(request: Request, env: Env): Promise<Response> {
  if (!env.FILES) return json({ ok: false, message: 'R2 存储尚未绑定（请检查 FILES binding）' }, 500);
  const url = new URL(request.url);
  const limitMB = maxUploadMB(env);
  const declared = Number(request.headers.get('content-length') || '');
  if (Number.isFinite(declared) && declared > limitMB * 1024 * 1024) {
    return json({ ok: false, message: `文件超过 ${formatBytes(limitMB * 1024 * 1024)} 上限，请压缩或拆分后再上传。` }, 413);
  }
  if (Number.isFinite(declared) && declared > SINGLE_UPLOAD_MAX_MB * 1024 * 1024) {
    return json({ ok: false, message: `单次直传上限为 ${SINGLE_UPLOAD_MAX_MB} MB；大文件请使用分片上传（网页会自动处理）。` }, 413);
  }
  const name = sanitizeDisplayName(url.searchParams.get('name') || '');
  if (!name) return json({ ok: false, message: '缺少有效的文件名' }, 400);
  if (!request.body && declared !== 0) return json({ ok: false, message: '没有收到文件内容' }, 400);

  const ext = extOf(name);
  const key = `${LIBRARY_PREFIX}${crypto.randomUUID()}${ext ? `.${ext}` : ''}`;
  const headerType = (request.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
  const contentType = isValidMime(headerType) ? headerType : mimeFor(ext);

  let uploadedAt = new Date().toISOString();
  const uploadedParam = url.searchParams.get('uploadedAt');
  if (uploadedParam) {
    const parsed = Date.parse(uploadedParam);
    if (Number.isFinite(parsed)) uploadedAt = new Date(parsed).toISOString();
  }

  try {
    const object = await env.FILES.put(key, request.body ?? new Uint8Array(0), {
      httpMetadata: { contentType },
      customMetadata: { name: encodeURIComponent(name), uploadedAt },
    });
    if (!object) return json({ ok: false, message: '保存失败，请重试。' }, 500);
    await purgeFileListCache(request);
    return json({
      ok: true,
      file: {
        key,
        name,
        size: Number(object.size) || 0,
        uploadedAt,
        ext,
        kind: kindOf(ext),
        category: categoryOf(ext).slug,
        categoryLabel: categoryOf(ext).label,
        previewable: isPreviewable(ext),
      },
    });
  } catch (error) {
    console.error('upload failed', error instanceof Error ? error.message : error);
    return json({ ok: false, message: '上传失败，请稍后重试。' }, 500);
  }
}

function uploadIdIsValid(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 1024
    && /^[A-Za-z0-9+/=_.:-]+$/.test(value);
}

async function handleMultipartStart(request: Request, env: Env): Promise<Response> {
  if (!env.FILES) return json({ ok: false, message: 'R2 存储尚未绑定（请检查 FILES binding）' }, 500);
  let body: any;
  try {
    body = await request.json();
  } catch {
    return json({ ok: false, message: '请求格式不正确' }, 400);
  }
  const name = sanitizeDisplayName(body?.name || '');
  if (!name) return json({ ok: false, message: '缺少有效的文件名' }, 400);
  const size = Number(body?.size);
  if (!Number.isSafeInteger(size) || size <= 0) return json({ ok: false, message: '文件大小无效' }, 400);
  const limitMB = maxUploadMB(env);
  if (size > limitMB * 1024 * 1024) {
    return json({ ok: false, message: `文件超过 ${formatBytes(limitMB * 1024 * 1024)} 上限，请压缩或拆分后再上传。` }, 413);
  }

  const ext = extOf(name);
  const key = `${LIBRARY_PREFIX}${crypto.randomUUID()}${ext ? `.${ext}` : ''}`;
  const headerType = String(body?.type || '').split(';')[0].trim().toLowerCase();
  const contentType = isValidMime(headerType) ? headerType : mimeFor(ext);
  const uploadedAt = new Date().toISOString();
  try {
    const upload = await env.FILES.createMultipartUpload(key, {
      httpMetadata: { contentType },
      customMetadata: {
        name: encodeURIComponent(name),
        uploadedAt,
        expectedSize: String(size),
      },
    });
    return json({
      ok: true,
      key,
      uploadId: upload.uploadId,
      partSize: MULTIPART_PART_SIZE,
      name,
    });
  } catch (error) {
    console.error('multipart start failed', error instanceof Error ? error.message : error);
    return json({ ok: false, message: '开始分片上传失败，请稍后重试。' }, 500);
  }
}

async function handleMultipartPart(request: Request, env: Env): Promise<Response> {
  if (!env.FILES) return json({ ok: false, message: 'R2 存储尚未绑定（请检查 FILES binding）' }, 500);
  const url = new URL(request.url);
  const key = rawFileKey(url.searchParams.get('key'));
  const uploadId = url.searchParams.get('uploadId');
  const partNumber = Number(url.searchParams.get('partNumber'));
  if (!key) return json({ ok: false, message: '无效的文件标识' }, 400);
  if (!uploadIdIsValid(uploadId)) return json({ ok: false, message: '无效的上传会话' }, 400);
  if (!Number.isInteger(partNumber) || partNumber < 1 || partNumber > MULTIPART_MAX_PARTS) {
    return json({ ok: false, message: '无效的分片编号' }, 400);
  }
  if (!request.body) return json({ ok: false, message: '没有收到分片内容' }, 400);
  const declared = Number(request.headers.get('content-length') || '');
  if (Number.isFinite(declared) && declared > MULTIPART_PART_SIZE) {
    return json({ ok: false, message: '分片大小超过上限' }, 413);
  }
  try {
    const upload = env.FILES.resumeMultipartUpload(key, uploadId);
    const part = await upload.uploadPart(partNumber, request.body);
    return json({ ok: true, part: { partNumber: part.partNumber, etag: part.etag } });
  } catch (error) {
    console.error('multipart part failed', error instanceof Error ? error.message : error);
    return json({ ok: false, message: '分片上传失败，请重试。' }, 500);
  }
}

async function handleMultipartComplete(request: Request, env: Env): Promise<Response> {
  if (!env.FILES) return json({ ok: false, message: 'R2 存储尚未绑定（请检查 FILES binding）' }, 500);
  let body: any;
  try {
    body = await request.json();
  } catch {
    return json({ ok: false, message: '请求格式不正确' }, 400);
  }
  const key = rawFileKey(body?.key);
  const uploadId = body?.uploadId;
  if (!key) return json({ ok: false, message: '无效的文件标识' }, 400);
  if (!uploadIdIsValid(uploadId)) return json({ ok: false, message: '无效的上传会话' }, 400);
  const rawParts = Array.isArray(body?.parts) ? body.parts : [];
  if (rawParts.length === 0 || rawParts.length > MULTIPART_MAX_PARTS) {
    return json({ ok: false, message: '分片列表无效' }, 400);
  }
  const parts: Array<{ partNumber: number; etag: string }> = [];
  for (const item of rawParts) {
    const partNumber = Number(item?.partNumber);
    const etag = typeof item?.etag === 'string' ? item.etag.trim() : '';
    if (!Number.isInteger(partNumber) || partNumber < 1 || partNumber > MULTIPART_MAX_PARTS || !etag || etag.length > 256) {
      return json({ ok: false, message: '分片列表无效' }, 400);
    }
    parts.push({ partNumber, etag });
  }
  parts.sort((a, b) => a.partNumber - b.partNumber);
  for (let index = 0; index < parts.length; index += 1) {
    if (parts[index].partNumber !== index + 1) {
      return json({ ok: false, message: '分片编号不连续，请重新上传。' }, 400);
    }
  }
  try {
    const upload = env.FILES.resumeMultipartUpload(key, uploadId);
    const object = await upload.complete(parts);
    // R2's complete() result does not always include customMetadata; read the
    // stored object back so the name/uploadedAt and size check are reliable.
    const stored = await env.FILES.head(key).catch(() => null);
    const verified = stored || object;
    const meta = verified.customMetadata || object.customMetadata || {};
    const expected = Number(meta.expectedSize ?? meta.expectedsize);
    if (Number.isFinite(expected) && expected > 0 && Number(verified.size) !== expected) {
      await env.FILES.delete(key).catch(() => {});
      return json({ ok: false, message: '分片数据不完整，请重新上传。' }, 400);
    }
    await purgeFileListCache(request);
    return json({ ok: true, file: fileFromObject(verified) });
  } catch (error) {
    console.error('multipart complete failed', error instanceof Error ? error.message : error);
    return json({ ok: false, message: '完成分片上传失败，请重试。' }, 500);
  }
}

async function handleMultipartAbort(request: Request, env: Env): Promise<Response> {
  if (!env.FILES) return json({ ok: false, message: 'R2 存储尚未绑定（请检查 FILES binding）' }, 500);
  let body: any;
  try {
    body = await request.json();
  } catch {
    return json({ ok: false, message: '请求格式不正确' }, 400);
  }
  const key = rawFileKey(body?.key);
  const uploadId = body?.uploadId;
  if (!key) return json({ ok: false, message: '无效的文件标识' }, 400);
  if (!uploadIdIsValid(uploadId)) return json({ ok: false, message: '无效的上传会话' }, 400);
  try {
    await env.FILES.resumeMultipartUpload(key, uploadId).abort();
    return json({ ok: true });
  } catch (error) {
    console.error('multipart abort failed', error instanceof Error ? error.message : error);
    return json({ ok: false, message: '取消分片上传失败。' }, 500);
  }
}

async function handleDelete(request: Request, env: Env, rawKey: string): Promise<Response> {
  if (!env.FILES) return json({ ok: false, message: 'R2 存储尚未绑定（请检查 FILES binding）' }, 500);
  const key = decodeFileKey(rawKey);
  if (!key) return json({ ok: false, message: '无效的文件标识' }, 400);
  try {
    const existing = await env.FILES.head(key);
    if (!existing) return json({ ok: false, message: '文件不存在或已被删除' }, 404);
    await env.FILES.delete(key);
    const thumbKey = thumbKeyForFile(key);
    if (thumbKey) await env.FILES.delete(thumbKey).catch(() => {});
    await purgeFileListCache(request);
    return json({ ok: true, message: '已删除' });
  } catch (error) {
    console.error('delete failed', error instanceof Error ? error.message : error);
    return json({ ok: false, message: '删除失败，请稍后重试。' }, 500);
  }
}

// ---------------------------------------------------------------------------
// Signed share links
// ---------------------------------------------------------------------------

async function createShareToken(key: string, secret: string, hours: number): Promise<string> {
  const expires = Math.floor(Date.now() / 1000) + hours * 3600;
  const signature = await signWithKey(secret, `share:${key}:${expires}`, ['sign']);
  return `${expires}.${base64UrlEncode(signature)}`;
}

async function verifyShareToken(key: string, token: string, secret: string): Promise<boolean> {
  const dot = token.indexOf('.');
  if (dot <= 0) return false;
  const expires = Number(token.slice(0, dot));
  if (!Number.isFinite(expires) || expires * 1000 <= Date.now()) return false;
  try {
    return await verifyWithKey(secret, `share:${key}:${expires}`, base64UrlDecode(token.slice(dot + 1)));
  } catch {
    return false;
  }
}

async function handleCreateShare(request: Request, env: Env): Promise<Response> {
  if (!env.SHARE_SECRET) {
    return json({ ok: false, message: '分享功能尚未配置 SHARE_SECRET，请先运行 wrangler secret put SHARE_SECRET。' }, 503);
  }
  if (!env.FILES) return json({ ok: false, message: 'R2 存储尚未绑定（请检查 FILES binding）' }, 500);
  let body: any;
  try {
    body = await request.json();
  } catch {
    return json({ ok: false, message: '请求格式不正确' }, 400);
  }
  const key = rawFileKey(body?.key);
  if (!key) return json({ ok: false, message: '无效的文件标识' }, 400);
  const hours = Number(body?.expiresInHours ?? 24);
  if (!SHARE_TTL_HOURS.includes(hours)) {
    return json({ ok: false, message: '有效期只能选择 1 小时、24 小时、3 天或 7 天' }, 400);
  }
  const existing = await env.FILES.head(key);
  if (!existing) return json({ ok: false, message: '文件不存在或已被删除' }, 404);

  const token = await createShareToken(key, env.SHARE_SECRET, hours);
  const origin = (env.SITE_URL || new URL(request.url).origin).replace(/\/+$/, '');
  const keyPath = key.split('/').map(encodeURIComponent).join('/');
  const shareUrl = `${origin}/s/${keyPath}/${encodeURIComponent(token)}`;
  const expiresAt = new Date((Math.floor(Date.now() / 1000) + hours * 3600) * 1000).toISOString();
  return json({ ok: true, shareUrl, expiresAt, expiresInHours: hours });
}

async function handleSharePage(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  const rest = url.pathname.slice(3);
  const slash = rest.lastIndexOf('/');
  if (slash <= 0) return htmlError(400, '无效的分享链接', '链接格式不正确。');
  let key: string | null = null;
  try {
    key = decodeURIComponent(rest.slice(0, slash));
  } catch {
    key = null;
  }
  if (!key || !fileKeyIsValid(key)) return htmlError(400, '无效的分享链接', '链接格式不正确。');
  const token = rest.slice(slash + 1);
  if (!env.SHARE_SECRET) return htmlError(503, '分享功能尚未启用', '站点还没有配置分享密钥。');
  if (!(await verifyShareToken(key, token, env.SHARE_SECRET))) {
    return htmlError(403, '分享链接已失效', '链接可能已过期，或没有复制完整。');
  }
  if (!env.FILES) return htmlError(500, '存储暂时不可用', 'R2 存储尚未绑定，请稍后再试。');

  const object = await env.FILES.head(key);
  if (!object) return htmlError(404, '文件不存在', '文件可能已被删除。');
  const file = fileFromObject(object);
  const expires = Number(token.slice(0, token.indexOf('.')));
  const expiresText = formatDateTime(new Date(expires * 1000).toISOString());
  const keyPath = key.split('/').map(encodeURIComponent).join('/');
  const query = `?share=${encodeURIComponent(token)}`;
  const downloadUrl = `/download/${keyPath}${query}`;
  const previewUrl = file.previewable ? `/preview/${keyPath}${query}` : '';

  const replacements: Record<string, string> = {
    '{{TITLE}}': escapeHtml(`${file.name} · Sharing`),
    '{{DESCRIPTION}}': escapeHtml(`Sharing：${file.name}`),
    '{{FILE_NAME}}': escapeHtml(file.name),
    '{{FILE_META}}': escapeHtml(`${file.categoryLabel} · ${formatBytes(file.size)} · ${file.kind === 'file' ? '文件' : file.ext.toUpperCase()}`),
    '{{FILE_KIND}}': escapeHtml(file.kind),
    '{{DOWNLOAD_URL}}': escapeHtml(downloadUrl),
    '{{PREVIEW_URL}}': escapeHtml(previewUrl),
    '{{PREVIEW_EXT}}': escapeHtml(file.ext),
    '{{PREVIEW_SIZE}}': String(file.size),
    '{{EXPIRES_TEXT}}': escapeHtml(expiresText),
    '{{SITE_ORIGIN}}': escapeHtml((env.SITE_URL || url.origin).replace(/\/+$/, '')),
    '{{YEAR}}': String(new Date().getFullYear()),
  };
  let html = shareTemplate;
  for (const [placeholder, value] of Object.entries(replacements)) {
    html = html.split(placeholder).join(value);
  }
  return new Response(html, {
    status: 200,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      ...BASE_HEADERS,
      'Referrer-Policy': 'no-referrer',
      'X-Frame-Options': 'DENY',
      'Content-Security-Policy': SHARE_PAGE_CSP,
    },
  });
}

// ---------------------------------------------------------------------------
// File streaming (download + inline preview, with HTTP Range support)
// ---------------------------------------------------------------------------

type ParsedRange = { start: number; end: number; length: number } | 'invalid' | null;

function parseRange(header: string | null, size: number): ParsedRange {
  if (!header) return null;
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!match) return 'invalid';
  const [, startRaw, endRaw] = match;
  if (startRaw === '' && endRaw === '') return 'invalid';
  let start: number;
  let end: number;
  if (startRaw === '') {
    const suffix = Number(endRaw);
    if (!Number.isFinite(suffix) || suffix <= 0) return 'invalid';
    start = Math.max(0, size - suffix);
    end = size - 1;
  } else {
    start = Number(startRaw);
    end = endRaw === '' ? size - 1 : Math.min(Number(endRaw), size - 1);
  }
  if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start > end || start >= size) return 'invalid';
  return { start, end, length: end - start + 1 };
}

function asciiFallbackName(name: string): string {
  const cleaned = name.replace(/[^\x20-\x7E]/g, '_').replace(/["\\;]/g, '_').trim();
  return (cleaned || 'download').slice(0, 80);
}

function encodeRFC5987(value: string): string {
  return encodeURIComponent(value).replace(/['()*]/g, (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`);
}

function contentDisposition(kind: 'inline' | 'attachment', name: string): string {
  return `${kind}; filename="${asciiFallbackName(name)}"; filename*=UTF-8''${encodeRFC5987(name)}`;
}

function previewContentType(ext: string, stored?: string): string {
  if (IMAGE_EXTS.has(ext) || ext === 'pdf' || VIDEO_EXTS.has(ext) || AUDIO_EXTS.has(ext) || OFFICE_EXTS.has(ext)) {
    return mimeFor(ext);
  }
  if (TEXT_EXTS.has(ext)) return 'text/plain; charset=utf-8';
  return stored || mimeFor(ext);
}

async function serveObject(request: Request, env: Env, rawKey: string, inline: boolean): Promise<Response> {
  if (!env.FILES) return json({ ok: false, message: 'R2 存储尚未绑定（请检查 FILES binding）' }, 500);
  const key = decodeFileKey(rawKey);
  if (!key) return json({ ok: false, message: '无效的文件标识' }, 400);
  const method = request.method;
  if (method !== 'GET' && method !== 'HEAD') return json({ ok: false, message: 'Method Not Allowed' }, 405, { Allow: 'GET, HEAD' });

  const object = await env.FILES.head(key);
  if (!object) return json({ ok: false, message: '文件不存在' }, 404);
  const name = customName(object);
  const ext = extOf(name);
  if (inline && !isPreviewable(ext)) {
    return json({ ok: false, message: '该文件类型不支持在线预览，请下载后查看。' }, 415);
  }

  const headers = new Headers();
  headers.set('Content-Type', inline ? previewContentType(ext, object.httpMetadata?.contentType) : (object.httpMetadata?.contentType || mimeFor(ext) || 'application/octet-stream'));
  headers.set('Content-Disposition', contentDisposition(inline ? 'inline' : 'attachment', name));
  headers.set('Accept-Ranges', 'bytes');
  headers.set('Cache-Control', inline ? 'private, max-age=3600' : 'private, no-store');
  headers.set('X-Content-Type-Options', 'nosniff');
  headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
  if (inline) {
    headers.set('Content-Security-Policy', ext === 'svg'
      ? "sandbox; default-src 'none'; style-src 'unsafe-inline'; img-src data:"
      : "frame-ancestors 'none'");
  } else {
    headers.set('X-Frame-Options', 'DENY');
  }
  if (object.httpEtag) headers.set('ETag', object.httpEtag);

  if (method === 'HEAD') {
    headers.set('Content-Length', String(object.size));
    return new Response(null, { status: 200, headers });
  }

  const range = parseRange(request.headers.get('Range'), object.size);
  if (range === 'invalid') {
    headers.set('Content-Range', `bytes */${object.size}`);
    return new Response(null, { status: 416, headers });
  }
  if (range) {
    const partial = await env.FILES.get(key, { range: { offset: range.start, length: range.length } });
    if (!partial) return json({ ok: false, message: '文件不存在' }, 404);
    headers.set('Content-Range', `bytes ${range.start}-${range.end}/${object.size}`);
    headers.set('Content-Length', String(range.length));
    return new Response(partial.body, { status: 206, headers });
  }
  const full = await env.FILES.get(key);
  if (!full) return json({ ok: false, message: '文件不存在' }, 404);
  headers.set('Content-Length', String(object.size));
  return new Response(full.body, { status: 200, headers });
}

async function canAccessFile(request: Request, env: Env, key: string): Promise<boolean> {
  if (libraryIsPublic(env)) return true;
  if (await isAdmin(request, env)) return true;
  const token = new URL(request.url).searchParams.get('share') || '';
  if (token && env.SHARE_SECRET) return verifyShareToken(key, token, env.SHARE_SECRET);
  return false;
}

// ---------------------------------------------------------------------------
// Worker entry
// ---------------------------------------------------------------------------

export default {
  async fetch(request: Request, env: Env, ctx?: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    const pathname = url.pathname;
    const method = request.method;

    try {
      if (method === 'OPTIONS') {
        return new Response(null, { status: 204, headers: { Allow: 'GET, HEAD, POST, DELETE, OPTIONS', ...BASE_HEADERS } });
      }

      if (pathname === '/api/health' && method === 'GET') return handleHealth(env);
      if (pathname === '/api/session' && method === 'GET') return handleSession(request, env);
      if (pathname === '/api/login' && method === 'POST') return handleLogin(request, env);
      if (pathname === '/api/logout' && method === 'POST') return handleLogout(request, env);

      if (pathname === '/api/files' && method === 'GET') return handleGetFilesCached(request, env, ctx);
      if (pathname === '/api/thumbnail') {
        if (method !== 'POST') return json({ ok: false, message: 'Method Not Allowed' }, 405, { Allow: 'POST' });
        if (!(await isAdmin(request, env))) return json({ ok: false, code: 'UNAUTHORIZED', message: '请先登录管理员账号。' }, 401);
        if (!isSameOrigin(request)) return json({ ok: false, message: '跨站请求被拒绝。' }, 403);
        return handleThumbnailUpload(request, env);
      }

      // The notes section has been retired. Keep old links useful instead of
      // dropping visitors on a 404 page.
      const legacyNoteUrl = pathname === '/notes' || pathname.startsWith('/notes/');
      if ((legacyNoteUrl || pathname === '/feed.xml') && (method === 'GET' || method === 'HEAD')) {
        const target = new URL(legacyNoteUrl ? '/#library' : '/', url);
        return Response.redirect(target.toString(), 301);
      }

      if (pathname.startsWith('/api/upload/multipart/')) {
        if (!(await isAdmin(request, env))) return json({ ok: false, code: 'UNAUTHORIZED', message: '请先登录管理员账号。' }, 401);
        if (!isSameOrigin(request)) return json({ ok: false, message: '跨站请求被拒绝。' }, 403);
        if (pathname === '/api/upload/multipart/start') {
          if (method !== 'POST') return json({ ok: false, message: 'Method Not Allowed' }, 405, { Allow: 'POST' });
          return handleMultipartStart(request, env);
        }
        if (pathname === '/api/upload/multipart/part') {
          if (method !== 'PUT') return json({ ok: false, message: 'Method Not Allowed' }, 405, { Allow: 'PUT' });
          return handleMultipartPart(request, env);
        }
        if (pathname === '/api/upload/multipart/complete') {
          if (method !== 'POST') return json({ ok: false, message: 'Method Not Allowed' }, 405, { Allow: 'POST' });
          return handleMultipartComplete(request, env);
        }
        if (pathname === '/api/upload/multipart/abort') {
          if (method !== 'POST') return json({ ok: false, message: 'Method Not Allowed' }, 405, { Allow: 'POST' });
          return handleMultipartAbort(request, env);
        }
        return json({ ok: false, message: '接口不存在' }, 404);
      }

      if (pathname === '/api/upload' && method === 'POST') {
        if (!(await isAdmin(request, env))) return json({ ok: false, code: 'UNAUTHORIZED', message: '请先登录管理员账号。' }, 401);
        if (!isSameOrigin(request)) return json({ ok: false, message: '跨站请求被拒绝。' }, 403);
        return handleUpload(request, env);
      }

      if (pathname.startsWith('/api/files/') && method === 'DELETE') {
        if (!(await isAdmin(request, env))) return json({ ok: false, code: 'UNAUTHORIZED', message: '请先登录管理员账号。' }, 401);
        if (!isSameOrigin(request)) return json({ ok: false, message: '跨站请求被拒绝。' }, 403);
        return handleDelete(request, env, pathname.slice('/api/files/'.length));
      }

      if (pathname === '/api/share' && method === 'POST') {
        if (!(await isAdmin(request, env))) return json({ ok: false, code: 'UNAUTHORIZED', message: '请先登录管理员账号。' }, 401);
        if (!isSameOrigin(request)) return json({ ok: false, message: '跨站请求被拒绝。' }, 403);
        return handleCreateShare(request, env);
      }

      if (pathname.startsWith('/download/')) {
        if (method !== 'GET' && method !== 'HEAD') return json({ ok: false, message: 'Method Not Allowed' }, 405, { Allow: 'GET, HEAD' });
        const raw = pathname.slice('/download/'.length);
        const key = decodeFileKey(raw);
        if (!key) return json({ ok: false, message: '无效的文件标识' }, 400);
        if (!(await canAccessFile(request, env, key))) return json({ ok: false, code: 'UNAUTHORIZED', message: '需要登录或有效的分享链接。' }, 401);
        return serveObject(request, env, raw, false);
      }

      if (pathname.startsWith('/preview/')) {
        if (method !== 'GET' && method !== 'HEAD') return json({ ok: false, message: 'Method Not Allowed' }, 405, { Allow: 'GET, HEAD' });
        const raw = pathname.slice('/preview/'.length);
        const key = decodeFileKey(raw);
        if (!key) return json({ ok: false, message: '无效的文件标识' }, 400);
        if (!(await canAccessFile(request, env, key))) return json({ ok: false, code: 'UNAUTHORIZED', message: '需要登录或有效的分享链接。' }, 401);
        return serveObject(request, env, raw, true);
      }

      if (pathname.startsWith('/thumb/')) {
        if (method !== 'GET' && method !== 'HEAD') return json({ ok: false, message: 'Method Not Allowed' }, 405, { Allow: 'GET, HEAD' });
        if (!libraryIsPublic(env) && !(await isAdmin(request, env))) {
          return new Response('Not Found', { status: 404, headers: { 'Content-Type': 'text/plain; charset=utf-8', ...BASE_HEADERS } });
        }
        return serveThumbnail(request, env, pathname.slice('/thumb/'.length));
      }

      if (pathname.startsWith('/s/')) {
        if (method !== 'GET' && method !== 'HEAD') return htmlError(405, '方法不支持', '分享链接只支持直接打开。');
        return handleSharePage(request, env);
      }

      if (pathname.startsWith('/api/')) {
        return json({ ok: false, message: '接口不存在' }, 404);
      }

      if (method === 'GET' || method === 'HEAD') {
        return htmlError(404, '页面不存在', '链接可能写错了，或者内容已经被移动。可以回到首页重新找一下。');
      }
      return new Response('Not Found', {
        status: 404,
        headers: { 'Content-Type': 'text/plain; charset=utf-8', ...BASE_HEADERS },
      });
    } catch (error) {
      console.error('unhandled error', error instanceof Error ? error.message : error);
      return json({ ok: false, message: '服务暂时不可用，请稍后重试。' }, 500);
    }
  },
};
