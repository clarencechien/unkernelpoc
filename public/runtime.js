import { Terminal } from './vendor/xterm.mjs';
import { FitAddon } from './vendor/fit.mjs';
import { $, toast } from './ui.js';
import { installDev as installPack } from './devtools.js';
import { root, shell } from './guest.js';
const sessions = [];
let current;
const select = document.createElement('select');
select.setAttribute('aria-label', '終端機工作階段');
select.id = 'shells';
$('shellLabel').replaceWith(select);
function show(s) {
  current = s;
  for (const item of sessions) item.node.hidden = item !== s;
  select.value = String(sessions.indexOf(s));
  s.fit.fit();
  s.pty?.resize(s.term.cols, s.term.rows);
}
select.onchange = () => show(sessions[Number(select.value)]);
function session(name) {
  const node = document.createElement('div');
  node.className = 'tty';
  $('terminal').append(node);
  const term = new Terminal({
    fontFamily: getComputedStyle(document.documentElement).getPropertyValue('--code-font').trim(),
    fontSize: 14,
    scrollback: 1500,
    cursorBlink: true,
    theme: {
      background: '#15181b',
      foreground: '#d2d9d4',
      cursor: '#c0f483',
      green: '#bcdf96',
      blue: '#9dbede',
      brightBlack: '#889198',
    },
  });
  const fit = new FitAddon();
  term.loadAddon(fit);
  term.open(node);
  const s = { term, fit, node };
  sessions.push(s);
  const option = new Option(name, String(sessions.length - 1));
  select.add(option);
  show(s);
  term.onData((data) => {
    s.pty?.write(data).catch((e) => toast(e.message));
  });
  term.onResize(({ cols, rows }) => s.pty?.resize(cols, rows));
  return s;
}
const first = session('boot');
new ResizeObserver(() => {
  if (current?.node.clientWidth) current.fit.fit();
}).observe($('terminal'));
export function log(msg) {
  first.term.writeln('\x1b[38;5;150m[unlinux]\x1b[0m ' + msg);
}
export async function terminal(vm, name = 'sh', cmd = null, initial = false) {
  const s = initial ? first : session(name);
  const prefix = 'export PATH="$HOME/.local/bin:/usr/local/bin:$PATH"; ';
  const program =
    (cmd ? cmd + '; rc=$?; printf "\\n[exit %s]\\n" "$rc"; ' : '') + 'exec /bin/sh -i';
  const pty = await vm.spawn('/bin/sh', ['-c', prefix + program], {
    cwd: root,
    cols: s.term.cols,
    rows: s.term.rows,
    env: { PS1: '\x1b[92munlinux\x1b[0m:\\w $ ' },
  });
  s.pty = pty;
  select.options[sessions.indexOf(s)].textContent = name;
  pty.output
    .pipeTo(
      new WritableStream({
        write: (bytes) => new Promise((resolve) => s.term.write(bytes, resolve)),
      }),
    )
    .catch((e) => s.term.writeln(e.message));
  pty.ended.then(() => s.term.writeln('\r\n[終端已結束]')).catch(() => {});
  if (!initial) s.term.focus();
}
async function asset(name) {
  const res = await fetch('./packs/' + name);
  if (!res.ok) throw Error('無法讀取工具包 ' + name + ' (' + res.status + ')');
  return res;
}
export const installDev = (vm, progress) => installPack(vm, progress, asset);
export async function stageAgent(vm, id, distro) {
  for (const [source, path] of [
    ['agents.sh', '/tmp/unlinux-agents.sh'],
    ...(id === 'agy' && distro === 'alpine'
      ? [['agy-glibc.tar.gz', '/tmp/unlinux-agy-glibc.tar.gz']]
      : []),
  ]) {
    const data = new Uint8Array(await (await asset(source)).arrayBuffer());
    await shell(vm, 'set -eu; t=$(mktemp); cat > "$t"; mv "$t" "$1"', [path], { input: data });
  }
}
export async function importRelease(vm, stream) {
  const file = (await shell(vm, 'mktemp "$HOME/.unlinux-release-XXXXXX"')).trim();
  try {
    const process = await vm.spawn('/bin/sh', ['-c', 'cat > "$1"', 'import', file], { pty: false });
    const output = new Response(process.stdout).text(),
      errors = new Response(process.stderr).text();
    await stream.pipeTo(process.stdin);
    const [, msg, end] = await Promise.all([output, errors, process.ended]);
    if (end.code !== 0) throw Error(msg || '匯入發行檔失敗。');
    return file;
  } catch (e) {
    await shell(vm, 'rm -f -- "$1"', [file]);
    throw e;
  }
}
