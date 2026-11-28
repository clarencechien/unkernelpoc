// Smoke test a running Compose deployment. Credentials are supplied by the operator.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { chromium } from 'playwright-core';

const origin = new URL(process.env.STUDIO_URL || 'https://localhost').origin;
const username = process.env.WORKSPACE_USER || 'developer';
const password = process.env.WORKSPACE_TEST_PASSWORD;
if (!password) throw Error('Set WORKSPACE_TEST_PASSWORD for the test account.');
const browser = await chromium.launch({
  executablePath: process.env.CHROME_BIN || '/usr/bin/chromium',
});
try {
  const context = await browser.newContext({
    httpCredentials: { username, password, origin },
    ignoreHTTPSErrors: new URL(origin).hostname === 'localhost',
  });
  const page = await context.newPage();
  page.setDefaultTimeout(120000);
  await page.goto(origin);
  await page.getByText('執行中', { exact: true }).waitFor();
  const notebook = await context.newPage();
  const notebookLink = page.getByRole('link', { name: '研究筆記' });
  const response = await notebook.goto(new URL(await notebookLink.getAttribute('href'), origin).href);
  assert.equal(response.status(), 200);
  await notebook.getByRole('heading', { name: '下達 VPS 研究指令' }).waitFor();
  await notebook.close();
  await page.locator('#settings').click();
  const relay = await page.locator('#wisp').inputValue();
  assert.equal(relay, origin.replace('https:', 'wss:') + '/wisp/');
  await page.locator('#dialog .close').click();

  // A v1 server greets the browser with a CONTINUE frame for stream zero.
  const greeting = await page.evaluate(
    (url) =>
      new Promise((resolve, reject) => {
        const ws = new WebSocket(url);
        const timer = setTimeout(() => {
          ws.close();
          reject(Error('Wisp greeting timed out'));
        }, 10000);
        ws.binaryType = 'arraybuffer';
        ws.onmessage = ({ data }) => {
          clearTimeout(timer);
          ws.close();
          resolve(Array.from(new Uint8Array(data)));
        };
        ws.onerror = () => {
          clearTimeout(timer);
          reject(Error('Wisp WebSocket handshake failed'));
        };
      }),
    relay,
  );
  assert.deepEqual(greeting.slice(0, 5), [3, 0, 0, 0, 0]);
  assert.equal(greeting.length, 9);
  console.log('Browser Linux booted and authenticated same-origin Wisp v1 handshake passed.');

  await page.locator('[data-tool="node"]').click();
  await page.locator('#toolStart').click();
  await page.locator('#dialog').waitFor({ state: 'hidden', timeout: 300000 });
  const registry = new URL(process.env.TEST_NPM_REGISTRY || 'https://registry.npmjs.org/');
  if (!['http:', 'https:'].includes(registry.protocol))
    throw Error('Expected an HTTP(S) registry.');
  const quotedUrl = "'" + registry.href.replaceAll("'", "'\\''") + "'";
  const report = 'selfhost-' + randomUUID() + '.txt';
  const command =
    'npm ping --fetch-retries=0 --fetch-timeout=20000 --registry=' +
    quotedUrl +
    ' >/tmp/' +
    report +
    ' 2>&1; echo "exit=$?" >>/tmp/' +
    report +
    '; mv /tmp/' +
    report +
    ' ' +
    report;
  const tty = page.locator('.tty:not([hidden]) textarea');
  await tty.focus();
  await tty.evaluate((el, text) => {
    const clipboardData = new DataTransfer();
    clipboardData.setData('text/plain', text);
    el.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, clipboardData }));
  }, command);
  await tty.press('Enter');
  const file = page.locator('[data-path="' + report + '"]');
  for (let n = 0; n < 40 && !(await file.count()); n++) {
    await page.waitForTimeout(1000);
    await page.locator('#refreshFiles').click();
  }
  await file.click({ timeout: 5000 });
  await page.waitForFunction(
    (name) => document.querySelector('#fileName').textContent === name,
    report,
  );
  const result = await page.locator('#editor').inputValue();
  assert.match(result, /PONG/i);
  assert.match(result, /exit=0/);
  console.log('Guest npm ping returned PONG through Wisp.');
} finally {
  await browser.close();
}
