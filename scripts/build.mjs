#!/usr/bin/env node
/**
 * Build the static shell of Sharing:
 *   src/index.template.html -> public/index.html
 *   src/404.template.html   -> public/404.html
 *   sitemap.xml, robots.txt
 *
 * Files themselves live in R2 and are listed/previewed by the Worker; this
 * script only builds the static page shell.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SRC = path.join(ROOT, 'src');
const PUBLIC = path.join(ROOT, 'public');

const SITE_URL = (process.env.SITE_URL || 'https://fionn7sharing.site').replace(/\/+$/, '');
const YEAR = new Date().getFullYear();

function readWranglerVar(name, fallback) {
  try {
    const toml = fs.readFileSync(path.join(ROOT, 'wrangler.toml'), 'utf8');
    const match = new RegExp(`^\\s*${name}\\s*=\\s*"([^"]*)"`, 'm').exec(toml);
    return match ? match[1] : fallback;
  } catch {
    return fallback;
  }
}
const MAX_UPLOAD_MB = process.env.MAX_UPLOAD_MB || readWranglerVar('MAX_UPLOAD_MB', '10240');

function uploadLimitLabel(mb) {
  const value = Number(mb);
  if (Number.isFinite(value) && value >= 1024) {
    const gb = value / 1024;
    return `${Number.isInteger(gb) ? gb : gb.toFixed(1)} GB`;
  }
  return `${mb} MB`;
}
const MAX_UPLOAD_LABEL = uploadLimitLabel(MAX_UPLOAD_MB);

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (ch) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch] || ch
  ));
}

function assertNoPlaceholders(html, label) {
  const leftover = html.match(/\{\{[A-Z0-9_]+\}\}/g);
  if (leftover) throw new Error(`[build] ${label} still has placeholders: ${[...new Set(leftover)].join(', ')}`);
}

function build() {
  const homeTemplate = fs.readFileSync(path.join(SRC, 'index.template.html'), 'utf8');
  const notFoundTemplate = fs.readFileSync(path.join(SRC, '404.template.html'), 'utf8');

  const home = homeTemplate
    .replaceAll('{{YEAR}}', String(YEAR))
    .replaceAll('{{SITE_URL}}', SITE_URL)
    .replaceAll('{{MAX_UPLOAD_MB}}', escapeHtml(MAX_UPLOAD_MB))
    .replaceAll('{{MAX_UPLOAD_LABEL}}', escapeHtml(MAX_UPLOAD_LABEL));
  assertNoPlaceholders(home, 'index.html');

  fs.mkdirSync(PUBLIC, { recursive: true });
  // Remove outputs from the retired notes section so stale pages cannot linger.
  fs.rmSync(path.join(PUBLIC, 'notes'), { recursive: true, force: true });
  fs.rmSync(path.join(PUBLIC, 'feed.xml'), { force: true });

  fs.writeFileSync(path.join(PUBLIC, 'index.html'), home, 'utf8');
  fs.writeFileSync(path.join(PUBLIC, '404.html'), notFoundTemplate, 'utf8');

  const today = new Date().toISOString().slice(0, 10);
  fs.writeFileSync(path.join(PUBLIC, 'sitemap.xml'), `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url><loc>${SITE_URL}/</loc><lastmod>${today}</lastmod><changefreq>weekly</changefreq><priority>1.0</priority></url>
</urlset>
`, 'utf8');

  fs.writeFileSync(path.join(PUBLIC, 'robots.txt'), `User-agent: *
Allow: /
Disallow: /api/
Disallow: /s/
Disallow: /download/
Disallow: /preview/

Sitemap: ${SITE_URL}/sitemap.xml
`, 'utf8');

  console.log('[build] static pages -> public/index.html, public/404.html, sitemap.xml, robots.txt');
}

build();
