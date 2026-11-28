// Rebuild the optional Alpine loader for Google's glibc ARM64 binary.
// The Debian image is used only to rebuild this optional helper.
import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { chmod, mkdtemp, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { createKernel, nodeFs } from 'unkernel/node';

const run = promisify(execFile);
const repo = fileURLToPath(new URL('../', import.meta.url));
const distro = join(repo, '.cache/debian.erofs');
await mkdir(join(repo, '.cache'), { recursive: true });
try {
  await readFile(distro, { flag: 'r' });
} catch (e) {
  if (e.code !== 'ENOENT') throw e;
  await run('curl', [
    '--fail',
    '--location',
    '--silent',
    '--show-error',
    '--retry',
    '3',
    '-o',
    distro + '.download',
    'https://github.com/pithings/unkernel/releases/download/v0.2.0-261127-3b71fa5/debian.erofs',
  ]);
  await rename(distro + '.download', distro);
}
const digest = createHash('sha256')
  .update(await readFile(distro))
  .digest('hex');
if (digest !== '18e863fd85a63b26f1b017ad76f560f169e8dde74619f0378f72bfaae22db30d') {
  throw Error('Expected the pinned unkernel Debian 13.7 ARM64 image.');
}
const output = join(repo, 'public/packs/agy-glibc.tar.gz');
const temp = await mkdtemp(join(tmpdir(), 'unlinux-glibc-'));
try {
  const payload = join(temp, 'payload');
  await mkdir(payload);
  const libs = [
    'ld-linux-aarch64.so.1',
    'libc.so.6',
    'libdl.so.2',
    'libm.so.6',
    'libpthread.so.0',
    'libresolv.so.2',
    'librt.so.1',
  ];
  const licenses = ['GPL-2', 'GPL-3', 'LGPL-2', 'LGPL-2.1', 'LGPL-3'];
  const vm = await createKernel({ distro, memoryMiB: 256, mounts: { '/out': nodeFs(payload) } });
  try {
    const { stderr, exitCode } = await vm.exec('sh', [
      '-ec',
      [
        'for f do cp -L "/lib/aarch64-linux-gnu/$f" /out/; done',
        'cp /usr/share/doc/libc6/copyright /out/COPYRIGHT',
        ...licenses.map((name) => `cp /usr/share/common-licenses/${name} /out/${name}`),
      ].join('\n'),
      'copy',
      ...libs,
    ]);
    if (exitCode !== 0) throw Error(stderr);
  } finally {
    await vm.stop();
  }
  await writeFile(
    join(payload, 'SOURCE'),
    [
      'Unmodified GNU C Library binaries from Debian libc6:arm64 2.41-12+deb13u4.',
      'https://sources.debian.org/src/glibc/2.41-12%2Bdeb13u4/',
      'https://snapshot.debian.org/package/glibc/2.41-12%2Bdeb13u4/',
      '',
    ].join('\n'),
  );
  const entries = [...libs, ...licenses, 'COPYRIGHT', 'SOURCE'].sort();
  for (const name of entries) {
    await chmod(join(payload, name), name === 'ld-linux-aarch64.so.1' ? 0o755 : 0o644);
  }
  // Fixed metadata for byte-identical output across rebuilds (GNU tar).
  await mkdir(join(repo, 'public/packs'), { recursive: true });
  const archive = join(temp, 'glibc.tar.gz');
  await run('tar', [
    '--format=ustar',
    '--mtime=@0',
    '--owner=0',
    '--group=0',
    '--numeric-owner',
    '-czf',
    archive,
    '-C',
    payload,
    ...entries,
  ]);
  // Stage next to the final path so rename is atomic across filesystem mounts.
  await writeFile(output + '.new', await readFile(archive));
  await chmod(output + '.new', 0o644);
  await rename(output + '.new', output);
  console.log(
    createHash('sha256')
      .update(await readFile(output))
      .digest('hex'),
    output,
  );
} finally {
  await rm(temp, { recursive: true, force: true });
}
