// With no search key Pi can still discover public upstream projects on GitHub.
export default function register(pi) {
  const githubHeaders = {
    'User-Agent': 'unlinux-pi-research',
    ...(process.env.RESEARCH_READ_TOKEN && {
      Authorization: 'Bearer ' + process.env.RESEARCH_READ_TOKEN,
    }),
  };
  pi.registerTool({
    name: 'source_search',
    label: 'Search sources',
    description: process.env.BRAVE_SEARCH_API_KEY
      ? 'Search the public web for relevant sources.'
      : 'Search public GitHub repositories by topic or keyword. Returns descriptions and source URLs.',
    parameters: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] },
    async execute(_id, { query }, signal) {
      const brave = process.env.BRAVE_SEARCH_API_KEY;
      const url = new URL(
        brave
          ? 'https://api.search.brave.com/res/v1/web/search'
          : 'https://api.github.com/search/repositories',
      );
      url.searchParams.set('q', query.slice(0, 240));
      url.searchParams.set(brave ? 'count' : 'per_page', '5');
      const response = await fetch(url, {
        signal: AbortSignal.any([AbortSignal.timeout(12000), ...(signal ? [signal] : [])]),
        headers: brave ? { 'X-Subscription-Token': brave } : githubHeaders,
      });
      if (!response.ok) throw Error('Search HTTP ' + response.status);
      const json = await response.json();
      const items = brave ? json.web?.results : json.items;
      const hits = (items || []).map((i) => ({
        title: i.title || i.full_name,
        url: i.url && brave ? i.url : i.html_url,
        summary: (i.description || '').slice(0, 700),
      }));
      return { content: [{ type: 'text', text: JSON.stringify(hits) }], details: {} };
    },
  });
  pi.registerTool({
    name: 'read_github_document',
    label: 'Read upstream source',
    description:
      'Read a public GitHub repository file, such as README.md, to verify a claim. Returns its source link and text.',
    parameters: {
      type: 'object',
      properties: { repo: { type: 'string' }, path: { type: 'string' } },
      required: ['repo', 'path'],
    },
    async execute(_id, { repo, path }, signal) {
      if (
        !/^[\w-]+\/[\w.-]+$/.test(repo) ||
        path.length > 240 ||
        !path.split('/').every((p) => /^[\w.-]+$/.test(p) && p !== '.' && p !== '..')
      )
        throw Error('Invalid GitHub source');
      const url =
        'https://api.github.com/repos/' +
        repo +
        '/contents/' +
        path.split('/').map(encodeURIComponent).join('/');
      const response = await fetch(url, {
        signal: AbortSignal.any([AbortSignal.timeout(12000), ...(signal ? [signal] : [])]),
        headers: githubHeaders,
      });
      if (!response.ok) throw Error('Source HTTP ' + response.status);
      const doc = await response.json();
      if (doc.type !== 'file' || doc.encoding !== 'base64' || doc.size > 500000)
        throw Error('Expected a text file of up to 500 KB');
      const body = Buffer.from(doc.content, 'base64').toString('utf8').slice(0, 18000);
      return { content: [{ type: 'text', text: doc.html_url + '\n' + body }], details: {} };
    },
  });
}
