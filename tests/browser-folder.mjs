// Run against a locally served build with a fresh Chromium profile.
import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';

const browser = await chromium.launch({
  executablePath: process.env.CHROME_BIN || '/usr/bin/chromium',
  headless: true,
});
const page = await browser.newPage({ viewport: { width: 1240, height: 850 } });
page.setDefaultTimeout(120000);
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
try {
  // Test the native DirectoryHandle API with OPFS; the operating system's chooser is manual.
  await page.addInitScript(() => {
    window.showDirectoryPicker = async (options) => {
      if (options.mode !== 'readwrite') throw Error('Expected a writable directory');
      const storage = await navigator.storage.getDirectory();
      return (window.testFolder = await storage.getDirectoryHandle('field-notes', {
        create: true,
      }));
    };
  });
  const readHost = (name) =>
    page.evaluate(async (n) => {
      const h = await window.testFolder.getFileHandle(n);
      return (await h.getFile()).text();
    }, name);
  await page.goto(process.env.STUDIO_URL || 'http://localhost:5173/');
  await page.locator('#folder').click();
  await page.getByText('關閉本機資料夾', { exact: true }).waitFor();
  await page.waitForFunction(() => !document.querySelector('.studio').inert);
  assert.equal(await page.locator('#projectName').textContent(), 'field-notes');
  const editor = page.locator('#editor');
  for (const name of ['index.html', 'style.css', 'app.js', 'server.cjs']) {
    await page.locator('#newFile').click();
    await page.locator('#filename').fill(name);
    await page.locator('#create').click();
    await page.locator('#dialog').waitFor({ state: 'hidden' });
    const source = await readFile(new URL('../public/demo/' + name, import.meta.url), 'utf8');
    await editor.fill(source);
    await page.locator('#save').click();
    await page.waitForFunction(() => document.getElementById('save').disabled);
    assert.equal(await readHost(name), source);
  }
  await page.evaluate(async () => {
    const h = await window.testFolder.getFileHandle('server.cjs');
    const original = await (await h.getFile()).text();
    const stream = await h.createWritable();
    await stream.write(original + '\n// edited externally\n');
    await stream.close();
  });
  await page.locator('#refreshFiles').click();
  await page.waitForFunction(() =>
    document.getElementById('editor').value.includes('// edited externally'),
  );
  console.log('Editor writes and external edits verified');
  const frame = page.frameLocator('#preview');
  await page.locator('#run').click();
  await frame.getByRole('heading', { name: '雨後北海岸' }).waitFor();
  assert.equal(await page.locator('#address').textContent(), 'localhost:8001');

  await page.locator('[data-tool="node"]').click();
  await page.locator('#toolStart').click();
  await page.locator('#dialog').waitFor({ state: 'hidden', timeout: 300000 });
  const tty = page.locator('.tty:not([hidden]) textarea');
  await tty.focus();
  await tty.evaluate((el) => {
    const clipboardData = new DataTransfer();
    clipboardData.setData(
      'text/plain',
      "pwd > cwd.txt && node -p 'process.version' > version.txt && mv version.txt node.txt && node server.cjs > startup.log 2>&1",
    );
    el.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, clipboardData }));
  });
  await tty.press('Enter');
  let startup = '';
  for (let n = 0; n < 120 && !startup; n++) {
    await delay(500);
    startup = await readHost('startup.log').catch(() => '');
  }
  assert.match(startup, /http:\/\/localhost:3000/);
  assert.equal((await readHost('cwd.txt')).trim(), '/mnt/project');
  assert.match(await readHost('node.txt'), /^v24\./);
  console.log('Shell writes, rename, Node and HTTP server verified');

  await page.locator('#portButton').click();
  await page.locator('#port').fill('3000');
  await page.locator('#openPort').click();
  await page.locator('#dialog').waitFor({ state: 'hidden' });
  assert.equal(await frame.locator('li').count(), 5);
  for (const name of ['午後大稻埕', '清晨阿里山', '雨後北海岸']) {
    await frame.locator('#next').click();
    await frame.getByRole('heading', { name }).waitFor();
  }
  if (process.env.SCREENSHOT_PATH) await page.screenshot({ path: process.env.SCREENSHOT_PATH });
  page.on('dialog', (dialog) => dialog.accept());
  await page.locator('#folder').click();
  await page.getByRole('button', { name: '開啟本機資料夾' }).waitFor();
  assert.equal(await page.locator('#projectName').textContent(), 'my-site');
  assert.deepEqual(errors, []);
  console.log('Node preview, all three palettes and return to built-in project verified');
} catch (e) {
  console.error(await page.locator('#footStatus,#state,#dialogResult,#toast').allTextContents());
  throw e;
} finally {
  await browser.close();
}
