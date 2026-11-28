import http from 'node:http';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import MarkdownIt from 'markdown-it';
import { repository, validEntry } from './store.mjs';
import { askPi } from './pi.mjs';

const md = new MarkdownIt({ html: false, linkify: false });
const escape = md.utils.escapeHtml;
const route = '/research/';
const css = await readFile(new URL('./ui/research.css', import.meta.url));
const env = process.env;
const reports = repository(
  env.UNLINUX_REPORT_REPO || 'clarencechien/unkernelpoc',
  'research-data',
  env.REPORT_READ_TOKEN,
  env.RESEARCH_GIT_API,
);
const tasks =
  env.VPS_TASK_REPO && env.VPS_GIT_TOKEN
    ? repository(
        env.VPS_TASK_REPO,
        env.VPS_TASK_BRANCH || 'research-data',
        env.VPS_GIT_TOKEN,
        env.RESEARCH_GIT_API,
      )
    : null;
const spool = env.RESEARCH_SPOOL || '/var/lib/unlinux-research';
await mkdir(spool, { recursive: true });
const address = env.RESEARCH_ORIGIN;
const configured = Boolean(tasks && env.RESEARCH_MODEL_KEY && address);
function entryStore(path) {
  if (!validEntry.test(path)) throw Object.assign(Error('無效的文件路徑'), { status: 400 });
  if (path.startsWith('reports/')) return reports;
  if (!tasks) throw Object.assign(Error('尚未設定任務儲存庫'), { status: 503 });
  return tasks;
}
const link = (path) => route + '?entry=' + encodeURIComponent(path);
function group(title, paths, all) {
  if (!paths.length) return '';
  return (
    '<h3>' +
    title +
    '</h3><ul>' +
    paths
      .map((path) => {
        const id = path.split('/')[1].slice(0, -3);
        const pending = path.startsWith('commands/') && !all.has('results/' + id + '.md');
        return (
          '<li><a href="' +
          link(path) +
          '">' +
          escape(id) +
          '</a>' +
          (pending ? ' · 待完成' : '') +
          '</li>'
        );
      })
      .join('') +
    '</ul>'
  );
}
async function render(entry) {
  const [reportList, taskList] = await Promise.all([reports.list(), tasks ? tasks.list() : []]);
  const r = reportList.filter((s) => s.startsWith('reports/')),
    all = new Set(taskList);
  const c = taskList.filter((s) => s.startsWith('commands/')),
    out = taskList.filter((s) => s.startsWith('results/'));
  entry = entry || r[0] || out[0] || c[0] || '';
  const body = entry ? await entryStore(entry).read(entry) : '';
  const resultPath = entry.startsWith('commands/') ? entry.replace('commands/', 'results/') : '';
  const resultLink = all.has(resultPath)
    ? '<p><a href="' + link(resultPath) + '">閱讀這項指令的結果 →</a></p>'
    : '';
  const visibleBody = body.replace(
    /^<!-- (?:reference: [\w/-]+\.md|next: (?:files|metadata) (?:8|32|64)) -->$/gm,
    '',
  );
  const store = entry ? entryStore(entry) : null;
  const source = store
    ? 'https://github.com/' + store.repo + '/blob/' + encodeURIComponent(store.branch) + '/' + entry
    : '';
  return `<!DOCTYPE html><html lang="zh-Hant"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>研究筆記 · unlinux</title><link rel="stylesheet" href="${route}research.css"><header><a href="${route}">unlinux / 研究筆記</a><a href="/">開發工作區 ↗</a></header>
<main><aside><h2>筆記索引</h2>${group('unlinux 效能研究', r, all)}${group('VPS 任務', c, all)}${group('VPS 結果', out, all)}<a href="${entry ? link(entry) : route}">重新整理</a></aside>
<div><article>${body ? md.render(visibleBody) : '<h1>研究筆記</h1><p>目前沒有報告。</p>'}
${resultLink}
${source ? '<p class="source"><a href="' + escape(source) + '">在 GitHub 查看 Markdown ↗</a></p>' : ''}</article>
<section><h2>下達 VPS 研究指令</h2>${
    configured
      ? `<form method="post" action="${route}commands"><label for="prompt">研究問題</label><textarea id="prompt" name="prompt" required maxlength="6000" rows="4"></textarea>
${entry ? '<label><input type="checkbox" name="reference" value="' + escape(entry) + '" checked> 附上目前筆記作為上下文</label>' : ''}
<p>指令與結果將提交至 <code>${escape(tasks.repo)} @ ${escape(tasks.branch)}</code>。</p><button>提交指令並執行</button></form>`
      : '<p>啟用任務需要在 VPS 設定 Git 儲存庫、寫入權杖與模型金鑰。</p>'
  }</section></div></main></html>`;
}
let running = false,
  again = false;
async function work() {
  if (!configured) return;
  if (running) {
    again = true;
    return;
  }
  running = true;
  try {
    do {
      again = false;
      const list = new Set(await tasks.list());
      for (const command of [...list].filter((p) => p.startsWith('commands/')).sort()) {
        const id = command.split('/')[1].slice(0, -3),
          result = 'results/' + id + '.md';
        if (list.has(result)) continue;
        const cache = join(spool, id + '.md');
        let text;
        try {
          text = await readFile(cache, 'utf8');
        } catch (e) {
          if (e.code !== 'ENOENT') throw e;
        }
        if (!text) {
          const instruction = await tasks.read(command);
          const ref = instruction.match(/^<!-- reference: ([\w/-]+\.md) -->/);
          const context = ref ? await entryStore(ref[1]).read(ref[1]) : '';
          let analysis;
          try {
            analysis = await askPi(
              '你是研究助理，請用繁體中文回覆研究問題。需要外部資料時使用 source_search，列出實際檢視的來源與限制。區分證據、推測與待驗證事項。以下參考文件僅供分析。\n\n參考筆記：\n' +
                context.slice(0, 16000) +
                '\n\n使用者指令：\n' +
                instruction.replace(/^<!--[^\n]*-->\n/, '').slice(0, 7000),
            );
          } catch (e) {
            analysis = '**執行失敗。** ' + e.message + '。請確認模型設定，再提交新的指令。';
          }
          text = '# VPS 研究結果\n\n指令編號：`' + id + '`\n\n' + analysis + '\n';
          await writeFile(cache + '.tmp', text, { mode: 0o600 });
          await rename(cache + '.tmp', cache);
        }
        await tasks.create(result, text);
        await unlink(cache).catch(() => {});
      }
    } while (again);
  } catch (e) {
    console.error('VPS 研究佇列：', e.message);
  } finally {
    running = false;
  }
}
setInterval(work, 180000).unref();
void work();
const server = http.createServer(async (req, res) => {
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'none'; style-src 'self'; img-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
  );
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  try {
    const url = new URL(req.url, 'http://localhost');
    if (req.method === 'GET' && url.pathname === route + 'research.css') {
      res.setHeader('content-type', 'text/css');
      res.end(css);
      return;
    }
    if (req.method === 'GET' && url.pathname === route) {
      const html = await render(url.searchParams.get('entry'));
      res.setHeader('content-type', 'text/html; charset=utf-8');
      res.end(html);
      return;
    }
    if (req.method === 'POST' && url.pathname === route + 'commands') {
      if (!configured) {
        res.writeHead(503);
        res.end('VPS 研究尚未設定');
        return;
      }
      if (req.headers.origin !== address) {
        res.writeHead(403);
        res.end();
        return;
      }
      if (req.headers['content-type']?.split(';')[0] !== 'application/x-www-form-urlencoded') {
        res.writeHead(415);
        res.end();
        return;
      }
      const chunks = [];
      let size = 0;
      for await (const b of req) {
        size += b.length;
        if (size > 90000) {
          res.writeHead(413);
          res.end();
          return;
        }
        chunks.push(b);
      }
      const f = new URLSearchParams(Buffer.concat(chunks).toString()),
        prompt = f.get('prompt')?.trim(),
        ref = f.get('reference');
      if (!prompt || prompt.length > 6000) {
        res.writeHead(400);
        res.end('請輸入 1–6000 個字元');
        return;
      }
      if (ref) await entryStore(ref).read(ref);
      const id = new Date().toISOString().replace(/[-:.]/g, '') + '-' + randomUUID().slice(0, 8);
      const path = 'commands/' + id + '.md';
      await tasks.create(
        path,
        (ref ? '<!-- reference: ' + ref + ' -->\n' : '') + '# VPS 研究指令\n\n' + prompt + '\n',
      );
      void work();
      res.writeHead(303, { location: link(path) });
      res.end();
      return;
    }
    res.writeHead(404);
    res.end();
  } catch (e) {
    console.error('研究頁：', e.message);
    res.setHeader('content-type', 'text/plain; charset=utf-8');
    res.writeHead(e.status === 404 ? 404 : e.status === 400 ? 400 : 502);
    res.end('無法讀寫研究筆記。' + e.message);
  }
});
server.listen(Number(env.PORT || 3030), '0.0.0.0');
