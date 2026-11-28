import { createServer } from 'node:http';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';
const root = resolve('dist');
const portArg = process.argv.indexOf('--port');
const port = process.env.PORT || (portArg > -1 && process.argv[portArg + 1]) || 5173;
const types = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css',
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.wasm': 'application/wasm',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
};
createServer(async (req, res) => {
  try {
    let pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
    if (pathname.endsWith('/')) pathname += 'index.html';
    const file = resolve(root, '.' + pathname);
    if (!file.startsWith(root + sep)) throw Error();
    const info = await stat(file);
    if (!info.isFile()) throw Error('Not a file');
    const { size } = info;
    const range = req.headers.range?.match(/^bytes=(\d+)-(\d*)$/);
    const start = range ? Number(range[1]) : 0;
    const end = range?.[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
    res.setHeader('accept-ranges', 'bytes');
    res.setHeader('content-type', types[extname(file)] || 'application/octet-stream');
    res.setHeader('etag', '"' + size + '"');
    if (range && (start > end || start >= size)) {
      res.writeHead(416);
      res.end();
      return;
    }
    if (range) res.setHeader('content-range', 'bytes ' + start + '-' + end + '/' + size);
    res.setHeader('content-length', Math.max(0, end - start + 1));
    res.writeHead(range ? 206 : 200);
    if (req.method === 'HEAD' || !size) res.end();
    else
      createReadStream(file, { start, end })
        .on('error', () => res.destroy())
        .pipe(res);
  } catch {
    res.writeHead(404);
    res.end();
  }
}).listen(Number(port), '0.0.0.0', () => console.log('unlinux on port ' + port));
