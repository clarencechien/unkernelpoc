import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { exec, list, readText, root, shell, staticServer } from '../public/guest.js';

async function pooled(count, limit, task) {
  let next = 0;
  async function worker() {
    while (next < count) await task(next++);
  }
  await Promise.all(Array.from({ length: Math.min(limit, count) }, worker));
}

export async function workload(vm, topic) {
  const n = topic.count;
  await exec(vm, 'mkdir', ['-p', root]);
  const name = (i) => 'asset-' + i + '.txt';
  const text = (i) => 'unlinux-' + i + '\n' + 'x'.repeat(4096) + '\n';
  const folder = (i) => 'directory-' + i;
  const expected = Array.from({ length: n }, (_, i) => text(i));
  if (topic.family === 'folders') {
    await shell(
      vm,
      'set -eu; cd "$1"; i=0; while [ "$i" -lt "$2" ]; do d=directory-$i; mkdir -p "$d/sub"; touch "$d/a" "$d/b"; i=$((i+1)); done',
      [root, String(n)],
    );
    return (width) =>
      pooled(n, width, async (i) => {
        const actual = (await list(vm, folder(i)))
          .map((x) => (x.directory ? 'd:' : 'f:') + x.name)
          .sort();
        assert.deepEqual(actual, ['d:sub', 'f:a', 'f:b']);
      });
  }
  for (let i = 0; i < n; i++)
    await shell(vm, 'cat > "$1"', [root + '/' + name(i)], { input: expected[i] });
  if (topic.family === 'preview') {
    await staticServer(vm, () => readFile('public/vendor/httpd.gz'));
    return (width) =>
      pooled(n, width, async (i) => {
        const response = await vm.fetch('http://localhost:8000/' + name(i));
        assert.equal(response.status, 200);
        assert.ok((await response.text()) === expected[i], 'HTTP body mismatch');
      });
  }
  if (topic.family !== 'editor') throw Error('Unsupported topic family');
  return async (width) => {
    for (let start = 0; start < n; start += width) {
      if (width === 1) {
        assert.ok((await readText(vm, name(start))) === expected[start], 'Editor content mismatch');
        continue;
      }
      const files = expected.slice(start, start + width);
      const joined = await exec(
        vm,
        'cat',
        files.map((_, i) => root + '/' + name(start + i)),
      );
      let offset = 0;
      for (const file of files) {
        assert.ok(joined.slice(offset, offset + file.length) === file, 'Batch content mismatch');
        offset += file.length;
      }
      assert.equal(joined.length, offset);
    }
  };
}

export async function compare(run, best, width) {
  async function timed(w) {
    const start = performance.now();
    await run(w);
    return performance.now() - start;
  }
  await run(best);
  await run(width);
  const reference = [],
    candidate = [];
  for (let i = 0; i < 5; i++) {
    if (i % 2) {
      candidate.push(await timed(width));
      reference.push(await timed(best));
    } else {
      reference.push(await timed(best));
      candidate.push(await timed(width));
    }
  }
  const gains = candidate.filter((v, i) => v < reference[i] * 0.95).length;
  const verdict = gains >= 4 ? 'improved' : gains <= 1 ? 'no-gain' : 'uncertain';
  return { samples: { reference, candidate }, verdict };
}
