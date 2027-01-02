// Build step: produce compact, deployable copies of the hand-written assets.
// The readable sources stay next to them; templates load the .min files.
import fs from 'node:fs';
import path from 'node:path';
import { transform } from 'esbuild';

const dir = path.resolve('public/assets');
const jobs = [
  ['styles.css', 'styles.min.css', 'css'],
  ['app.js', 'app.min.js', 'js'],
  ['preview.js', 'preview.min.js', 'js'],
  ['share.js', 'share.min.js', 'js'],
  ['covers.js', 'covers.min.js', 'js'],
];

for (const [input, output, loader] of jobs) {
  const source = fs.readFileSync(path.join(dir, input), 'utf8');
  const result = await transform(source, {
    loader,
    minify: true,
    target: 'es2022',
    charset: 'utf8',
    legalComments: 'none',
  });
  const code = result.code.endsWith('\n') ? result.code : `${result.code}\n`;
  fs.writeFileSync(path.join(dir, output), code);
  console.log(`[minify] ${input} -> ${output} (${Buffer.byteLength(source)} -> ${Buffer.byteLength(code)} bytes)`);
}
