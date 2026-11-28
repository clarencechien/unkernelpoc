import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, truncate, writeFile as hostWrite } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  bundledBoot,
  bundledKernelUrl,
  createImageFromKwsparse,
  createKernel,
  nodeFs,
} from 'unkernel/node';
import { compileKernel } from '../public/kernel.js';
import { installDev } from '../public/devtools.js';
import { exec, initialFiles, readText, root, seed, writeFile } from '../public/guest.js';

test(
  'install the browser toolpack, build and serve a site, commit it, reboot and read it again',
  { timeout: 420000 },
  async () => {
    const dir = await mkdtemp(join(tmpdir(), 'unlinux-test-')),
      disk = join(dir, 'data.img');
    let vm;
    const compiled = await compileKernel(
      new Response(await readFile('dist/vendor/unkernel.wasm.gz')),
    );
    const start = () =>
      createKernel({
        distro: '.cache/alpine.erofs',
        kernel: compiled,
        worker: true,
        memoryMiB: 512,
        disks: [{ kind: 'file', path: disk }],
      });
    try {
      const module = await WebAssembly.compile(await readFile(bundledKernelUrl));
      await createImageFromKwsparse(disk, bundledBoot(module).datadisk);
      await truncate(disk, 8 * 1024 ** 3);
      vm = await start();
      await installDev(
        vm,
        () => {},
        async (name) => new Response(await readFile('dist/packs/' + name)),
      );
      const files = Object.fromEntries(
        await Promise.all(
          initialFiles.map(async (name) => [name, await readFile('public/seed/' + name, 'utf8')]),
        ),
      );
      await seed(vm, files);
      const run = (prog, args) => exec(vm, prog, args, { cwd: root });
      assert.equal((await run('node', ['-p', '6*7'])).trim(), '42');
      assert.match(await run('gh', ['--version']), /2\.83\.2/);
      await writeFile(vm, 'index.html', '<!doctype html><h1>網站已更新</h1>');
      await run('git', ['init', '-q']);
      await run('git', ['add', '.']);
      await run('git', [
        '-c',
        'user.name=Test',
        '-c',
        'user.email=test@example.org',
        'commit',
        '-qm',
        'Create site',
      ]);
      const server = await vm.spawn('npm', ['run', 'dev'], { cwd: root, pty: false });
      let transcript = '';
      const consume = (stream) =>
        stream
          .pipeTo(
            new WritableStream({
              write(bytes) {
                transcript += new TextDecoder().decode(bytes);
              },
            }),
          )
          .catch(() => {});
      consume(server.stdout);
      consume(server.stderr);
      let result;
      for (let i = 0; i < 600; i++) {
        try {
          result = await vm.fetch('http://localhost:3000/');
          break;
        } catch {
          await new Promise((r) => setTimeout(r, 200));
        }
      }
      assert.equal(result?.status, 200, transcript);
      assert.match(await result.text(), /網站已更新/);
      const hostDir = join(dir, 'mounted-project');
      await mkdir(hostDir);
      const mount = await vm.mount('/mnt/project', nodeFs(hostDir));
      await hostWrite(join(hostDir, 'input.txt'), 'written outside Linux');
      assert.equal(await exec(vm, 'cat', ['/mnt/project/input.txt']), 'written outside Linux');
      await exec(
        vm,
        'node',
        ['-e', "require('node:fs').writeFileSync('output.txt','created by Node')"],
        { cwd: '/mnt/project' },
      );
      assert.equal(await readFile(join(hostDir, 'output.txt'), 'utf8'), 'created by Node');
      await mount.unmount();
      await run('sync', []);
      await vm.stop();
      vm = await start();
      assert.match(await readText(vm, 'index.html'), /網站已更新/);
      assert.equal(
        (await exec(vm, 'git', ['log', '-1', '--format=%s'], { cwd: root })).trim(),
        'Create site',
      );
    } finally {
      if (vm) await vm.stop();
      await rm(dir, { recursive: true, force: true });
    }
  },
);
