// node scripts/precompress.mjs <folder or file>…
// Writes a .br and a .gz copy next to every file worth compressing. The web server then sends the smallest copy the browser
// can read (nginx.conf) and never spends time compressing. Used by `npm run build` for dist/ and by scripts/build_3d.sh for
// published models. A copy that would save less than 3% is not written, and an outdated one is removed.
import { readFile, readdir, rm, stat, utimes, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { brotliCompress, constants, gzip } from 'node:zlib';

const kinds = /\.(js|css|html|svg|json|wasm|glb|gltf)$/;
const pack = {
  '.br': (b) => promisify(brotliCompress)(b, { params: { [constants.BROTLI_PARAM_QUALITY]: 11, [constants.BROTLI_PARAM_LGWIN]: 22, [constants.BROTLI_PARAM_SIZE_HINT]: b.length } }),
  '.gz': (b) => promisify(gzip)(b, { level: 9 }),
};

async function files(path) {
  if (!(await stat(path)).isDirectory()) return [path];
  const list = await readdir(path, { withFileTypes: true, recursive: true });
  return list.filter((e) => e.isFile() && kinds.test(e.name)).map((e) => join(e.parentPath, e.name));
}

const all = (await Promise.all(process.argv.slice(2).map(files))).flat();
if (!all.length) { console.error('usage: node scripts/precompress.mjs <folder or file>…'); process.exit(2); }
const sum = { raw: 0, '.br': 0, '.gz': 0 };
await Promise.all(all.map(async (path) => {
  const raw = await readFile(path), { atime, mtime } = await stat(path);
  sum.raw += raw.length;
  await Promise.all(Object.entries(pack).map(async ([end, squeeze]) => {
    const small = raw.length > 1024 ? await squeeze(raw) : raw;
    if (small.length > raw.length * 0.97) { sum[end] += raw.length; await rm(path + end, { force: true }); return; }
    sum[end] += small.length;
    await writeFile(path + end, small, { mode: 0o644 });
    await utimes(path + end, atime, mtime);
  }));
}));
const kb = (n) => `${Math.round(n / 1024)} KB`;
console.log(`precompressed ${all.length} file(s): ${kb(sum.raw)} -> ${kb(sum['.gz'])} gzip, ${kb(sum['.br'])} brotli`);
