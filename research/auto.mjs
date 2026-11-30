import { execFileSync } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { askPi } from './pi.mjs';
import { evidence, loadAgenda, nextAction } from './agenda.mjs';
import { runTopic } from './topic-study.mjs';

const [data, out] = process.argv.slice(2);
const topics = await loadAgenda(data, process.env.STUDY_KEY);
const action = nextAction(topics, process.env.STUDY_RESTART === 'true');
if (action.mode === 'idle') throw Error('No eligible question');
async function pick(prompt, field, options, explain = false) {
  const properties = {
    [field]: { type: typeof options[0] === 'number' ? 'integer' : 'string', enum: options },
  };
  if (explain)
    properties.prediction = { type: 'string', enum: ['replace-baseline', 'retain-baseline'] };
  const schema = {
    type: 'object',
    properties,
    required: Object.keys(properties),
    additionalProperties: false,
  };
  let issue = '';
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const answer = await askPi(prompt + issue, process.env, {
        schema,
        search: false,
        timeout: 65000,
      });
      const choice = JSON.parse(answer.slice(answer.indexOf('{'), answer.lastIndexOf('}') + 1));
      if (
        !options.includes(choice[field]) ||
        (explain && !properties.prediction.enum.includes(choice.prediction))
      )
        throw Error('Invalid choice');
      return choice;
    } catch (e) {
      issue = '\n請依 schema 選擇一個有效選項。' + e.message.slice(0, 120);
    }
  }
  throw Error('Pi selection failed: ' + issue);
}
let topic = action.topics[0],
  selection = topic.state?.selection;
if (action.mode === 'select') {
  const history = evidence(topics);
  const menu = [];
  for (const t of action.topics) {
    const code = await readFile(t.source, 'utf8'),
      pos = Math.max(0, code.indexOf(t.evidence || 'export async function list'));
    menu.push({
      id: t.id,
      question: t.title,
      metric: t.metric,
      followup: t.reason,
      parents: t.parents,
      code: code.slice(pos, pos + 240),
    });
  }
  const choice = await pick(
    '你負責為 unlinux 選下一個尚待研究的效能問題。依已結案研究與程式碼選出一個候選，' +
      '預測同一題內候選策略會取代起始策略（replace-baseline）或保留起始策略（retain-baseline），寫入 prediction。\n已有實測：' +
      JSON.stringify(history).slice(-5000) +
      '\n候選：' +
      JSON.stringify(menu),
    'topic',
    action.topics.map((t) => t.id),
    true,
  );
  topic = action.topics.find((t) => t.id === choice.topic);
  selection = {
    prediction: choice.prediction,
    reason: topic.reason,
    parents: topic.parents,
    history: history.map((h) => ({ topic: h.topic, status: h.status, report: h.report })),
    selectedBy: 'Pi',
  };
}
console.log('Topic', action.mode, topic.id);
const checkpoint = join(data, 'studies', topic.id + '.json');
const statePath = join(out, 'study.json'),
  reportPath = join(out, 'report.md');
let state, md;
if (topic.id === 'file-index') {
  execFileSync(process.execPath, ['research/study.mjs', checkpoint, out, data], {
    stdio: 'inherit',
  });
  state = JSON.parse(await readFile(statePath, 'utf8'));
  md = await readFile(reportPath, 'utf8');
} else {
  state =
    action.mode === 'resume'
      ? topic.state
      : {
          key: topic.key,
          status: 'open',
          best: 1,
          rounds: [],
          failures: 0,
          sha: process.env.GITHUB_SHA || 'local',
        };
  md = await runTopic(topic, state, pick);
}
state.topic = topic.id;
if (selection) {
  state.selection = selection;
  const refs = selection.history.filter((h) => /^run-\d+-\d+$/.test(h.report));
  const baseline = topic.id === 'file-index' ? 8 : 1;
  md += '\n## 自動選題\n\n';
  if (selection.prediction) {
    const expectsChange = selection.prediction === 'replace-baseline';
    md +=
      'Pi 的事前預測：在此工作量下，研究結案時將' +
      (expectsChange ? '採用其他策略取代' : '保留') +
      '起始寬度 ' +
      baseline +
      '。\n\n';
    if (state.status === 'converged')
      md +=
        '驗證結果：保留寬度 ' +
        state.best +
        '，' +
        ((state.best !== baseline) === expectsChange ? '符合' : '未符合') +
        '事前預測。\n\n';
  } else if (selection.hypothesis) {
    const text = selection.hypothesis.replace(/\s+/g, ' ').replace(/[<>\[\]*_`#!|~\\]/g, '');
    md += '早期選題備註（自由文字）：\n\n> ' + text + '\n\n';
  }
  md +=
    '[選題參考的專案程式](https://github.com/' +
    process.env.GITHUB_REPOSITORY +
    '/blob/' +
    (process.env.GITHUB_SHA || 'main') +
    '/' +
    topic.source +
    ')\n';
  if (selection.reason) md += '\n追問題目的依據：' + selection.reason + '\n';
  for (const h of refs)
    md +=
      '\n- [' +
      h.topic +
      ' 的研究報告](https://github.com/' +
      process.env.GITHUB_REPOSITORY +
      '/blob/research-data/reports/' +
      h.report +
      '.md)\n';
}
await writeFile(reportPath, md);
await writeFile(statePath, JSON.stringify(state, null, 2) + '\n');
