import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createKernel } from 'unkernel/node';
import { root, seed, list, readText, writeFile, exec, staticServer } from '../public/guest.js';
test(
  'Alpine creates, edits and actually serves a website from the same disk',
  { timeout: 90000 },
  async () => {
    const vm = await createKernel({ distro: '.cache/alpine.erofs', worker: true, memoryMiB: 256 });
    try {
      const files = { 'index.html': '<h1>Guest preview</h1>', 'app.js': 'console.log(1)' };
      await seed(vm, files);
      assert.equal(await readText(vm, 'index.html'), files['index.html']);
      await writeFile(vm, "src/it's.js", 'changed', true);
      await assert.rejects(writeFile(vm, "src/it's.js", 'collision', true));
      await writeFile(vm, 'index.html', '<h1>Live edit</h1>');
      await seed(vm, files);
      assert.ok((await list(vm)).find((f) => f.directory && f.name === 'src'));
      await staticServer(vm, () => readFile('public/vendor/httpd.gz'));
      const res = await vm.fetch('http://localhost:8000/');
      assert.equal(await res.text(), '<h1>Live edit</h1>');
      assert.equal((await exec(vm, 'pwd', [], { cwd: root })).trim(), root);
    } finally {
      await vm.stop();
    }
  },
);
