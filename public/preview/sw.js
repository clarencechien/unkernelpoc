// This worker controls only the preview directory. The IDE remains outside its scope.
const scope = new URL(self.registration.scope);
self.addEventListener('install', (e) => e.waitUntil(self.skipWaiting()));
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('message', (e) => {
  if (e.data === 'owner' && e.source?.id) e.ports[0]?.postMessage(e.source.id);
});
const match = (url) => {
  if (url.origin !== scope.origin || !url.pathname.startsWith(scope.pathname)) return null;
  return /^([a-zA-Z0-9-]+)\/(\d{1,5})(\/.*)$/.exec(url.pathname.slice(scope.pathname.length));
};
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (url.origin !== scope.origin) return;
  e.respondWith(
    (async () => {
      let route = match(url);
      let path = route?.[3] ?? url.pathname;
      if (!route && e.clientId) {
        const client = await self.clients.get(e.clientId);
        if (client) route = match(new URL(client.url));
      }
      if (!route) return fetch(e.request);
      const owner = await self.clients.get(route[1]);
      if (!owner || match(new URL(owner.url))) return new Response('工作區已關閉', { status: 410 });
      const c = new MessageChannel();
      try {
        const reply = new Promise((resolve, reject) => {
          const timer = setTimeout(() => reject(Error('客體連線逾時')), 30000);
          c.port1.onmessage = (evt) => {
            clearTimeout(timer);
            resolve(evt.data);
          };
        });
        const req = e.request;
        const body = /^(GET|HEAD)$/.test(req.method) ? null : await req.arrayBuffer();
        owner.postMessage(
          {
            type: 'guest-http',
            port: Number(route[2]),
            path: path + url.search,
            method: req.method,
            body,
            contentType: req.headers.get('content-type'),
          },
          [c.port2],
        );
        const r = await reply;
        const headers = new Headers({
          'Content-Type': r.type || 'application/octet-stream',
          'Content-Security-Policy':
            "sandbox allow-scripts allow-forms; worker-src 'none'; object-src 'none'",
          'Access-Control-Allow-Origin': '*',
          'Cross-Origin-Resource-Policy': 'cross-origin',
          'X-Content-Type-Options': 'nosniff',
          'Cache-Control': 'no-store',
        });
        if (r.location) {
          const target = new URL(r.location, 'http://localhost:' + route[2] + path);
          if (target.origin === 'http://localhost:' + route[2])
            headers.set(
              'Location',
              scope.pathname + route[1] + '/' + route[2] + target.pathname + target.search,
            );
        }
        return new Response(r.body, { status: r.status, headers });
      } catch (err) {
        return new Response(err.message, { status: 502 });
      } finally {
        c.port1.close();
      }
    })(),
  );
});
