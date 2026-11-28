// The owner supplies the repository and branch; browser requests only select notebook entries.
export const validEntry = /^(reports|commands|results)\/[a-zA-Z0-9_-]{1,96}\.md$/;
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
export function repository(repo, branch, token, api = 'https://api.github.com') {
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo) || !branch) throw Error('Invalid repository or branch');
  async function call(path, options = {}) {
    const r = await fetch(api + '/repos/' + repo + '/' + path, {
      ...options,
      signal: AbortSignal.timeout(20000),
      headers: {
        accept: 'application/vnd.github+json',
        'user-agent': 'unlinux-research',
        ...(token && { authorization: 'Bearer ' + token }),
        'content-type': 'application/json',
      },
    });
    if (!r.ok)
      throw Object.assign(Error('GitHub ' + r.status + ' · ' + repo + ' @ ' + branch), {
        status: r.status,
      });
    return r.json();
  }
  function url(path) {
    if (!validEntry.test(path)) throw Error('Invalid notebook path');
    return 'contents/' + path;
  }
  async function read(path) {
    const data = await call(url(path) + '?ref=' + encodeURIComponent(branch));
    if (data.type !== 'file' || data.encoding !== 'base64' || data.size > 160000)
      throw Error('Invalid Markdown file');
    return Buffer.from(data.content, 'base64').toString('utf8');
  }
  return {
    repo,
    branch,
    read,
    async list() {
      const t = await call('git/trees/' + encodeURIComponent(branch) + '?recursive=1');
      if (t.truncated) throw Error('Git tree is too large to list');
      return t.tree
        .filter((x) => x.type === 'blob' && validEntry.test(x.path))
        .map((x) => x.path)
        .sort()
        .reverse();
    },
    async create(path, body) {
      if (!body.trim() || Buffer.byteLength(body) > 160000) throw Error('Invalid Markdown size');
      for (let i = 0; i < 4; i++) {
        try {
          await call(url(path), {
            method: 'PUT',
            body: JSON.stringify({
              branch,
              message: 'Record ' + path,
              content: Buffer.from(body).toString('base64'),
            }),
          });
          return;
        } catch (e) {
          if (![409, 422].includes(e.status)) throw e;
          // An earlier request may have succeeded even if its response was lost.
          const existing = await read(path).catch((err) => {
            if (err.status !== 404) throw err;
          });
          if (existing === body) return;
          if (existing !== undefined || i === 3) throw e;
          await pause(250 * (i + 1));
        }
      }
    },
  };
}
