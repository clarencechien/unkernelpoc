import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { loadAgenda, nextAction, validId, followups } from '../agenda.mjs';

test('legacy closure selects a new family, resumes open work, preserves checkpoints and idles only after exhaustion', async () => {
  const data = await mkdtemp(join(tmpdir(), 'unlinux-agenda-'));
  try {
    await mkdir(join(data, 'studies'));
    await mkdir(join(data, 'out'));
    const legacy = { key: 'existing', status: 'converged', rounds: [], best: 512 };
    const path = join(data, 'studies/file-index.json');
    await writeFile(path, JSON.stringify(legacy));
    const topics = await loadAgenda(data, 'existing');
    const first = nextAction(topics);
    assert.equal(first.mode, 'select');
    assert.equal(first.topics.length, 6);
    assert.ok(!first.topics.some((t) => t.id === 'file-index'));
    const t = first.topics[0];
    const state = { topic: t.id, key: t.key, status: 'open', rounds: [], best: 1 };
    await writeFile(join(data, 'out/study.json'), JSON.stringify(state));
    await writeFile(join(data, 'out/report.md'), '# test\n');
    execFileSync(
      process.execPath,
      [new URL('../publish.mjs', import.meta.url).pathname, join(data, 'out')],
      {
        cwd: data,
        stdio: 'inherit',
        env: { ...process.env, GITHUB_RUN_ID: '123', GITHUB_RUN_ATTEMPT: '1' },
      },
    );
    assert.deepEqual(JSON.parse(await readFile(path)), legacy);
    const updated = await loadAgenda(data, 'existing');
    assert.equal(nextAction(updated).topics[0].id, t.id);
    assert.equal(nextAction(updated).mode, 'resume');
    for (const topic of updated)
      topic.state = { key: topic.key, status: 'inconclusive', rounds: [] };
    assert.equal(nextAction(updated).mode, 'idle');
    assert.equal(nextAction(updated, true).mode, 'select');
    updated[2].key = 'new measurement';
    assert.deepEqual(nextAction(updated).topics, [updated[2]]);
    assert.equal(validId('../other'), false);
  } finally {
    await rm(data, { recursive: true, force: true });
  }
});

test('measured outcomes generate a crossover question and a larger scale question once', () => {
  const topics = [12, 48].map((count, i) => ({
    id: 'preview-' + count,
    family: 'preview',
    count,
    key: 'v',
    state: { key: 'v', rounds: [{}], status: 'converged', best: i ? 8 : 2 },
  }));
  const ideas = followups(topics);
  assert.deepEqual(
    ideas.map((t) => t.id),
    ['preview-n30', 'preview-n96'],
  );
  assert.deepEqual(ideas[0].parents, ['preview-12', 'preview-48']);
  assert.ok(validId(ideas[1].id));
  assert.deepEqual(followups([...topics, ...ideas]), []);
  assert.equal(validId('preview-n193'), false);
});
