import { gzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { chmod, cp, mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
process.chdir(fileURLToPath(new URL('..', import.meta.url)));
const version = JSON.parse(await readFile('node_modules/unkernel/package.json')).version;
const hashes = {
  alpine: '2b4d5ce3a4eaec57d772bce26d15647b1fd9fd48d52eeb2563b3a1bd66735115',
};
await mkdir('.cache', { recursive: true });
await rm('dist', { recursive: true, force: true });
await mkdir('dist/vendor/_chunks', { recursive: true });
await cp('public', 'dist', { recursive: true });
for (const [name, expected] of Object.entries(hashes)) {
  const file = name + '.erofs';
  const cache = '.cache/' + file;
  async function valid(path) {
    try {
      return (
        createHash('sha256')
          .update(await readFile(path))
          .digest('hex') === expected
      );
    } catch {
      return false;
    }
  }
  if (!(await valid(cache))) {
    const tmp = cache + '.download';
    execFileSync(
      'curl',
      [
        '--fail',
        '--location',
        '--silent',
        '--show-error',
        '--retry',
        '3',
        '-o',
        tmp,
        'https://github.com/pithings/unkernel/releases/download/v' + version + '/' + file,
      ],
      { stdio: 'inherit' },
    );
    if (!(await valid(tmp))) {
      await rm(tmp);
      throw Error(file + ' checksum mismatch');
    }
    await rename(tmp, cache);
  }
  await cp(cache, 'dist/vendor/' + file);
}
for (const asset of ['web.mjs', '_chunks/core.mjs']) {
  await cp('node_modules/unkernel/dist/' + asset, 'dist/vendor/' + asset);
}
await writeFile(
  'dist/vendor/unkernel.wasm.gz',
  gzipSync(await readFile('node_modules/unkernel/dist/unkernel.wasm'), { level: 9 }),
);
for (const file of ['LICENSE', 'LICENSE-MIT', 'THIRD-PARTY.md']) {
  await cp('node_modules/unkernel/' + file, 'dist/vendor/' + file);
}
for (const [from, to] of [
  ['xterm/lib/xterm.mjs', 'xterm.mjs'],
  ['addon-fit/lib/addon-fit.mjs', 'fit.mjs'],
  ['xterm/css/xterm.css', 'xterm.css'],
  ['xterm/LICENSE', 'XTERM-LICENSE'],
  ['addon-fit/LICENSE', 'FIT-LICENSE'],
])
  await cp('node_modules/@xterm/' + from, 'dist/vendor/' + to);
await cp('node_modules/markdown-it/dist/markdown-it.min.js', 'dist/vendor/markdown-it.min.js');
await cp('node_modules/markdown-it/LICENSE', 'dist/vendor/MARKDOWN-IT-LICENSE');
// Keep every deployable file below GitHub's browser-upload limit.
const manifestPath = 'dist/packs/devtools.json';
const { file, ...manifest } = JSON.parse(await readFile(manifestPath, 'utf8'));
const bundle = await readFile('dist/packs/' + file);
if (
  bundle.length !== manifest.bytes ||
  createHash('sha256').update(bundle).digest('hex') !== manifest.sha256
) {
  throw Error('Development tool pack checksum mismatch');
}
const parts = [],
  partSize = 16 * 1024 ** 2;
for (let offset = 0; offset < bundle.length; offset += partSize) {
  const name = 'devtools-' + manifest.sha256.slice(0, 10) + '-' + parts.length + '.bin';
  await writeFile('dist/packs/' + name, bundle.subarray(offset, offset + partSize));
  parts.push(name);
}
await writeFile(manifestPath, JSON.stringify({ ...manifest, parts }, null, 2));
await rm('dist/packs/' + file);
await writeFile('dist/.nojekyll', '');
// Pages artifacts must be readable regardless of the build machine's umask.
async function permissions(dir) {
  await chmod(dir, 0o755);
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = dir + '/' + entry.name;
    if (entry.isDirectory()) await permissions(path);
    else await chmod(path, 0o644);
  }
}
await permissions('dist');
console.log('GitHub Pages files built in dist/');
