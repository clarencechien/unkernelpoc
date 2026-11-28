// Materialize ordinary static site assets in an opaque-origin preview frame.
// Interactive server routes and module graphs can use the port bridge instead.
export async function staticDocument(vm, port, bridgeURL) {
  const origin = 'http://localhost:' + port;
  const res = await vm.fetch(origin + '/');
  if (!res.ok) throw Error('專案首頁回應 HTTP ' + res.status);
  const html = await res.text();
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const sourceBase = new URL(doc.querySelector('base[href]')?.getAttribute('href') || '/', origin);
  const base = doc.createElement('base');
  if (bridgeURL) base.href = new URL(sourceBase.pathname.slice(1), bridgeURL).href;
  doc.querySelector('base[href]')?.remove();
  doc.head.prepend(base);
  async function inline(el, attr, kind) {
    const href = el.getAttribute(attr),
      url = new URL(href, sourceBase);
    if (url.origin !== origin) return;
    const response = await vm.fetch(url.href);
    if (!response.ok) return;
    if (kind === 'script') {
      el.removeAttribute('src');
      el.textContent = (await response.text()).replace(/<\/script/gi, '<\\/script');
    } else if (kind === 'style') {
      const style = doc.createElement('style');
      if (el.media) style.media = el.media;
      let css = await response.text();
      if (bridgeURL)
        css = css.replace(/url\((['"]?)([^)'"]+)\1\)/g, (all, q, ref) => {
          const asset = new URL(ref, url);
          return asset.origin === origin
            ? 'url("' + new URL(asset.pathname.slice(1) + asset.search, bridgeURL).href + '")'
            : all;
        });
      style.textContent = css.replace(/<\/style/gi, '<\\/style');
      el.replaceWith(style);
    } else {
      const blob = await response.blob();
      const reader = new FileReader();
      const data = await new Promise((resolve, reject) => {
        reader.onload = () => resolve(reader.result);
        reader.onerror = reject;
        reader.readAsDataURL(blob);
      });
      el.setAttribute(attr, data);
    }
  }
  await Promise.all([
    ...Array.from(doc.querySelectorAll('link[rel="stylesheet"][href]'), (e) =>
      inline(e, 'href', 'style'),
    ),
    ...Array.from(doc.querySelectorAll('script[src]:not([type="module"])'), (e) =>
      inline(e, 'src', 'script'),
    ),
    ...Array.from(doc.querySelectorAll('img[src]'), (e) => inline(e, 'src', 'image')),
  ]);
  return '<!doctype html>\n' + doc.documentElement.outerHTML;
}
