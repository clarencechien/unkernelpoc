import { readFile } from 'node:fs/promises';
import { repository } from './store.mjs';
const {
  GITHUB_REPOSITORY: repo,
  GITHUB_TOKEN: token,
  GITHUB_RUN_ID: id,
  GITHUB_RUN_ATTEMPT: attempt,
} = process.env;
if (!/^\d+$/.test(id) || !/^\d+$/.test(attempt)) throw Error('Invalid run ID');
const store = repository(repo, 'research-data', token);
const body = await readFile(process.argv[2], 'utf8');
const path = 'reports/run-' + id.padStart(14, '0') + '-' + attempt + '.md';
await store.create(path, body);
console.log('https://github.com/' + repo + '/blob/research-data/' + path);
