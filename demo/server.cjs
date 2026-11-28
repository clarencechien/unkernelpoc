const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const assets = new Map([['/', ['index.html','text/html']], ['/style.css', ['style.css','text/css']], ['/app.js', ['app.js','text/javascript']]]);
http.createServer((req, res) => {
  const asset = assets.get(new URL(req.url, 'http://localhost').pathname);
  if (!asset) { res.writeHead(404); res.end(); return; }
  fs.readFile(path.join(__dirname, asset[0]), (error, bytes) => {
    if (error) { res.writeHead(500); res.end(); return; }
    res.setHeader('Content-Type', asset[1] + '; charset=utf-8');
    res.end(bytes);
  });
}).listen(3000, '127.0.0.1', () => console.log('Field Notes on http://localhost:3000'));
