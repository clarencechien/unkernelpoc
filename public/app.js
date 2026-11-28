import { $, action, cursor, dialog, icons, paint, syncScroll, toast } from './ui.js';
import {
  cleanPath,
  exec,
  quote,
  initialFiles,
  mountPath,
  useLocalFolder,
  list,
  readText,
  seed,
  shell,
  staticServer,
  writeFile,
} from './guest.js';
import { importRelease, installDev, log, stageAgent, terminal } from './runtime.js';
import { connectPreview } from './bridge.js';
import { compileKernel } from './kernel.js';
import { staticDocument } from './snapshot.js';
import { localFolder } from './local-folder.js';
import { github } from './github.js';
icons();
const base = new URL('.', location.href);
const diskName = 'unlinux-' + base.pathname;
const prefsKey = diskName + '-settings';
let config;
try {
  config = JSON.parse(localStorage.getItem(prefsKey) || '{}');
} catch {
  config = {};
}
const ram = [256, 512, 1024, 2048].includes(config.ram) ? config.ram : 512;
const localRelay = document.querySelector('meta[name="unlinux-local-relay"]')?.content;
const relay = config.relay ?? (localRelay ? 'wss://' + location.host + localRelay : '');
const ed = $('editor');
let vm,
  ready = false,
  current = 'index.html',
  original = '',
  port = 8000,
  previewUrl,
  releaseLock,
  opening = 0;
let mounted = false;
let persistent = false,
  saveQueue = Promise.resolve();
const expanded = new Set(),
  starter = {};
function status(msg, live = false) {
  $('state').lastChild.textContent = msg;
  $('state').classList.toggle('live', live);
  $('led').classList.toggle('live', live);
}
function needVM() {
  if (!ready) throw Error('Linux 尚未就緒，請查看終端機的啟動訊息。');
}
const dirty = () => ed.value !== original;
function mark() {
  const changed = dirty();
  $('dirty').classList.toggle('changed', changed);
  $('save').disabled = !ready || !changed;
}
function type(path) {
  const ext = path.split('.').at(-1);
  return (
    {
      html: ['<>', 'HTML', 'html'],
      css: ['#', 'CSS', 'css'],
      js: ['JS', 'JavaScript', 'js'],
      cjs: ['JS', 'CommonJS', 'js'],
      json: ['{}', 'JSON', 'js'],
    }[ext] || ['·', 'Text', '']
  );
}
function content(file, text) {
  current = file;
  original = text;
  ed.readOnly = !ready || !file;
  ed.value = text;
  ed.scrollTop = ed.scrollLeft = 0;
  const [icon, name, cls] = type(file);
  $('fileIcon').textContent = icon;
  $('fileIcon').className = cls;
  $('fileName').textContent = file;
  $('fileType').textContent = name;
  for (const btn of $('tree').querySelectorAll('button'))
    btn.setAttribute('aria-current', String(btn.dataset.path === file));
  mark();
  paint();
}
function canLeave() {
  return !dirty() || confirm('放棄目前檔案尚未儲存的變更？');
}
async function openFile(file, force = false) {
  if (!force && file === current) return;
  if (!canLeave()) return;
  const ticket = ++opening;
  const text = ready ? await readText(vm, file) : starter[file];
  if (text === undefined || text.includes('\0')) throw Error('此編輯器只支援 UTF-8 文字檔。');
  if (ticket === opening) content(file, text);
}
let treeGeneration = 0;
async function drawTree() {
  const version = ++treeGeneration,
    fragment = document.createDocumentFragment();
  async function visit(dir, depth) {
    let entries = ready ? await list(vm, dir) : initialFiles.map((name) => ({ name }));
    entries.sort(
      (a, b) =>
        Number(!!b.directory) - Number(!!a.directory) ||
        (initialFiles.includes(a.name) ? initialFiles.indexOf(a.name) : 999) -
          (initialFiles.includes(b.name) ? initialFiles.indexOf(b.name) : 999) ||
        a.name.localeCompare(b.name),
    );
    for (const e of entries) {
      const path = dir ? dir + '/' + e.name : e.name;
      const b = document.createElement('button'),
        icon = document.createElement('b');
      b.dataset.path = path;
      b.style.paddingLeft = 20 + depth * 12 + 'px';
      b.title = path;
      const badge = type(path);
      icon.textContent = e.directory ? (expanded.has(path) ? '▾' : '▸') : badge[0];
      icon.className = badge[2];
      b.append(icon, document.createTextNode(e.name));
      b.setAttribute('aria-current', String(!e.directory && path === current));
      b.onclick = async () => {
        try {
          if (e.directory) {
            expanded.has(path) ? expanded.delete(path) : expanded.add(path);
            await drawTree();
          } else await openFile(path);
        } catch (e) {
          toast(e.message);
        }
      };
      fragment.append(b);
      if (e.directory && expanded.has(path)) await visit(path, depth + 1);
    }
  }
  await visit('', 0);
  if (version === treeGeneration) $('tree').replaceChildren(fragment);
}
async function saveNow() {
  needVM();
  if (!dirty()) return true;
  const file = current,
    text = ed.value,
    baseline = original;
  let existing;
  try {
    existing = await readText(vm, file);
  } catch (err) {
    throw Error('無法重新讀取原檔。請確認檔案仍存在：' + err.message);
  }
  if (
    existing !== baseline &&
    !confirm('終端機或其他工具已修改 ' + file + '。要以編輯器內容覆寫嗎？')
  )
    return false;
  await writeFile(vm, file, text);
  if (current === file) {
    original = text;
    mark();
  }
  await exec(vm, 'sync', []);
  $('footStatus').textContent =
    '已寫入 ' + file + (mounted ? ' · 本機資料夾' : persistent ? ' · IndexedDB' : ' · 暫存磁碟');
  return true;
}
function save() {
  const next = saveQueue.then(saveNow);
  saveQueue = next.catch(() => {});
  return next;
}
ed.oninput = () => {
  mark();
  paint();
};
ed.onscroll = syncScroll;
ed.onselect = ed.onkeyup = ed.onclick = cursor;
ed.onkeydown = (e) => {
  if (e.key === 'Tab' && !ed.readOnly) {
    e.preventDefault();
    ed.setRangeText('  ', ed.selectionStart, ed.selectionEnd, 'end');
    mark();
    paint();
  }
};
window.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
    e.preventDefault();
    save().catch((e) => toast(e.message));
  }
  if (e.key === 'Escape')
    document.querySelectorAll('.max-preview').forEach((el) => el.classList.remove('max-preview'));
});
window.addEventListener('beforeunload', (e) => {
  if (dirty()) {
    e.preventDefault();
    e.returnValue = '';
  }
});
$('save').onclick = () => save().catch((e) => toast(e.message));
action('refreshFiles', async () => {
  needVM();
  await drawTree();
  if (current) await openFile(current, true);
});
action('folder', async () => {
  needVM();
  if (mounted) {
    if (!canLeave() || !confirm('關閉本機資料夾並結束目前的 Linux 程序？')) return;
    await saveQueue;
    await exec(vm, 'sync', []);
    await vm.stop();
    original = ed.value;
    location.reload();
    return;
  }
  if (!window.showDirectoryPicker)
    throw Error('開啟本機資料夾需要支援目錄選取的桌面 Chrome 或 Edge，以及 HTTPS 或 localhost。');
  if (!canLeave()) return;
  let handle;
  try {
    handle = await window.showDirectoryPicker({ id: 'unlinux-project', mode: 'readwrite' });
  } catch (e) {
    if (e.name === 'AbortError') return;
    if (e.name === 'NotAllowedError' || e.name === 'SecurityError')
      throw Error('瀏覽器未授予資料夾讀寫權限。請確認網站權限及瀏覽器管理政策。');
    throw e;
  }
  const studio = document.querySelector('.studio');
  studio.inert = true;
  try {
    await saveQueue;
    const fs = localFolder(handle);
    const entries = await fs.readdir('/');
    await vm.mount(mountPath, fs);
    ++opening;
    ++previewGeneration;
    mounted = true;
    useLocalFolder(fs);
    expanded.clear();
    content('', '');
    ed.readOnly = true;
    $('projectName').textContent = $('projectCrumb').textContent = handle.name;
    $('folderLabel').textContent = '關閉本機資料夾';
    $('footStatus').textContent = '本機資料夾 · ' + mountPath;
    port = 8001;
    fullPort = false;
    $('address').textContent = 'localhost:' + port;
    $('preview').removeAttribute('src');
    $('preview').srcdoc =
      '<html lang="zh-Hant"><meta charset="utf-8"><body style="font:16px system-ui;color:#444;padding:2rem">建立 index.html 後，按「執行預覽」。</body></html>';
    await drawTree();
    await terminal(vm, handle.name);
    await staticServer(vm, fetchHttpd, port);
    if (entries.some((e) => e.type === 'file' && e.name === 'index.html')) {
      await openFile('index.html');
      await preview();
    }
  } finally {
    studio.inert = false;
  }
});
action('newFile', async () => {
  needVM();
  if (!canLeave()) return;
  dialog(
    '新增檔案',
    '<label>相對路徑<input id="filename" placeholder="src/main.js" autofocus></label><div class="actions"><button id="create" class="primary">建立檔案</button></div>',
  );
  action('create', async () => {
    const p = cleanPath($('filename').value);
    await writeFile(vm, p, '', true);
    let prefix = '';
    for (const dir of p.split('/').slice(0, -1)) {
      prefix += dir;
      expanded.add(prefix);
      prefix += '/';
    }
    content(p, '');
    ed.readOnly = false;
    await drawTree();
    $('dialog').close();
    ed.focus();
  });
});
let previewGeneration = 0,
  fullPort = false;
async function preview(portNumber = port, full = fullPort) {
  const generation = ++previewGeneration;
  port = portNumber;
  fullPort = full;
  $('address').textContent = 'localhost:' + port;
  const frame = $('preview'),
    url = previewUrl?.(port);
  if (full && !url) throw Error('瀏覽器未啟用 Service Worker。請選擇單頁快照。');
  if (full && url) {
    frame.removeAttribute('srcdoc');
    frame.src = url;
    return;
  }
  const html = await staticDocument(vm, port, url);
  if (generation === previewGeneration) {
    frame.removeAttribute('src');
    frame.srcdoc = html;
  }
}
action('run', async () => {
  needVM();
  if (await save()) await preview();
});
action('portButton', async () => {
  needVM();
  dialog(
    '預覽連接埠',
    '<p>內建專案使用 8000，本機資料夾使用 8001。啟動 npm run dev 後可切到 3000。</p><label>Linux TCP 連接埠<input id="port" type="number" min="1" max="65535"></label><label>預覽方式<select id="previewMode"><option value="snapshot">單頁快照（HTML / CSS / JS）</option><option value="server">HTTP 連接埠（模組與多頁網站）</option></select></label><div class="actions"><button id="openPort" class="primary">開啟預覽</button></div>',
  );
  $('port').value = port;
  $('previewMode').value = fullPort ? 'server' : 'snapshot';
  action('openPort', async () => {
    const n = Number($('port').value);
    if (!Number.isInteger(n) || n < 1 || n > 65535) throw Error('連接埠範圍為 1–65535。');
    await preview(n, $('previewMode').value === 'server');
    $('dialog').close();
  });
});
$('bigTerminal').onclick = () =>
  document.querySelector('.terminal-pane').classList.toggle('max-preview');
$('bigPreview').onclick = () =>
  document.querySelector('.preview-pane').classList.toggle('max-preview');
action('github', async () => {
  needVM();
  github({
    file: current,
    get: () => ed.value,
    replace: (t) => {
      ed.value = t;
      mark();
      paint();
    },
  });
});
action('newShell', async () => {
  needVM();
  await terminal(vm);
});
function settings() {
  dialog(
    '環境設定',
    '<p>Alpine 3.24 · ARM64 · 單核心。工具與內建專案儲存在瀏覽器的 IndexedDB。已掛載的資料夾會直接寫回電腦。</p><label>客體記憶體<select id="ram"><option value="256">256 MiB · 基本 Shell</option><option value="512">512 MiB · 網站開發</option><option value="1024">1 GiB</option><option value="2048">2 GiB · AI CLI</option></select></label><label>Wisp 中繼（選填）<input id="wisp" placeholder="wss://your-relay.example/wisp/" type="url"></label><p>Node、Git 本機操作與網站預覽可離線執行。CLI 登入、安裝網路套件及推送需要允許此網站來源的 Wisp 中繼。</p><div class="actions"><button class="primary" id="restart">儲存設定並重新開機</button></div>',
  );
  $('ram').value = ram;
  $('wisp').value = relay;
  action('restart', async () => {
    let url = $('wisp').value.trim();
    if (url) {
      const parsed = new URL(url);
      if (parsed.protocol !== 'wss:' || parsed.username || parsed.password)
        throw Error('請使用 wss:// 的 Wisp 中繼網址。');
      url = parsed.href;
    }
    if (dirty() && !(await save())) return;
    if (ready && !confirm('重新開機會結束目前的 Linux 程序。繼續嗎？')) return;
    localStorage.setItem(prefsKey, JSON.stringify({ ram: Number($('ram').value), relay: url }));
    if (vm) {
      await exec(vm, 'sync', []);
      await vm.stop();
    }
    location.reload();
  });
}
$('settings').onclick = settings;
const agents = {
  claude: ['Claude Code', '2.1.332'],
  codex: ['Codex', '0.172.0'],
  agy: ['Antigravity CLI', '1.5.18'],
  opencode: ['OpenCode', '2.4.2'],
};
for (const b of document.querySelectorAll('[data-tool]'))
  b.onclick = async () => {
    try {
      needVM();
      const id = b.dataset.tool,
        agent = agents[id],
        dev = !agent;
      dialog(
        dev ? (id === 'node' ? 'Node.js / npm' : 'Git / GitHub CLI') : agent[0],
        (dev
          ? '<p>按需安裝 Node.js、npm、Git 與 gh。工具來自此網站的 ARM64 工具包，安裝後保留在客體磁碟。</p>'
          : '<p>安裝並開啟 ' +
            agent[0] +
            ' ' +
            agent[1] +
            '。安裝時會校驗官方發行檔的 SHA-256。模型對話需要 Wisp 中繼，以及你在終端機登入的供應商帳號。</p><p>已測試記憶體為 2 GiB，目前為 ' +
            ram +
            ' MiB。</p><details><summary>從本機匯入官方發行檔</summary><label>ARM64 壓縮檔<input type="file" id="archive" accept=".tgz,.gz"></label></details>') +
          '<div class="actions"><button id="toolStart" class="primary">' +
          (dev ? '安裝並開啟終端' : '安裝並啟動') +
          '</button><button id="toolSettings">環境設定</button></div>',
      );
      $('toolSettings').onclick = settings;
      action('toolStart', async () => {
        const feedback = (m) => {
          if ($('dialogResult')) $('dialogResult').textContent = m;
          log(m);
        };
        if (dev) {
          await installDev(vm, feedback);
          await terminal(
            vm,
            id,
            id === 'node' ? 'node --version && npm --version' : 'git --version && gh --version',
          );
        } else {
          const installed = (
            await shell(vm, 'test -x "$HOME/.local/bin/$1" && echo yes || true', [id])
          ).trim();
          const localFile = $('archive')?.files[0];
          if (id === 'opencode' && !installed) await installDev(vm, feedback);
          await stageAgent(vm, id, 'alpine');
          let archive = '';
          const install = 'sh /tmp/unlinux-agents.sh ' + id;
          if (!installed && (localFile || !relay)) {
            const vendor = (await shell(vm, install + ' --url')).trim();
            let stream = localFile?.stream();
            if (!stream) {
              feedback('正在從官方網站下載 ' + agent[0] + '…');
              try {
                const r = await fetch(vendor, {
                  credentials: 'omit',
                  referrerPolicy: 'no-referrer',
                });
                if (!r.ok || !r.body) throw Error('HTTP ' + r.status);
                stream = r.body;
              } catch {
                const link = document.createElement('a');
                link.href = vendor;
                link.target = '_blank';
                link.rel = 'noopener noreferrer';
                link.textContent = '下載鎖版的官方 ARM64 發行檔';
                $('dialogBody').querySelector('details').open = true;
                $('archive').parentElement.after(link);
                throw Error('供應商未允許瀏覽器直接下載。可匯入上述發行檔，或設定 Wisp 中繼。');
              }
            }
            feedback('正在匯入 ' + agent[0] + ' 的 ARM64 發行檔…');
            archive = await importRelease(vm, stream);
          }
          const arg = archive ? ' ' + quote(archive) : '';
          const cleanup = archive ? '; rc=$?; rm -f -- ' + quote(archive) + '; test "$rc" = 0' : '';
          await terminal(vm, id, install + arg + cleanup + ' && "$HOME/.local/bin/' + id + '"');
        }
        $('dialog').close();
      });
    } catch (e) {
      toast(e.message);
    }
  };
function errorState(e) {
  status('需要處理');
  $('footStatus').textContent = e.message;
  log(e.message);
}
async function fetchHttpd() {
  const r = await fetch('./vendor/httpd.gz');
  if (!r.ok) throw Error('無法載入靜態伺服器。');
  return new Uint8Array(await r.arrayBuffer());
}
async function boot() {
  const files = await Promise.all(
    initialFiles.map(async (f) => {
      const r = await fetch('./seed/' + f);
      if (!r.ok) throw Error('無法載入 ' + f);
      return [f, await r.text()];
    }),
  );
  Object.assign(starter, Object.fromEntries(files));
  content(current, starter[current]);
  await drawTree();
  // Initial example remains available while the real guest is booting.
  $('preview').srcdoc = starter['index.html']
    .replace(
      '<link rel="stylesheet" href="./style.css">',
      '<style>' + starter['style.css'] + '</style>',
    )
    .replace('<script src="./app.js"></script>', '<script>' + starter['app.js'] + '</script>');
  const { checkSupport, createKernel } = await import('./vendor/web.mjs');
  const support = await checkSupport();
  if (!support.ok) throw Error('需要支援 WebAssembly JSPI 的瀏覽器。' + support.problems.join(' '));
  if (!navigator.locks) throw Error('需要 HTTPS 與 Web Locks 才能獨占工作磁碟。');
  await new Promise((resolve, reject) =>
    navigator.locks
      .request(diskName, { ifAvailable: true }, (lock) => {
        if (!lock) {
          reject(Error('工作磁碟正在另一個分頁使用。請關閉該分頁後重新整理。'));
          return;
        }
        resolve();
        return new Promise((end) => {
          releaseLock = end;
        });
      })
      .catch(reject),
  );
  status('開機中');
  log('Booting Alpine Linux 3.24 · aarch64 / ' + ram + ' MiB');
  vm = await createKernel({
    kernel: await compileKernel(await fetch(new URL('./vendor/unkernel.wasm.gz', base))),
    distro: new URL('./vendor/alpine.erofs', base).href,
    worker: true,
    memoryMiB: ram,
    display: false,
    sound: false,
    net: relay ? { kind: 'net', backend: { kind: 'wisp', servers: [relay] } } : undefined,
    disks: [{ kind: 'data', template: 'bundled', name: diskName, size: 8 * 1024 ** 3 }],
    onDiskError: (_, e) => {
      persistent = false;
      $('footStatus').textContent = '磁碟儲存失敗';
      log(String(e));
    },
  });
  vm.exited.then(() => {
    ready = false;
    ed.readOnly = true;
    mark();
    status('已關機');
    $('footStatus').textContent = '重新整理以再次開機';
    releaseLock?.();
  });
  persistent =
    !!vm.disks?.find((d) => d.kind === 'data')?.persistent &&
    !!(await shell(vm, 'grep -q "upperdir=/data/" /proc/mounts && echo yes || true')).trim();
  await seed(vm, starter);
  await staticServer(vm, fetchHttpd);
  ready = true;
  await drawTree();
  const firstFile =
    (await list(vm)).find((f) => !f.directory && f.name === 'index.html') ||
    (await list(vm)).find((f) => !f.directory);
  if (firstFile) {
    content(firstFile.name, await readText(vm, firstFile.name));
    ed.readOnly = false;
  } else {
    content('', '');
    ed.readOnly = true;
  }
  status('執行中', true);
  $('memory').textContent = ram + ' MiB · ARM64';
  $('footStatus').textContent = persistent
    ? '本機磁碟已掛載 · IndexedDB'
    : '暫存磁碟 · 關閉分頁會遺失變更';
  log('Linux ready · /home/user/my-site');
  await terminal(vm, 'sh', null, true);
  try {
    previewUrl = await connectPreview(vm);
  } catch (e) {
    log(e.message);
  }
  $('folder').disabled = false;
  await preview();
}
boot().catch((e) => {
  if (!vm) releaseLock?.();
  errorState(e);
});
