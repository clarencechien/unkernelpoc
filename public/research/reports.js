const repo = 'clarencechien/unkernelpoc';
const raw = 'https://raw.githubusercontent.com/' + repo + '/research-data/';
const sources = 'https://github.com/' + repo + '/blob/research-data/reports/';
const directory = 'https://github.com/' + repo + '/tree/research-data/reports';
const validId = /^run-\d+-\d+$/;
const archive = document.querySelector('#archive');
const report = document.querySelector('#report');
const statusLine = document.querySelector('#status');
const source = document.querySelector('#source');
const formatDate = new Intl.DateTimeFormat('zh-TW', {
  timeZone: 'Asia/Taipei', dateStyle: 'short', timeStyle: 'short',
});
let entries = [];
let request;
let indexError = false;

async function get(path, signal) {
  const response = await fetch(raw + path, { signal });
  if (!response.ok) throw Error('GitHub HTTP ' + response.status);
  return response;
}
function notice(text, fallback) {
  statusLine.textContent = text;
  if (fallback) {
    const link = document.createElement('a');
    link.href = directory;
    link.textContent = '在 GitHub 查看報告目錄';
    statusLine.append(' ', link);
  }
  statusLine.hidden = !text;
}
async function show() {
  request?.abort();
  request = new AbortController();
  const signal = request.signal;
  const id = location.hash.slice(1) || entries[0]?.id;
  source.hidden = true;
  report.replaceChildren();
  for (const link of archive.querySelectorAll('a')) {
    if (link.hash === '#' + id) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
  if (!id || !validId.test(id)) {
    notice(id ? '這個報告連結無效。' : indexError ? '無法取得報告索引。' : '目前沒有實驗報告。', true);
    return;
  }
  notice('正在讀取報告…');
  try {
    const markdown = await (await get('reports/' + id + '.md', signal)).text();
    if (signal.aborted) return;
    const md = window.markdownit({ html: false, linkify: false });
    report.innerHTML = md.render(markdown.replace(/^<!-- next: (?:metadata|files) (?:8|32|64) -->$/gm, ''));
    for (const link of report.querySelectorAll('a')) {
      if (!link.href.startsWith(sources)) continue;
      const file = link.href.slice(sources.length);
      if (/^run-\d+-\d+\.md$/.test(file)) link.href = '#' + file.slice(0, -3);
    }
    source.querySelector('a').href = sources + id + '.md';
    source.hidden = false;
    document.title = (report.querySelector('h1')?.textContent || '實驗報告') + ' · unlinux';
    notice(indexError ? '報告索引暫時無法讀取。' : '', indexError);
  } catch {
    if (!signal.aborted) notice('無法讀取這份報告。', true);
  }
}
async function start() {
  try {
    entries = (await (await get('report-index.json')).json()).filter(entry => validId.test(entry.id));
    for (const { id, title, date } of entries) {
      const item = document.createElement('li');
      const link = document.createElement('a');
      const time = document.createElement('small');
      const timestamp = Date.parse(date);
      time.textContent = Number.isNaN(timestamp) ? id : formatDate.format(timestamp) + ' 台北';
      link.href = '#' + id;
      link.append(title, time);
      item.append(link);
      archive.append(item);
    }
  } catch {
    indexError = true;
  }
  window.addEventListener('hashchange', show);
  await show();
}
start();
