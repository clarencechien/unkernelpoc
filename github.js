import { $, action, dialog } from './ui.js';
const versions = new Map();
let ownerRepo = '',
  branchName = 'main',
  token = '';
const encode = (text) => {
  const bytes = new TextEncoder().encode(text);
  let s = '';
  for (let i = 0; i < bytes.length; i += 16384)
    s += String.fromCharCode(...bytes.subarray(i, i + 16384));
  return btoa(s);
};
export function github({ file, get, replace }) {
  dialog(
    'GitHub 檔案同步',
    '<p>使用 GitHub Contents API 讀取或提交目前的檔案。Token 只保留在這個分頁的記憶體。</p>' +
      '<label>儲存庫<input id="repo" placeholder="owner/repository"></label><label>分支<input id="branch"></label>' +
      '<label>遠端檔案路徑<input id="remotePath"></label><label>Fine-grained token<input id="token" type="password" autocomplete="off" placeholder="公開檔案可匿名讀取"></label>' +
      '<label>提交訊息<input id="commit"></label><div class="actions"><button id="pull">讀入編輯器</button><button id="push" class="primary">提交此檔案</button></div>',
  );
  $('repo').value = ownerRepo;
  $('branch').value = branchName;
  $('token').value = token;
  $('remotePath').value = file;
  $('commit').value = 'Update ' + file;
  function config() {
    ownerRepo = $('repo').value.trim();
    branchName = $('branch').value.trim();
    token = $('token').value.trim();
    const path = $('remotePath').value.trim();
    if (
      !/^[\w.-]+\/[\w.-]+$/.test(ownerRepo) ||
      !branchName ||
      !path ||
      path.split('/').some((p) => !p || p === '.' || p === '..')
    )
      throw Error('請檢查儲存庫、分支與檔案路徑。');
    const url =
      'https://api.github.com/repos/' +
      ownerRepo +
      '/contents/' +
      path.split('/').map(encodeURIComponent).join('/');
    return {
      url,
      key: JSON.stringify([url, branchName]),
      headers: {
        Accept: 'application/vnd.github+json',
        ...(token ? { Authorization: 'Bearer ' + token } : {}),
      },
    };
  }
  async function request(url, opts, allowMissing = false) {
    const res = await fetch(url, opts);
    const json = await res.json();
    if (res.status === 404 && allowMissing) return null;
    if (!res.ok) throw Error('GitHub ' + res.status + ' · ' + (json.message || res.statusText));
    return json;
  }
  action('pull', async () => {
    const { url, key, headers } = config();
    const data = await request(url + '?ref=' + encodeURIComponent(branchName), { headers });
    if (data.type !== 'file' || data.encoding !== 'base64') throw Error('此檔案無法以文字讀取。');
    const text = new TextDecoder('utf-8', { fatal: true }).decode(
      Uint8Array.from(atob(data.content), (c) => c.charCodeAt(0)),
    );
    if (text.includes('\0')) throw Error('此編輯器只支援文字檔。');
    if (get() !== text && !confirm('以遠端內容取代目前編輯器中的文字？')) return;
    replace(text);
    versions.set(key, data.sha);
    $('dialog').close();
  });
  action('push', async () => {
    const { url, key, headers } = config();
    if (!token || !$('commit').value.trim())
      throw Error('提交需要有 Contents 寫入權限的 token 與提交訊息。');
    const sha = versions.get(key);
    if (!sha && (await request(url + '?ref=' + encodeURIComponent(branchName), { headers }, true)))
      throw Error('遠端已有此檔案。請先讀入版本，再編輯並提交。');
    const data = await request(url, {
      method: 'PUT',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        message: $('commit').value.trim(),
        branch: branchName,
        content: encode(get()),
        ...(sha ? { sha } : {}),
      }),
    });
    versions.set(key, data.content.sha);
    $('dialogResult').textContent = '已提交 ' + data.commit.sha.slice(0, 8);
  });
}
