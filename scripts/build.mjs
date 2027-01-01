#!/usr/bin/env node
/**
 * Build the static part of Sharing:
 *   src/index.template.html + src/content/notes/*.md  -> public/index.html
 *   src/note.template.html                            -> public/notes/<slug>/index.html
 *   src/404.template.html                             -> public/404.html
 *   sitemap.xml, feed.xml, robots.txt
 *
 * The file library itself is server-rendered by the Worker + R2; this script
 * only handles editorial content so the blog can be read without JavaScript.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import matter from 'gray-matter';
import { marked } from 'marked';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SRC = path.join(ROOT, 'src');
const PUBLIC = path.join(ROOT, 'public');
const NOTES_DIR = path.join(SRC, 'content', 'notes');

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
const MAX_UPLOAD_MB = process.env.MAX_UPLOAD_MB || readWranglerVar('MAX_UPLOAD_MB', '100');

marked.setOptions({ gfm: true, breaks: false });

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (ch) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch] || ch
  ));
}

function escapeXml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (ch) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[ch] || ch
  ));
}

function formatDateDisplay(date) {
  const [y, m, d] = date.split('-');
  return `${y}.${m}.${d}`;
}

function isoDateTime(date) {
  const parsed = new Date(`${date}T00:00:00+08:00`);
  if (Number.isNaN(parsed.getTime())) return new Date().toISOString();
  return parsed.toISOString();
}

function readingMinutes(markdown) {
  const cjk = (markdown.match(/[\u3400-\u9fff]/g) || []).length;
  const words = (markdown.replace(/[\u3400-\u9fff]/g, ' ').match(/[A-Za-z0-9]+/g) || []).length;
  return Math.max(1, Math.ceil((cjk + words * 1.6) / 320));
}

function normalizeTags(tags) {
  if (Array.isArray(tags)) return tags.map((tag) => String(tag).trim()).filter(Boolean);
  if (typeof tags === 'string' && tags.trim()) return tags.split(/[,，\s]+/).map((tag) => tag.trim()).filter(Boolean);
  return [];
}

function loadNotes() {
  if (!fs.existsSync(NOTES_DIR)) return [];
  const notes = fs.readdirSync(NOTES_DIR)
    .filter((name) => name.endsWith('.md'))
    .map((name) => {
      const raw = fs.readFileSync(path.join(NOTES_DIR, name), 'utf8');
      const parsed = matter(raw);
      const data = parsed.data || {};
      if (data.draft === true || data.draft === 'true') return null;
      const slug = String(data.slug || name.replace(/\.md$/i, '')).trim();
      const title = String(data.title || slug).trim();
      const rawDate = data.date instanceof Date ? data.date.toISOString().slice(0, 10) : String(data.date || '').trim();
      const dateMatch = /^(\d{4}-\d{2}-\d{2})/.exec(rawDate);
      const date = dateMatch ? dateMatch[1] : '';
      if (!date) {
        throw new Error(`[notes] ${name}: front matter "date" must look like YYYY-MM-DD`);
      }
      const summary = String(data.summary || '').trim();
      const tags = normalizeTags(data.tags);
      const html = marked.parse(parsed.content || '');
      return {
        slug,
        title,
        date,
        summary,
        tags,
        html,
        reading: readingMinutes(parsed.content || ''),
      };
    })
    .filter(Boolean)
    .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : a.slug.localeCompare(b.slug)));

  const seen = new Set();
  for (const note of notes) {
    if (seen.has(note.slug)) throw new Error(`[notes] duplicate slug: ${note.slug}`);
    seen.add(note.slug);
  }
  return notes;
}

function noteCard(note, number) {
  const tags = note.tags.map((tag) => `<span class="note-tag">#${escapeHtml(tag)}</span>`).join('');
  return `<article class="note-card">
            <a class="note-card-link" href="/notes/${encodeURIComponent(note.slug)}/">
              <div class="note-card-top">
                <span class="note-index">No. ${String(number).padStart(2, '0')}</span>
                <time datetime="${escapeHtml(note.date)}">${formatDateDisplay(note.date)}</time>
              </div>
              <h3>${escapeHtml(note.title)}</h3>
              <p>${escapeHtml(note.summary)}</p>
              <div class="note-card-bottom">
                <span class="note-tags">${tags}</span>
                <span class="note-card-arrow" aria-hidden="true"><svg class="icon"><use href="/assets/icons.svg#i-arrow-right"></use></svg></span>
              </div>
            </a>
          </article>`;
}

function pagerLink(direction, note) {
  if (!note) return '';
  const label = direction === 'newer' ? '更新一篇' : '更早一篇';
  return `<a class="pager-link" href="/notes/${encodeURIComponent(note.slug)}/"><span>${label}</span><strong>${escapeHtml(note.title)}</strong></a>`;
}

function assertNoPlaceholders(html, label) {
  const leftover = html.match(/\{\{[A-Z0-9_]+\}\}/g);
  if (leftover) throw new Error(`[build] ${label} still has placeholders: ${[...new Set(leftover)].join(', ')}`);
}

function build() {
  const notes = loadNotes();
  const homeTemplate = fs.readFileSync(path.join(SRC, 'index.template.html'), 'utf8');
  const noteTemplate = fs.readFileSync(path.join(SRC, 'note.template.html'), 'utf8');
  const notFoundTemplate = fs.readFileSync(path.join(SRC, '404.template.html'), 'utf8');

  // Oldest note is No. 01; the home grid lists newest first, matching the
  // number shown on each note page.
  const cards = notes.map((note, index) => noteCard(note, notes.length - index)).join('\n          ');
  const home = homeTemplate
    .replaceAll('{{NOTES_CARDS}}', cards || '<p class="empty-text">第一篇文章正在路上。</p>')
    .replaceAll('{{YEAR}}', String(YEAR))
    .replaceAll('{{SITE_URL}}', SITE_URL)
    .replaceAll('{{MAX_UPLOAD_MB}}', escapeHtml(MAX_UPLOAD_MB));
  assertNoPlaceholders(home, 'index.html');

  fs.mkdirSync(PUBLIC, { recursive: true });
  fs.writeFileSync(path.join(PUBLIC, 'index.html'), home, 'utf8');
  fs.writeFileSync(path.join(PUBLIC, '404.html'), notFoundTemplate, 'utf8');

  const notesDir = path.join(PUBLIC, 'notes');
  fs.rmSync(notesDir, { recursive: true, force: true });
  notes.forEach((note, index) => {
    const tags = note.tags.map((tag) => `<span class="note-tag">#${escapeHtml(tag)}</span>`).join('');
    const html = noteTemplate
      .replaceAll('{{TITLE}}', escapeHtml(note.title))
      .replaceAll('{{SUMMARY}}', escapeHtml(note.summary))
      .replaceAll('{{SLUG}}', encodeURIComponent(note.slug))
      .replaceAll('{{DATE_ISO}}', isoDateTime(note.date))
      .replaceAll('{{DATE_DISPLAY}}', formatDateDisplay(note.date))
      .replaceAll('{{READING_TIME}}', String(note.reading))
      .replaceAll('{{TAGS}}', tags)
      .replaceAll('{{BODY}}', note.html)
      .replaceAll('{{OLDER_LINK}}', pagerLink('older', notes[index + 1]))
      .replaceAll('{{NEWER_LINK}}', pagerLink('newer', notes[index - 1]))
      .replaceAll('{{INDEX}}', String(notes.length - index).padStart(2, '0'))
      .replaceAll('{{YEAR}}', String(YEAR))
      .replaceAll('{{SITE_URL}}', SITE_URL);
    assertNoPlaceholders(html, `notes/${note.slug}/index.html`);
    const dir = path.join(notesDir, ...note.slug.split('/'));
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'index.html'), html, 'utf8');
  });

  // sitemap.xml
  const latestDate = notes[0]?.date || new Date().toISOString().slice(0, 10);
  const sitemapEntries = [
    `  <url><loc>${escapeXml(`${SITE_URL}/`)}</loc><lastmod>${latestDate}</lastmod><changefreq>weekly</changefreq><priority>1.0</priority></url>`,
    ...notes.map((note) => `  <url><loc>${escapeXml(`${SITE_URL}/notes/${encodeURIComponent(note.slug)}/`)}</loc><lastmod>${note.date}</lastmod><changefreq>monthly</changefreq><priority>0.8</priority></url>`),
  ].join('\n');
  fs.writeFileSync(path.join(PUBLIC, 'sitemap.xml'), `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${sitemapEntries}\n</urlset>\n`, 'utf8');

  // feed.xml (RSS 2.0)
  const feedItems = notes.map((note) => {
    const link = `${SITE_URL}/notes/${encodeURIComponent(note.slug)}/`;
    return `    <item>
      <title>${escapeXml(note.title)}</title>
      <link>${escapeXml(link)}</link>
      <guid isPermaLink="true">${escapeXml(link)}</guid>
      <pubDate>${new Date(isoDateTime(note.date)).toUTCString()}</pubDate>
      <description>${escapeXml(note.summary)}</description>
    </item>`;
  }).join('\n');
  const lastBuild = notes[0] ? new Date(isoDateTime(notes[0].date)).toUTCString() : new Date().toUTCString();
  fs.writeFileSync(path.join(PUBLIC, 'feed.xml'), `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">
  <channel>
    <title>Sharing 手记</title>
    <link>${escapeXml(`${SITE_URL}/`)}</link>
    <atom:link href="${escapeXml(`${SITE_URL}/feed.xml`)}" rel="self" type="application/rss+xml"/>
    <description>把值得留下的，收进同一个地方。</description>
    <language>zh-CN</language>
    <lastBuildDate>${lastBuild}</lastBuildDate>
${feedItems}
  </channel>
</rss>
`, 'utf8');

  fs.writeFileSync(path.join(PUBLIC, 'robots.txt'), `User-agent: *
Allow: /
Disallow: /api/
Disallow: /s/
Disallow: /download/
Disallow: /preview/

Sitemap: ${SITE_URL}/sitemap.xml
`, 'utf8');

  console.log(`[build] ${notes.length} notes -> public/index.html, public/notes/, sitemap.xml, feed.xml, robots.txt`);
}

build();
