export async function connectPreview(vm) {
  const sw = navigator.serviceWorker;
  if (!sw) throw Error('完整連接埠預覽需要 HTTPS 或 localhost。');
  const registration = await sw.register('./preview/sw.js', { scope: './preview/' });
  const active = registration.installing || registration.waiting || registration.active;
  if (active.state !== 'activated')
    await new Promise((resolve, reject) => {
      function changed() {
        if (active.state === 'activated') {
          active.removeEventListener('statechange', changed);
          resolve();
        }
        if (active.state === 'redundant') reject(Error('無法註冊預覽服務。'));
      }
      active.addEventListener('statechange', changed);
      changed();
    });
  sw.addEventListener('message', async (e) => {
    if (e.source?.scriptURL !== active.scriptURL || e.data?.type !== 'guest-http' || !e.ports[0])
      return;
    const { port, path, method, body, contentType } = e.data;
    const channel = e.ports[0];
    try {
      if (!Number.isInteger(port) || port < 1 || port > 65535 || !path.startsWith('/'))
        throw Error('無效的客體位址');
      const res = await vm.fetch('http://localhost:' + port + path, {
        method,
        body,
        headers: contentType ? { 'content-type': contentType } : {},
      });
      const bytes = res.body && method !== 'HEAD' ? await res.arrayBuffer() : null;
      channel.postMessage(
        {
          status: res.status,
          type: res.headers.get('content-type'),
          location: res.headers.get('location'),
          body: bytes,
        },
        bytes ? [bytes] : [],
      );
    } catch (err) {
      channel.postMessage({
        status: 502,
        type: 'text/plain; charset=utf-8',
        body: 'Linux 連接埠 ' + port + ' 沒有回應。\n' + err.message,
      });
    } finally {
      channel.close();
    }
  });
  sw.startMessages();
  const c = new MessageChannel();
  const owner = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(Error('預覽服務啟動逾時')), 5000);
    c.port1.onmessage = (e) => {
      clearTimeout(timer);
      resolve(e.data);
    };
    registration.active.postMessage('owner', [c.port2]);
  });
  c.port1.close();
  return (port) => new URL('./preview/' + owner + '/' + port + '/', location.href).href;
}
