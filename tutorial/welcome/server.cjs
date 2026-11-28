const http = require('node:http');
const fs = require('node:fs/promises');
const path = require('node:path');

const server = http.createServer(async (req, res) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { Allow: 'GET, HEAD' }).end();
    return;
  }
  if (req.url.split('?')[0] !== '/') {
    res.writeHead(404).end('Not found');
    return;
  }
  try {
    const page = await fs.readFile(path.join(__dirname, 'index.html'));
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(req.method === 'HEAD' ? undefined : page);
  } catch {
    res.writeHead(500).end('Unable to load index.html');
  }
});
server.listen(3000, '127.0.0.1', () => console.log('Welcome page at http://127.0.0.1:3000'));
