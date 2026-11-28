const paths = {
  folder: 'M3 7V5h6l3 3h9v11H3z',
  code: 'm8 7-5 5 5 5m8-10 5 5-5 5m-3-13-2 16',
  settings:
    'm10 3-1 3-3 1-2-1-2 4 3 2v2l-2 2 2 3 3-1 2 2 1 2h4l1-3 3-1 2 1 2-4-3-2v-2l2-2-2-3-3 1-2-2-1-2z M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0',
  refresh: 'M20 7v5h-5m4-4a8 8 0 1 0 0 9',
  plus: 'M12 5v14M5 12h14',
  branch:
    'M7 6v12m0-5q10 0 10-7M9 4a2 2 0 1 1-4 0 2 2 0 1 1 4 0m10 0a2 2 0 1 1-4 0 2 2 0 1 1 4 0M9 20a2 2 0 1 1-4 0 2 2 0 1 1 4 0',
  cpu: 'M6 6h12v12H6z M9 2v4m6-4v4M9 18v4m6-4v4M2 9h4m-4 6h4m12-6h4m-4 6h4',
  play: 'm7 4 13 8-13 8z',
  monitor: 'M3 4h18v13H3z M12 17v3m-4 1h8',
  expand: 'M4 9V4h5m6 0h5v5m0 6v5h-5m-6 0H4v-5',
  globe: 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M3 12h18M12 3q8 9 0 18-8-9 0-18',
  sliders: 'M3 8h7m4 0h7M3 16h11m4 0h3M10 5v6m6 2v6',
  terminal: 'm4 6 6 6-6 6m9 0h7',
  x: 'm5 5 14 14M19 5 5 19',
};
export const $ = (id) => document.getElementById(id);
export function icons() {
  for (const el of document.querySelectorAll('[data-icon]'))
    el.innerHTML =
      '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="' +
      paths[el.dataset.icon] +
      '"/></svg>';
}
export const escapeHtml = (s) =>
  s
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
export function paint() {
  const ed = $('editor');
  const tokens =
    /("[^"\n]*"|'[^'\n]*'|<!--[\s\S]*?-->|\/\/[^\n]*|<\/?[\w!-]+|\b(?:function|const|let|if|return|async|await|document|class)\b|#[\da-fA-F]{3,8}\b)/g;
  let html = '',
    i = 0;
  for (const m of ed.value.matchAll(tokens)) {
    html += escapeHtml(ed.value.slice(i, m.index));
    const t = m[0],
      kind =
        t.startsWith('<!--') || t.startsWith('//')
          ? 'd'
          : /^["']/.test(t)
            ? 'b'
            : t.startsWith('<')
              ? 'a'
              : 'c';
    html += '<span class="syn-' + kind + '">' + escapeHtml(t) + '</span>';
    i = m.index + t.length;
  }
  $('highlight').innerHTML = html + escapeHtml(ed.value.slice(i)) + '\n';
  $('lines').textContent = ed.value
    .split('\n')
    .map((_, n) => n + 1)
    .join('\n');
  syncScroll();
  cursor();
}
export function syncScroll() {
  const ed = $('editor');
  $('highlight').scrollTop = ed.scrollTop;
  $('highlight').scrollLeft = ed.scrollLeft;
  $('lines').scrollTop = ed.scrollTop;
}
export function cursor() {
  const pos = $('editor').value.slice(0, $('editor').selectionStart).split('\n');
  $('cursor').textContent = 'Ln ' + pos.length + ', Col ' + (pos.at(-1).length + 1);
}
let timer;
export function toast(msg) {
  $('toast').textContent = msg;
  $('toast').classList.add('show');
  clearTimeout(timer);
  timer = setTimeout(() => $('toast').classList.remove('show'), 4500);
}
export function dialog(title, html) {
  $('dialogBody').innerHTML =
    '<h2>' +
    escapeHtml(title) +
    '</h2>' +
    html +
    '<div class="dialog-result" role="status" id="dialogResult"></div>';
  if (!$('dialog').open) $('dialog').showModal();
}
export function action(id, fn) {
  $(id).onclick = async () => {
    const b = $(id);
    b.disabled = true;
    try {
      await fn();
    } catch (e) {
      if ($('dialog').open) $('dialogResult').textContent = e.message;
      else toast(e.message);
    } finally {
      b.disabled = false;
    }
  };
}
