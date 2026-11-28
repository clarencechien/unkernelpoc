// Local GitHub API fixture writes real commits. A model fixture verifies the Pi request.
import assert from 'node:assert/strict';
import http from 'node:http';
import { execFileSync, spawn } from 'node:child_process';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from 'playwright-core';
import { validEntry } from '../store.mjs';
const dir = await mkdtemp(join(tmpdir(), 'research-ui-test-'));
const git = (args) => execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8' });
git(['init', '-q', '-b', 'research-data']);
git(['config', 'user.email', 'test@example.org']);
git(['config', 'user.name', 'Research test']);
await mkdir(join(dir, 'reports'));
await writeFile(
  join(dir, 'reports/benchmark.md'),
  '# 多檔讀取基準\n\n| 方式 | 時間 |\n| --- | --- |\n| 批次 | 3.89 ms |\n\n<script>document.title="unexpected"</script>',
);
git(['add', '.']);
git(['commit', '-qm', 'seed report']);
const listen = (server) =>
  new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server.address().port)));
let calls = 0;
const fixture = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname === '/v1/chat/completions') {
      assert.equal(req.headers.authorization, 'Bearer model-test');
      let raw = '';
      for await (const b of req) raw += b;
      const o = JSON.parse(raw);
      assert.deepEqual(o.tools.map((t) => t.function.name).sort(), [
        'read_github_document',
        'source_search',
      ]);
      assert.ok(raw.includes('3.89 ms'));
      assert.ok(raw.includes('下一個實驗'));
      calls++;
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      const packet = (delta, finish_reason = null) =>
        'data: ' +
        JSON.stringify({
          id: 'e2e',
          object: 'chat.completion.chunk',
          created: 100,
          model: o.model,
          choices: [{ index: 0, delta, finish_reason }],
        }) +
        '\n\n';
      res.end(
        packet({ role: 'assistant', content: '## 下一步\n\n比較 32 個檔案。' }) +
          packet({}, 'stop') +
          'data: [DONE]\n\n',
      );
      return;
    }
    res.setHeader('content-type', 'application/json');
    if (url.pathname === '/repos/test/notes/git/trees/research-data') {
      res.end(
        JSON.stringify({
          tree: git(['ls-tree', '-r', '--name-only', 'HEAD'])
            .trim()
            .split('\n')
            .map((path) => ({ path, type: 'blob' })),
        }),
      );
      return;
    }
    const path = url.pathname.replace('/repos/test/notes/contents/', '');
    if (!validEntry.test(path)) {
      res.writeHead(404);
      res.end('{}');
      return;
    }
    if (req.method === 'PUT') {
      assert.equal(req.headers.authorization, 'Bearer git-test');
      let raw = '';
      for await (const b of req) raw += b;
      const data = JSON.parse(raw);
      assert.equal(data.branch, 'research-data');
      await mkdir(join(dir, path.split('/')[0]), { recursive: true });
      await writeFile(join(dir, path), Buffer.from(data.content, 'base64'), { flag: 'wx' });
      git(['add', path]);
      git(['commit', '-qm', data.message]);
      res.writeHead(201);
      res.end('{}');
      return;
    }
    const data = await readFile(join(dir, path));
    res.end(
      JSON.stringify({
        type: 'file',
        size: data.length,
        encoding: 'base64',
        content: data.toString('base64'),
      }),
    );
  } catch (e) {
    console.error(e.message);
    res.writeHead(500);
    res.end('{}');
  }
});
let proc, browser;
try {
  const api = 'http://127.0.0.1:' + (await listen(fixture));
  const slot = http.createServer();
  const port = await listen(slot);
  await new Promise((r) => slot.close(r));
  const origin = 'http://127.0.0.1:' + port;
  proc = spawn(process.execPath, [new URL('../portal.mjs', import.meta.url).pathname], {
    env: {
      ...process.env,
      PORT: String(port),
      RESEARCH_ORIGIN: origin,
      UNLINUX_REPORT_REPO: 'test/notes',
      VPS_TASK_REPO: 'test/notes',
      VPS_GIT_TOKEN: 'git-test',
      RESEARCH_MODEL_KEY: 'model-test',
      RESEARCH_MODEL_URL: api + '/v1',
      RESEARCH_GIT_API: api,
      RESEARCH_SPOOL: join(dir, '.spool'),
    },
    stdio: 'inherit',
  });
  const url = origin + '/research/';
  for (let i = 0; i < 50; i++) {
    try {
      if ((await fetch(url)).ok) break;
    } catch {}
    await delay(100);
  }
  assert.equal(
    (
      await fetch(url + 'commands', {
        method: 'POST',
        headers: { origin: 'https://other.example' },
      })
    ).status,
    403,
  );
  browser = await chromium.launch({
    executablePath: process.env.CHROME_BIN || '/usr/bin/chromium',
  });
  const page = await browser.newPage();
  await page.goto(url);
  await page.getByRole('heading', { name: '多檔讀取基準' }).waitFor();
  assert.equal(await page.locator('article td').last().textContent(), '3.89 ms');
  assert.equal(await page.locator('article script').count(), 0);
  await page.getByLabel('研究問題').fill('用上一份量測規劃下一個實驗');
  await page.getByRole('button', { name: '提交指令並執行' }).click();
  await page.getByRole('heading', { name: 'VPS 研究指令', exact: true }).waitFor();
  const result = page.getByRole('link', { name: '閱讀這項指令的結果' });
  for (let i = 0; i < 60 && !(await result.count()); i++) {
    await delay(500);
    await page.reload();
  }
  await result.click();
  await page.getByRole('heading', { name: '下一步', exact: true }).waitFor();
  assert.equal(await page.locator('article').getByText('比較 32 個檔案。').count(), 1);
  assert.equal(calls, 1);
  assert.equal(git(['rev-list', '--count', 'HEAD']).trim(), '3');
  console.log(
    'Verified report HTML, bound reference, CSRF rejection, Pi request, command and result Git commits.',
  );
} finally {
  await browser?.close();
  proc?.kill();
  fixture.closeAllConnections();
  fixture.close();
  await rm(dir, { recursive: true, force: true });
}
