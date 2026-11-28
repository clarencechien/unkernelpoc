import { readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const root = process.argv[2];
const reports = [];
for (const file of await readdir(join(root, 'reports'))) {
  const match = /^run-(\d+)-(\d+)\.md$/.exec(file);
  if (!match) continue;
  const body = await readFile(join(root, 'reports', file), 'utf8');
  reports.push({
    id: file.slice(0, -3),
    title: body.match(/^# (.+)$/m)?.[1] || file,
    date: body.match(/^\d{4}-\d{2}-\d{2}T[\d:.]+Z/m)?.[0] || '',
  });
}
reports.sort((a, b) => b.id.localeCompare(a.id, 'en', { numeric: true }));
await writeFile(join(root, 'report-index.json'), JSON.stringify(reports, null, 2) + '\n');
