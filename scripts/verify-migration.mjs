#!/usr/bin/env node
/**
 * Verify every file recorded in migration-manifest.json against the live site:
 *   - display name exists in /api/files
 *   - size matches
 *   - SHA-256 of the bytes served by /download/... matches the source hash
 *
 * Usage:
 *   BASE_URL=https://fionn7sharing.site node scripts/verify-migration.mjs
 */
import fs from 'node:fs';
import crypto from 'node:crypto';

const BASE = (process.env.BASE_URL || 'http://127.0.0.1:8787').replace(/\/+$/, '');
const MANIFEST = process.env.MANIFEST || 'migration-manifest.json';

if (!fs.existsSync(MANIFEST)) {
  console.error(`找不到 ${MANIFEST}。请先运行迁移脚本。`);
  process.exit(1);
}
const manifest = JSON.parse(fs.readFileSync(MANIFEST, 'utf8'));
if (!Array.isArray(manifest.files) || manifest.files.length === 0) {
  console.error('manifest 中没有已迁移文件。');
  process.exit(1);
}

const list = await (await fetch(`${BASE}/api/files`)).json();
if (!list.ok) {
  console.error('读取资料列表失败:', list.message || list);
  process.exit(1);
}
const byKey = new Map(list.files.map((file) => [file.key, file]));

let ok = 0;
let failed = 0;
let bytes = 0;
for (const entry of manifest.files) {
  const label = `${entry.name} (${(entry.size / 1024 / 1024).toFixed(2)} MB)`;
  try {
    const current = byKey.get(entry.newKey);
    if (!current) throw new Error('列表中找不到该文件');
    if (Number(current.size) !== Number(entry.size)) throw new Error(`大小不一致：${current.size} != ${entry.size}`);
    const response = await fetch(`${BASE}/download/${current.key.split('/').map(encodeURIComponent).join('/')}`);
    if (!response.ok) throw new Error(`下载失败 HTTP ${response.status}`);
    const buffer = Buffer.from(await response.arrayBuffer());
    const sha = crypto.createHash('sha256').update(buffer).digest('hex');
    if (sha !== entry.sha256) throw new Error(`SHA-256 不一致：${sha} != ${entry.sha256}`);
    ok += 1;
    bytes += buffer.length;
    console.log(`  ✓ ${label}`);
  } catch (error) {
    failed += 1;
    console.error(`  ✗ ${label}: ${error.message}`);
  }
}

console.log(`\n验证完成：${ok}/${manifest.files.length} 个文件一致，共 ${(bytes / 1024 / 1024).toFixed(2)} MB；失败 ${failed}。`);
if (failed > 0) process.exitCode = 1;
