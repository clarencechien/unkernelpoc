import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { validId } from './agenda.mjs';
import { verifiedReport } from './verified-report.mjs';

const { GITHUB_RUN_ID: id, GITHUB_RUN_ATTEMPT: attempt } = process.env;
if (!/^\d+$/.test(id) || !/^\d+$/.test(attempt)) throw Error('Invalid run ID');
const dir = process.argv[2];
let report = await readFile(join(dir, 'report.md'), 'utf8');
if (!report.trim() || Buffer.byteLength(report) > 160000) throw Error('Invalid report');
let checkpoint;
try {
  checkpoint = await readFile(join(dir, 'study.json'), 'utf8');
} catch (error) {
  if (error.code !== 'ENOENT') throw error;
}
if (checkpoint !== undefined) {
  const state = JSON.parse(checkpoint);
  if (
    !['open', 'converged', 'inconclusive'].includes(state.status) ||
    !Array.isArray(state.rounds) ||
    state.rounds.length > 12 ||
    Buffer.byteLength(checkpoint) > 160000
  )
    throw Error('Invalid checkpoint');
  const topic = state.topic ?? 'file-index';
  if (!validId(topic)) throw Error('Invalid topic ID');
  state.lastReport = 'run-' + id.padStart(14, '0') + '-' + attempt;
  if (topic === 'file-index') report = verifiedReport(report, state);
  await mkdir('studies', { recursive: true });
  await writeFile(join('studies', topic + '.json'), JSON.stringify(state, null, 2) + '\n');
}
await mkdir('reports', { recursive: true });
await writeFile('reports/run-' + id.padStart(14, '0') + '-' + attempt + '.md', report, {
  flag: 'wx',
});
