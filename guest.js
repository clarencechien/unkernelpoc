export let root = '/home/user/my-site';
export const mountPath = '/mnt/project';
let folder;
export function useLocalFolder(fs) {
  root = mountPath;
  folder = fs;
}
export const initialFiles = ['index.html', 'style.css', 'app.js', 'package.json', 'server.cjs'];
export const quote = (value) => "'" + String(value).replaceAll("'", "'\\''") + "'";
export function cleanPath(path) {
  if (
    !path ||
    path.startsWith('/') ||
    path.split('/').some((p) => !p || p === '.' || p === '..') ||
    /[\x00-\x1f\x7f]/.test(path)
  )
    throw Error('請輸入專案內的相對路徑。');
  return path;
}
export async function exec(vm, program, args, options) {
  const result = await vm.exec(program, args, options);
  if (result.exitCode !== 0)
    throw Error(
      String(
        result.stderr || result.stdout || program + ' 結束 ' + (result.signal || result.exitCode),
      )
        .trim()
        .slice(-1800),
    );
  return result.stdout;
}
export const shell = (vm, script, args = [], options = {}) =>
  exec(vm, '/bin/sh', ['-c', script, 'unlinux', ...args], options);
export const readText = (vm, path) =>
  folder
    ? folder.readText('/' + cleanPath(path))
    : exec(vm, 'cat', [root + '/' + cleanPath(path)], { maxBuffer: 2 * 1024 * 1024 });
export function writeFile(vm, path, data, fresh = false) {
  if (folder) return folder.saveText('/' + cleanPath(path), data, fresh);
  return shell(
    vm,
    'set -eu; path=$1; mkdir -p -- "${path%/*}"; tmp=$(mktemp "${path%/*}/.unlinux-XXXXXX"); trap \'rm -f -- "$tmp"\' EXIT; cat > "$tmp"; if [ "$2" = new ]; then ln -- "$tmp" "$path"; else if [ -f "$path" ]; then chmod "$(stat -c %a "$path")" "$tmp"; else chmod 644 "$tmp"; fi; mv -f -- "$tmp" "$path"; fi',
    [root + '/' + cleanPath(path), fresh ? 'new' : 'replace'],
    { input: data },
  );
}
export async function seed(vm, files) {
  const needed = await shell(vm, 'if [ ! -e "$1" ]; then echo yes; fi', [root]);
  if (!needed.trim()) return;
  const tmp = (await shell(vm, 'mktemp -d /home/user/.unlinux-project-XXXXXX')).trim();
  try {
    for (const [name, content] of Object.entries(files))
      await shell(vm, 'cat > "$1"', [tmp + '/' + cleanPath(name)], { input: content });
    await exec(vm, 'mv', [tmp, root]);
  } finally {
    await exec(vm, 'rmdir', [tmp]).catch(() => {});
  }
}
export async function list(vm, dir = '') {
  if (folder) {
    const entries = await folder.readdir(dir ? '/' + cleanPath(dir) : '/');
    return entries.map((e) => ({ name: e.name, directory: e.type === 'dir' }));
  }
  const path = root + (dir ? '/' + cleanPath(dir) : '');
  const result = await shell(
    vm,
    'cd "$1" || exit; for f in .[!.]* ..?* *; do [ -e "$f" ] || continue; [ -L "$f" ] && continue; if [ -d "$f" ]; then printf "d%s\\0" "$f"; elif [ -f "$f" ]; then printf "f%s\\0" "$f"; fi; done',
    [path],
  );
  return result
    .split('\0')
    .filter(Boolean)
    .map((s) => ({ directory: s[0] === 'd', name: s.slice(1) }));
}
export async function staticServer(vm, getBinary, port = 8000) {
  const bin = '/home/user/.local/share/unlinux/httpd-1.16';
  if (!(await shell(vm, 'test -x "$1" && echo yes || true', [bin])).trim()) {
    await shell(
      vm,
      'set -eu; mkdir -p "${1%/*}"; gzip -dc > "$1.new"; chmod 755 "$1.new"; mv "$1.new" "$1"',
      [bin],
      { input: await getBinary() },
    );
  }
  const proc = await vm.spawn(
    bin,
    [root, '--addr', '127.0.0.1', '--port', String(port), '--no-listing', '--no-server-id'],
    { pty: false },
  );
  proc.stdout.pipeTo(new WritableStream()).catch(() => {});
  let errors = '';
  proc.stderr
    .pipeTo(
      new WritableStream({
        write(b) {
          errors += new TextDecoder().decode(b);
        },
      }),
    )
    .catch(() => {});
  for (let i = 0; i < 40; i++) {
    try {
      const res = await vm.fetch('http://localhost:' + port + '/', { method: 'HEAD' });
      await res.body?.cancel();
      return proc;
    } catch {
      await new Promise((r) => setTimeout(r, 100));
    }
  }
  throw Error(errors || '專案伺服器啟動逾時');
}
