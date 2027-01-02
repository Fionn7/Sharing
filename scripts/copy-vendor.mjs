#!/usr/bin/env node
// Copies the browser builds of the preview libraries into public/assets/vendor.
// Every directory is versioned, so installed assets stay cache-safe across upgrades.
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const modules = join(root, 'node_modules');
const out = join(root, 'public', 'assets', 'vendor');

const packageVersion = (name) => JSON.parse(readFileSync(join(modules, name, 'package.json'), 'utf8')).version;

const jobs = [];
function add(source, target, kind = 'file') {
  jobs.push({ source: join(modules, source), target: join(out, target), kind });
}
function addDir(source, target) {
  jobs.push({ source: join(modules, source), target: join(out, target), kind: 'dir' });
}

const pdfjs = packageVersion('pdfjs-dist');
const docx = packageVersion('docx-preview');
const jszip = packageVersion('jszip');
const xlsx = packageVersion('xlsx');
const pptx = packageVersion('pptx-preview');
const highlight = packageVersion('@highlightjs/cdn-assets');
const html2canvas = packageVersion('html2canvas');

// PDF.js: viewer module, parser worker, render worker and the resources it fetches.
const pdfRoot = `pdfjs/${pdfjs}`;
add('pdfjs-dist/build/pdf.min.mjs', `${pdfRoot}/pdf.min.mjs`);
add('pdfjs-dist/build/pdf.worker.min.mjs', `${pdfRoot}/pdf.worker.min.mjs`);
add('pdfjs-dist/build/pdf.renderer.min.mjs', `${pdfRoot}/pdf.renderer.min.mjs`);
add('pdfjs-dist/cmaps', `${pdfRoot}/cmaps`, 'dir');
add('pdfjs-dist/standard_fonts', `${pdfRoot}/standard_fonts`, 'dir');
add('pdfjs-dist/wasm', `${pdfRoot}/wasm`, 'dir');
add('pdfjs-dist/iccs', `${pdfRoot}/iccs`, 'dir');
add('pdfjs-dist/LICENSE', `${pdfRoot}/LICENSE`);

// Office document renderers. UMD builds read jQuery-free globals (JSZip for docx-preview).
add('jszip/dist/jszip.min.js', `jszip/${jszip}/jszip.min.js`);
add('jszip/LICENSE.markdown', `jszip/${jszip}/LICENSE.markdown`);
add('docx-preview/dist/docx-preview.min.js', `docx-preview/${docx}/docx-preview.min.js`);
add('docx-preview/LICENSE', `docx-preview/${docx}/LICENSE`);
add('xlsx/dist/xlsx.full.min.js', `xlsx/${xlsx}/xlsx.full.min.js`);
add('xlsx/LICENSE', `xlsx/${xlsx}/LICENSE`);
// pptx-preview's ESM build imports tslib, jszip, lodash, uuid and echarts as bare
// modules. Bundle them below so the browser can load one self-hosted module.
add('pptx-preview/package.json', `pptx-preview/${pptx}/package.json`);
add('echarts/LICENSE', `pptx-preview/${pptx}/licenses/echarts.LICENSE`);
add('echarts/NOTICE', `pptx-preview/${pptx}/licenses/echarts.NOTICE`);
add('zrender/LICENSE', `pptx-preview/${pptx}/licenses/zrender.LICENSE`);
add('lodash/LICENSE', `pptx-preview/${pptx}/licenses/lodash.LICENSE`);
add('uuid/LICENSE.md', `pptx-preview/${pptx}/licenses/uuid.LICENSE.md`);
add('tslib/LICENSE.txt', `pptx-preview/${pptx}/licenses/tslib.LICENSE.txt`);
add('tslib/CopyrightNotice.txt', `pptx-preview/${pptx}/licenses/tslib.CopyrightNotice.txt`);

// Syntax highlighting.
add('@highlightjs/cdn-assets/highlight.min.js', `highlight.js/${highlight}/highlight.min.js`);
add('@highlightjs/cdn-assets/LICENSE', `highlight.js/${highlight}/LICENSE`);
add('html2canvas/LICENSE', `html2canvas/${html2canvas}/LICENSE`);

if (!existsSync(modules)) {
  console.error('[vendor] node_modules is missing; run npm install first.');
  process.exit(1);
}

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

let bytes = 0;
let files = 0;
for (const job of jobs) {
  if (!existsSync(job.source)) {
    console.error(`[vendor] missing source: ${job.source}`);
    process.exit(1);
  }
  mkdirSync(dirname(job.target), { recursive: true });
  cpSync(job.source, job.target, { recursive: job.kind === 'dir' });
  if (job.kind === 'file') {
    bytes += statSync(job.target).size;
    files += 1;
  }
}

mkdirSync(join(out, `pptx-preview/${pptx}`), { recursive: true });
await build({
  entryPoints: [join(modules, 'pptx-preview/dist/pptx-preview.es.js')],
  outfile: join(out, `pptx-preview/${pptx}/pptx-preview.bundle.js`),
  bundle: true,
  format: 'esm',
  platform: 'browser',
  target: 'es2022',
  minify: true,
  legalComments: 'eof',
  logLevel: 'silent',
});

mkdirSync(join(out, `html2canvas/${html2canvas}`), { recursive: true });
await build({
  entryPoints: [join(modules, 'html2canvas/dist/html2canvas.esm.js')],
  outfile: join(out, `html2canvas/${html2canvas}/html2canvas.esm.js`),
  bundle: true,
  format: 'esm',
  platform: 'browser',
  target: 'es2022',
  minify: true,
  legalComments: 'eof',
  logLevel: 'silent',
});

console.log(`[vendor] pdfjs ${pdfjs}, docx-preview ${docx}, jszip ${jszip}, xlsx ${xlsx}, pptx-preview ${pptx}, highlight.js ${highlight}, html2canvas ${html2canvas}`);
console.log(`[vendor] copied ${jobs.length} sources (${files} top-level files, ${(bytes / 1024).toFixed(1)} KiB) and bundled pptx-preview + html2canvas -> public/assets/vendor`);
