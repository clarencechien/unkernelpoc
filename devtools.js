import { shell } from './guest.js';
let installing;
export function installDev(vm, progress, asset) {
  if (installing) return installing;
  installing = doInstall(vm, progress, asset).finally(() => {
    installing = null;
  });
  return installing;
}
async function doInstall(vm, progress, asset) {
  if (
    (
      await shell(
        vm,
        'for b in node npm npx git gh; do [ -x /usr/local/bin/$b ] || exit 0; done; echo ready',
      )
    ).trim()
  )
    return;
  const meta = await (await asset('devtools.json')).json();
  progress('載入工具包 ' + (meta.bytes / 1048576).toFixed(1) + ' MiB…');
  const bytes = new Uint8Array(meta.bytes);
  let offset = 0;
  for (const part of meta.parts) {
    const chunk = new Uint8Array(await (await asset(part)).arrayBuffer());
    bytes.set(chunk, offset);
    offset += chunk.length;
    progress('載入工具包 ' + Math.round((100 * offset) / meta.bytes) + '%');
  }
  if (offset !== bytes.length) throw Error('開發工具包大小不符。');
  const hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), (n) =>
    n.toString(16).padStart(2, '0'),
  ).join('');
  if (hash !== meta.sha256) throw Error('開發工具包校驗失敗。');
  progress('正在安裝 Node.js、npm、Git、gh…');
  const proc = await vm.spawn(
    '/bin/sh',
    [
      '-c',
      'set -eu; dir=$(mktemp -d "$HOME/.unlinux-dev-XXXXXX"); trap \'rm -rf -- "$dir"\' EXIT; tar xzf - -C "$dir"; sh "$dir/install.sh"',
    ],
    { pty: false },
  );
  const output = new Response(proc.stdout).text(),
    errors = new Response(proc.stderr).text();
  const writer = proc.stdin.getWriter();
  try {
    for (let i = 0; i < bytes.length; i += 65536) await writer.write(bytes.subarray(i, i + 65536));
    await writer.close();
  } catch (e) {
    await writer.abort(e).catch(() => {});
    throw e;
  }
  const [out, err, exit] = await Promise.all([output, errors, proc.ended]);
  if (exit.code !== 0) throw Error((err || out || '安裝中斷').slice(-1000));
  progress(out.trim() || '開發工具已安裝。');
}
