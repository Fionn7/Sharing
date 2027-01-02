#!/usr/bin/env node
/**
 * End-to-end smoke test for the local Worker + R2 binding.
 * Usage:
 *   npm run test:api
 *   BASE_URL=http://127.0.0.1:8787 ADMIN_PASSWORD=... node scripts/smoke-test.mjs
 */
import assert from 'node:assert/strict';

const BASE = (process.env.BASE_URL || 'http://127.0.0.1:8787').replace(/\/+$/, '');
const PASSWORD = process.env.ADMIN_PASSWORD || 'sharing-local-dev-admin';

const results = [];
async function check(name, fn) {
  try {
    await fn();
    results.push({ name, ok: true });
    console.log(`  ✓ ${name}`);
  } catch (error) {
    results.push({ name, ok: false, error });
    console.error(`  ✗ ${name}\n    ${error.message}`);
  }
}

let cookie = '';
const originalFetch = globalThis.fetch;
async function api(path, options = {}) {
  const headers = { ...(options.headers || {}) };
  if (options.cookie ?? true) {
    if (cookie) headers.Cookie = cookie;
  }
  const response = await fetch(`${BASE}${path}`, { ...options, headers, redirect: 'manual' });
  return response;
}

function keyPath(key) {
  return key.split('/').map(encodeURIComponent).join('/');
}

async function main() {
  console.log(`\nSharing API smoke test → ${BASE}\n`);

  await check('health endpoint reports R2 binding', async () => {
    const response = await api('/api/health');
    assert.equal(response.status, 200);
    const data = await response.json();
    assert.equal(data.storage, 'cloudflare-r2');
    assert.equal(data.r2Bound, true);
    assert.equal(data.maxUploadMB, 10240);
  });

  await check('session is anonymous before login', async () => {
    const data = await (await api('/api/session')).json();
    assert.equal(data.admin, false);
  });

  await check('debug endpoint is gone', async () => {
    const response = await api('/api/debug');
    assert.equal(response.status, 404);
  });

  await check('anonymous upload is rejected', async () => {
    const response = await api('/api/upload?name=x.txt', {
      method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: 'x',
    });
    assert.equal(response.status, 401);
  });

  await check('anonymous multipart upload is rejected', async () => {
    const response = await api('/api/upload/multipart/start', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'x.txt', size: 10 }),
    });
    assert.equal(response.status, 401);
  });

  await check('anonymous delete is rejected', async () => {
    const response = await api('/api/files/library%2Ffake.txt', { method: 'DELETE' });
    assert.equal(response.status, 401);
  });

  await check('anonymous share creation is rejected', async () => {
    const response = await api('/api/share', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ key: 'library/nope.txt', expiresInHours: 24 }),
    });
    assert.equal(response.status, 401);
  });

  await check('wrong password is rejected', async () => {
    const response = await api('/api/login', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: 'definitely-wrong' }),
    });
    assert.equal(response.status, 401);
  });

  await check('correct password sets an HttpOnly session cookie', async () => {
    const response = await api('/api/login', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: PASSWORD }),
    });
    assert.equal(response.status, 200);
    const setCookie = response.headers.get('set-cookie') || '';
    assert.match(setCookie, /sharing_admin=/);
    assert.match(setCookie, /HttpOnly/);
    assert.match(setCookie, /SameSite=Lax/);
    cookie = setCookie.split(';')[0];
    const data = await (await api('/api/session')).json();
    assert.equal(data.admin, true);
  });

  await check('cross-site mutation with cookie is rejected', async () => {
    const response = await api('/api/upload?name=csrf.txt', {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain', Origin: 'https://evil.example' },
      body: 'x',
    });
    assert.equal(response.status, 403);
  });

  const name = `测试资料-${Date.now()}.txt`;
  const content = 'Sharing smoke test\n这是一个用于验证预览与下载的文本文件。\n';
  let key = '';
  let shareUrl = '';

  await check('authenticated upload writes to R2 with metadata', async () => {
    const response = await api(`/api/upload?name=${encodeURIComponent(name)}`, {
      method: 'POST', headers: { 'Content-Type': 'text/plain; charset=utf-8' }, body: content,
    });
    const data = await response.json();
    assert.equal(response.status, 200, JSON.stringify(data));
    assert.equal(data.ok, true);
    assert.match(data.file.key, /^library\/[0-9a-f-]+\.txt$/);
    assert.equal(data.file.name, name);
    assert.equal(data.file.size, Buffer.byteLength(content));
    key = data.file.key;
  });

  await check('file list returns the uploaded file with original name', async () => {
    const data = await (await api('/api/files')).json();
    assert.equal(data.ok, true);
    const entry = data.files.find((item) => item.key === key);
    assert.ok(entry, 'uploaded file missing from list');
    assert.equal(entry.name, name);
    assert.equal(entry.previewable, true);
    assert.equal(entry.category, 'docs');
  });

  await check('preview serves inline text and supports Range', async () => {
    const full = await api(`/preview/${keyPath(key)}`);
    assert.equal(full.status, 200);
    assert.match(full.headers.get('content-type') || '', /^text\/plain/);
    assert.match(full.headers.get('content-disposition') || '', /^inline/);
    assert.equal(await full.text(), content);
    const part = await api(`/preview/${keyPath(key)}`, { headers: { Range: 'bytes=0-7' } });
    assert.equal(part.status, 206);
    assert.equal(part.headers.get('content-range'), `bytes 0-7/${Buffer.byteLength(content)}`);
    assert.equal(await part.text(), content.slice(0, 8));
  });

  await check('download is an attachment and HEAD reports length', async () => {
    const response = await api(`/download/${keyPath(key)}`);
    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-disposition') || '', /^attachment/);
    assert.equal(await response.text(), content);
    const head = await api(`/download/${keyPath(key)}`, { method: 'HEAD' });
    assert.equal(head.status, 200);
    // Some Cloudflare edges omit Content-Length on HEAD; the GET above already
    // verified the actual bytes. Assert it when present.
    const headLength = head.headers.get('content-length');
    if (headLength !== null) assert.equal(headLength, String(Buffer.byteLength(content)));
  });

  await check('invalid range returns 416', async () => {
    const response = await api(`/download/${keyPath(key)}`, { headers: { Range: 'bytes=9999-10000' } });
    assert.equal(response.status, 416);
  });

  await check('share link is created with expiry and opens in public mode', async () => {
    const response = await api('/api/share', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ key, expiresInHours: 24 }),
    });
    const data = await response.json();
    assert.equal(response.status, 200, JSON.stringify(data));
    assert.equal(data.ok, true);
    shareUrl = data.shareUrl;
    assert.match(shareUrl, /\/s\/library\//);
    const page = await fetch(shareUrl);
    assert.equal(page.status, 200);
    const html = await page.text();
    assert.match(html, /Sharing/);
    assert.match(html, new RegExp(name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
    assert.match(page.headers.get('content-security-policy') || '', /frame-ancestors 'none'/);
    assert.match(page.headers.get('content-security-policy') || '', /'wasm-unsafe-eval'/);
    assert.equal(page.headers.get('referrer-policy'), 'no-referrer');
  });

  await check('tampered share token is rejected', async () => {
    const url = new URL(shareUrl);
    const parts = url.pathname.split('/');
    parts[parts.length - 1] = parts[parts.length - 1].slice(0, -2) + 'xx';
    const response = await fetch(`${url.origin}${parts.join('/')}`);
    assert.equal(response.status, 403);
  });

  await check('share preview URL with token works', async () => {
    const url = new URL(shareUrl);
    const token = decodeURIComponent(url.pathname.split('/').pop());
    const response = await fetch(`${BASE}/preview/${keyPath(key)}?share=${encodeURIComponent(token)}`);
    assert.equal(response.status, 200);
    assert.equal(await response.text(), content);
  });

  await check('non-previewable binary is 415 on preview but downloadable', async () => {
    const response = await api('/api/upload?name=test.bin', {
      method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: new Uint8Array([0, 1, 2, 3, 4]),
    });
    const data = await response.json();
    assert.equal(response.status, 200, JSON.stringify(data));
    const binKey = data.file.key;
    const preview = await api(`/preview/${keyPath(binKey)}`);
    assert.equal(preview.status, 415);
    const download = await api(`/download/${keyPath(binKey)}`);
    assert.equal(download.status, 200);
    assert.equal((await download.arrayBuffer()).byteLength, 5);
    const del = await api(`/api/files/${encodeURIComponent(binKey)}`, { method: 'DELETE' });
    assert.equal(del.status, 200);
  });

  await check('multipart upload completes a file', async () => {
    const payload = 'Sharing multipart smoke test\n';
    const bytes = Buffer.byteLength(payload);
    const name = `分片测试-${Date.now()}.txt`;
    const startResponse = await api('/api/upload/multipart/start', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, size: bytes, type: 'text/plain' }),
    });
    const started = await startResponse.json();
    assert.equal(startResponse.status, 200, JSON.stringify(started));
    assert.equal(started.ok, true);
    assert.equal(started.partSize, 32 * 1024 * 1024);
    const partResponse = await api(`/api/upload/multipart/part?key=${encodeURIComponent(started.key)}&uploadId=${encodeURIComponent(started.uploadId)}&partNumber=1`, {
      method: 'PUT', headers: { 'Content-Type': 'application/octet-stream' }, body: payload,
    });
    const part = await partResponse.json();
    assert.equal(partResponse.status, 200, JSON.stringify(part));
    assert.ok(part.part && part.part.etag, 'missing part etag');
    const completeResponse = await api('/api/upload/multipart/complete', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ key: started.key, uploadId: started.uploadId, parts: [part.part] }),
    });
    const completed = await completeResponse.json();
    assert.equal(completeResponse.status, 200, JSON.stringify(completed));
    assert.equal(completed.file.size, bytes);
    assert.equal(completed.file.name, name);
    const list = await (await api('/api/files')).json();
    assert.ok(list.files.some((item) => item.key === started.key), 'multipart file missing from list');
    const del = await api(`/api/files/${encodeURIComponent(started.key)}`, { method: 'DELETE' });
    assert.equal(del.status, 200);
  });

  await check('upload limit rejects files over 10 GB', async () => {
    const response = await api('/api/upload/multipart/start', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'over-limit.bin', size: 10240 * 1024 * 1024 + 1 }),
    });
    assert.equal(response.status, 413);
    const data = await response.json();
    assert.match(data.message, /10 GB/);
  });

  await check('path traversal and malformed keys are rejected', async () => {
    const response = await api(`/download/${encodeURIComponent('library/../secrets.txt')}`);
    assert.equal(response.status, 400);
    const response2 = await api('/api/files/..%2F..%2Fetc', { method: 'DELETE' });
    assert.equal(response2.status, 400);
  });

  await check('delete removes file, list entry and old share link', async () => {
    const del = await api(`/api/files/${encodeURIComponent(key)}`, { method: 'DELETE' });
    assert.equal(del.status, 200);
    const data = await (await api('/api/files')).json();
    assert.equal(data.files.some((item) => item.key === key), false);
    const page = await fetch(shareUrl);
    assert.equal(page.status, 404);
  });

  await check('logout clears the session', async () => {
    const response = await api('/api/logout', { method: 'POST' });
    assert.equal(response.status, 200);
    const setCookie = response.headers.get('set-cookie') || '';
    assert.match(setCookie, /Max-Age=0/);
    cookie = '';
    const data = await (await api('/api/session')).json();
    assert.equal(data.admin, false);
  });

  await check('retired notes URLs redirect to the cloud drive', async () => {
    for (const [path, expected] of [['/notes/why-sharing/', '/#library'], ['/notes', '/#library'], ['/feed.xml', '/']]) {
      const response = await fetch(`${BASE}${path}`, { redirect: 'manual' });
      assert.equal(response.status, 301, `${path} -> ${response.status}`);
      const location = new URL(response.headers.get('location') || '', BASE);
      assert.equal(`${location.pathname}${location.hash}`, expected, `${path} redirected to ${location.pathname}${location.hash}`);
    }
  });

  await check('static pages and assets are served with security headers', async () => {
    for (const [path, expected] of [
      ['/', 'text/html'],
      ['/robots.txt', 'text/plain'],
      ['/assets/styles.css', 'text/css'],
      ['/assets/app.js', 'text/javascript'],
      ['/assets/styles.min.css', 'text/css'],
      ['/assets/app.min.js', 'text/javascript'],
      ['/assets/preview.min.js', 'text/javascript'],
      ['/assets/share.min.js', 'text/javascript'],
      ['/assets/covers.min.js', 'text/javascript'],
      ['/assets/icons.svg', 'image/svg+xml'],
      ['/assets/logo-mark.svg', 'image/svg+xml'],
      ['/assets/og.jpg', 'image/jpeg'],
      ['/assets/favicon.svg', 'image/svg+xml'],
      ['/assets/apple-touch-icon.png', 'image/png'],
      ['/missing-page', 'text/html'],
    ]) {
      const response = await fetch(`${BASE}${path}`);
      assert.equal(response.status, path === '/missing-page' ? 404 : 200, `${path} -> ${response.status}`);
      assert.ok((response.headers.get('content-type') || '').toLowerCase().includes(expected), `${path} content-type was ${response.headers.get('content-type')}`);
    }
    const home = await fetch(`${BASE}/`);
    assert.match(home.headers.get('content-security-policy') || '', /script-src 'self'/);
    assert.match(home.headers.get('content-security-policy') || '', /'wasm-unsafe-eval'/);
    assert.match(home.headers.get('content-security-policy') || '', /frame-ancestors 'none'/);
    assert.equal(home.headers.get('x-frame-options'), 'DENY');
    const html = await home.text();
    assert.ok(!html.includes('手记'), 'homepage should not mention the retired notes section');
    assert.ok(!html.includes('notes-grid'), 'homepage should not contain note cards');
  });

  const failed = results.filter((item) => !item.ok);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed.`);
  if (failed.length) {
    for (const item of failed) console.error(`FAILED: ${item.name} -> ${item.error?.message}`);
    process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
