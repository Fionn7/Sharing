#!/usr/bin/env node
/**
 * One-time migration: old GitHub Releases / Contents -> new Sharing R2 library.
 *
 * How it works:
 *   1. lists the old files from the Fionn7/Sharing GitHub repository
 *      (release tag "files" + everything under `files/`),
 *   2. downloads each file and computes its SHA-256,
 *   3. logs in to the new Sharing Worker and uploads the file through the normal
 *      authenticated /api/upload endpoint, preserving the original name and date.
 *
 * The script keeps a manifest (migration-manifest.json) and is safe to re-run:
 * files whose display name already exists in the new library are skipped.
 *
 * Usage:
 *   BASE_URL=http://127.0.0.1:8787 ADMIN_PASSWORD=... node scripts/migrate-github-to-r2.mjs
 *   BASE_URL=https://fionn7sharing.site ADMIN_PASSWORD=... node scripts/migrate-github-to-r2.mjs
 *
 * Optional:
 *   GITHUB_TOKEN=...   for private/source repos or higher API rate limits
 *   LEGACY_SITE=https://fionn7sharing.site
 *                      read the old live site's /api/files + /download endpoints instead
 *                      of the GitHub API (also avoids GitHub's 60/hr anonymous limit)
 *   LIMIT=5            only migrate the first 5 files (good for a dry run)
 *   MAX_MB=5           skip files larger than 5 MB (good for a fast dry run)
 *   DRY_RUN=1          list what would be migrated, download nothing
 *   SKIP_RELEASES=1    do not migrate GitHub Release assets
 *   SKIP_CONTENTS=1    do not migrate files under `files/`
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const BASE = (process.env.BASE_URL || 'http://127.0.0.1:8787').replace(/\/+$/, '');
const PASSWORD = process.env.ADMIN_PASSWORD || '';
const OWNER = process.env.GITHUB_OWNER || 'Fionn7';
const REPO = process.env.GITHUB_REPO || 'Sharing';
const TOKEN = process.env.GITHUB_TOKEN || '';
const LEGACY_SITE = (process.env.LEGACY_SITE || '').replace(/\/+$/, '');
const LIMIT = Number(process.env.LIMIT || 0);
const MAX_MB = Number(process.env.MAX_MB || 0);
const DRY_RUN = process.env.DRY_RUN === '1';
const SKIP_RELEASES = process.env.SKIP_RELEASES === '1';
const SKIP_CONTENTS = process.env.SKIP_CONTENTS === '1';
const MANIFEST_PATH = path.resolve('migration-manifest.json');

if (!DRY_RUN && !PASSWORD) {
  console.error('缺少 ADMIN_PASSWORD。先在 Cloudflare 设置 ADMIN_PASSWORD，再以环境变量传入本脚本。');
  process.exit(1);
}

const githubHeaders = {
  'User-Agent': 'Sharing-R2-Migration',
  Accept: 'application/vnd.github+json',
  ...(TOKEN ? { Authorization: `Bearer ${TOKEN}` } : {}),
};

function decodeStoredName(stored) {
  if (!stored || !stored.includes('___ORIGINAL___')) return stored;
  try {
    const parts = stored.split('___ORIGINAL___');
    return decodeURIComponent(atob(parts[1]));
  } catch {
    return stored;
  }
}

function extOf(name) {
  const base = String(name || '').split('/').pop() || '';
  const dot = base.lastIndexOf('.');
  return dot > 0 ? base.slice(dot + 1).toLowerCase() : '';
}

function mimeFor(name) {
  const map = {
    pdf: 'application/pdf', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif',
    webp: 'image/webp', svg: 'image/svg+xml', mp4: 'video/mp4', webm: 'video/webm', mp3: 'audio/mpeg',
    wav: 'audio/wav', ogg: 'audio/ogg', zip: 'application/zip', rar: 'application/vnd.rar',
    '7z': 'application/x-7z-compressed', doc: 'application/msword',
    docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    xls: 'application/vnd.ms-excel', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    ppt: 'application/vnd.ms-powerpoint', pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    txt: 'text/plain; charset=utf-8', md: 'text/markdown; charset=utf-8', html: 'text/html; charset=utf-8',
    css: 'text/css; charset=utf-8', js: 'text/javascript; charset=utf-8', json: 'application/json; charset=utf-8',
  };
  return map[extOf(name)] || 'application/octet-stream';
}

async function githubJson(url) {
  const response = await fetch(url, { headers: githubHeaders });
  if (!response.ok) {
    const hint = response.status === 403 || response.status === 429
      ? '（可能触发了 GitHub 匿名 API 限流，设置 GITHUB_TOKEN 或 LEGACY_SITE 后重试）'
      : '';
    throw new Error(`GitHub ${response.status} for ${url}: ${(await response.text()).slice(0, 200)}${hint}`);
  }
  return response.json();
}

async function listLegacySite(site) {
  const response = await fetch(`${site}/api/files`);
  if (!response.ok) throw new Error(`旧站点 /api/files 返回 HTTP ${response.status}`);
  const payload = await response.json();
  if (!payload?.ok || !Array.isArray(payload.files)) throw new Error('旧站点返回的数据格式不符合预期');
  return payload.files.map((file) => ({
    source: 'legacy',
    sourceId: file.path || file.name,
    name: file.name,
    size: file.size || 0,
    updatedAt: file.last_modified || new Date().toISOString(),
    contentType: mimeFor(file.name),
    url: `${site}/download/${String(file.path || '').split('/').map(encodeURIComponent).join('/')}`,
    headers: {},
  }));
}

async function listReleaseAssets() {
  const releases = await githubJson(`https://api.github.com/repos/${OWNER}/${REPO}/releases?per_page=100`);
  const release = releases.find((item) => item.tag_name === 'files') || releases[0];
  if (!release) return [];
  const assets = await githubJson(`https://api.github.com/repos/${OWNER}/${REPO}/releases/${release.id}/assets?per_page=100`);
  return assets.map((asset) => ({
    source: 'release',
    sourceId: String(asset.id),
    name: decodeStoredName(asset.name),
    size: asset.size,
    updatedAt: asset.updated_at || asset.created_at,
    contentType: mimeFor(decodeStoredName(asset.name)),
    // GitHub release assets in "starter" state were never fully uploaded and
    // are not downloadable; skip them with a clear message instead of failing.
    state: asset.state || 'uploaded',
    // The API asset URL works for both public and private repositories (with a token).
    url: asset.url,
    browserUrl: asset.browser_download_url,
    headers: { ...githubHeaders, Accept: 'application/octet-stream' },
  }));
}

async function listContentFiles() {
  let branch = 'main';
  try {
    const repoInfo = await githubJson(`https://api.github.com/repos/${OWNER}/${REPO}`);
    branch = repoInfo.default_branch || 'main';
  } catch { /* keep main */ }
  const tree = await githubJson(`https://api.github.com/repos/${OWNER}/${REPO}/git/trees/${encodeURIComponent(branch)}?recursive=1`);
  return tree.tree
    .filter((entry) => entry.type === 'blob' && entry.path.startsWith('files/'))
    .map((entry) => {
      const name = entry.path.split('/').pop() || entry.path;
      return {
        source: 'contents',
        sourceId: entry.path,
        name,
        size: entry.size || 0,
        updatedAt: new Date().toISOString(),
        contentType: mimeFor(name),
        url: `https://api.github.com/repos/${OWNER}/${REPO}/contents/${entry.path.split('/').map(encodeURIComponent).join('/')}`,
        headers: { ...githubHeaders, Accept: 'application/vnd.github.raw' },
      };
    });
}

function loadManifest() {
  try {
    return JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'));
  } catch {
    return { startedAt: new Date().toISOString(), files: [] };
  }
}

function saveManifest(manifest) {
  fs.writeFileSync(MANIFEST_PATH, JSON.stringify(manifest, null, 2) + '\n', 'utf8');
}

async function login() {
  const response = await fetch(`${BASE}/api/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password: PASSWORD }),
  });
  if (!response.ok) {
    throw new Error(`登录失败（HTTP ${response.status}）：${(await response.text()).slice(0, 200)}`);
  }
  return (response.headers.get('set-cookie') || '').split(';')[0];
}

async function listNewFiles() {
  const response = await fetch(`${BASE}/api/files`);
  const payload = await response.json();
  if (!response.ok || !payload.ok) throw new Error(`读取新资料库失败：${JSON.stringify(payload).slice(0, 200)}`);
  return payload.files;
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function downloadItem(item) {
  // Prefer the API asset URL (works for private repos with a token). For public
  // repos / transient failures, fall back to the browser download URL. Each URL
  // is retried a few times because GitHub's asset CDN occasionally resets.
  const candidates = [
    { url: item.url, headers: item.headers },
    ...(item.browserUrl ? [{ url: item.browserUrl, headers: {} }] : []),
  ];
  let lastError = null;
  for (const candidate of candidates) {
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      try {
        const response = await fetch(candidate.url, { headers: candidate.headers, redirect: 'follow' });
        if (response.ok) {
          return {
            buffer: Buffer.from(await response.arrayBuffer()),
            contentType: response.headers.get('content-type') || item.contentType,
          };
        }
        lastError = new Error(`HTTP ${response.status}`);
        if (response.status === 404 || response.status === 403) break;
        await sleep(800 * attempt);
      } catch (error) {
        lastError = error;
        await sleep(1200 * attempt);
      }
    }
  }
  throw lastError || new Error('download failed');
}

async function main() {
  console.log(`\nSharing migration → ${BASE}`);
  console.log(`GitHub source: ${OWNER}/${REPO}${TOKEN ? ' (token provided)' : ' (public API)'}\n`);

  const sources = [];
  if (LEGACY_SITE) {
    console.log(`Reading file list from old site: ${LEGACY_SITE}`);
    try { sources.push(...await listLegacySite(LEGACY_SITE)); } catch (error) { console.warn('legacy site listing skipped:', error.message); }
  } else {
    if (!SKIP_RELEASES) {
      try { sources.push(...await listReleaseAssets()); } catch (error) { console.warn('release assets skipped:', error.message); }
    }
    if (!SKIP_CONTENTS) {
      try { sources.push(...await listContentFiles()); } catch (error) { console.warn('contents files skipped:', error.message); }
    }
  }
  let candidates = sources;
  if (LIMIT > 0) candidates = candidates.slice(0, LIMIT);

  console.log(`Found ${sources.length} old files; ${candidates.length} selected.`);
  if (DRY_RUN) {
    for (const item of candidates) console.log(`  [dry] ${item.source.padEnd(8)} ${String(item.size).padStart(10)}  ${item.name}`);
    return;
  }

  const cookie = await login();
  const existing = await listNewFiles();
  const existingNames = new Set(existing.map((file) => file.name));
  const manifest = loadManifest();

  let migrated = 0, skipped = 0, failed = 0, bytes = 0;
  for (const item of candidates) {
    if (existingNames.has(item.name)) {
      console.log(`  skip (already in R2): ${item.name}`);
      skipped += 1;
      continue;
    }
    if (item.state && item.state !== 'uploaded') {
      console.log(`  skip (GitHub asset state "${item.state}", not downloadable): ${item.name}`);
      skipped += 1;
      continue;
    }
    if (MAX_MB > 0 && item.size > MAX_MB * 1024 * 1024) {
      console.log(`  skip (> ${MAX_MB} MB): ${item.name} (${(item.size / 1024 / 1024).toFixed(1)} MB)`);
      skipped += 1;
      continue;
    }
    try {
      process.stdout.write(`  download ${item.name} … `);
      const { buffer, contentType: downloadedType } = await downloadItem(item);
      const sha256 = crypto.createHash('sha256').update(buffer).digest('hex');
      const contentType = downloadedType;
      process.stdout.write(`${(buffer.length / 1024).toFixed(1)} KB, upload … `);
      const uploadUrl = `${BASE}/api/upload?name=${encodeURIComponent(item.name)}&uploadedAt=${encodeURIComponent(item.updatedAt)}`;
      const upload = await fetch(uploadUrl, {
        method: 'POST',
        headers: { Cookie: cookie, 'Content-Type': contentType },
        body: buffer,
      });
      const payload = await upload.json().catch(() => null);
      if (!upload.ok || !payload?.ok) throw new Error(`upload HTTP ${upload.status}: ${payload?.message || 'unknown'}`);
      if (Number(payload.file.size) !== buffer.length) throw new Error(`size mismatch after upload (${payload.file.size} != ${buffer.length})`);
      migrated += 1;
      bytes += buffer.length;
      const entry = {
        source: item.source, sourceId: item.sourceId, name: item.name, size: buffer.length,
        sha256, contentType, newKey: payload.file.key, migratedAt: new Date().toISOString(),
      };
      manifest.files.push(entry);
      existingNames.add(item.name);
      saveManifest(manifest);
      console.log(`done → ${payload.file.key}`);
    } catch (error) {
      failed += 1;
      console.log(`FAILED: ${error.message}`);
    }
  }

  manifest.finishedAt = new Date().toISOString();
  saveManifest(manifest);
  console.log(`\nMigrated ${migrated} files (${(bytes / 1024 / 1024).toFixed(2)} MB), skipped ${skipped}, failed ${failed}.`);
  console.log(`Manifest: ${MANIFEST_PATH}`);
  if (failed > 0) process.exitCode = 1;

  if (migrated > 0) {
    console.log('\n下一步：核对新站点资料数量，确认无误后记得撤销旧 GITHUB_TOKEN，并考虑把旧的 GitHub 源文件/仓库设为私有。');
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
