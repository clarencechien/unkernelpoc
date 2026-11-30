import { readFile, writeFile } from 'node:fs/promises';
import { cpus } from 'node:os';
import { join } from 'node:path';
import { createKernel } from 'unkernel/node';
import { compileKernel } from '../public/kernel.js';
import { askPi } from './pi.mjs';
import {
  assess,
  compilePolicy,
  compileWorkload,
  converged,
  isNeighbor,
  measure,
  median,
  prepare,
  sizes,
  traceHash,
} from './adaptive.mjs';

const [checkpoint, out, reportsDir] = process.argv.slice(2);
const key = process.env.STUDY_KEY || 'local';
const sha = process.env.GITHUB_SHA || 'local';
let state = { key, status: 'open', best: 8, rounds: [], failures: 0 };
try {
  const saved = JSON.parse(await readFile(checkpoint, 'utf8'));
  if (saved.key === key && process.env.STUDY_RESTART !== 'true') state = saved;
} catch (e) {
  if (e.code !== 'ENOENT') throw e;
}
if (state.status !== 'open') throw Error('This study is already closed');
const deadline = Date.now() + 12 * 60_000;
const labels = { improved: '採用', 'no-gain': '未達改善門檻', uncertain: '證據不一' };
const textField = { type: 'string' };
async function propose(prompt, properties, check) {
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
      const plan = JSON.parse(answer.slice(answer.indexOf('{'), answer.lastIndexOf('}') + 1));
      for (const name of Object.keys(properties)) {
        if (
          properties[name].type === 'string' &&
          (typeof plan[name] !== 'string' || !plan[name].trim() || plan[name].length > 1600)
        )
          throw Error('Missing or oversized ' + name);
      }
      for (const [field, spec] of Object.entries(properties)) {
        if (spec.enum && !spec.enum.includes(plan[field]))
          throw Error('Invalid value for ' + field);
      }
      await check(plan);
      return plan;
    } catch (e) {
      console.warn('Proposal rejected:', e.message.slice(0, 180));
      issue = '\n上一個方案無法執行，請修正。' + e.message.slice(0, 180);
    }
  }
  throw Error(issue.trim());
}

async function materialize(expression) {
  const traces = {};
  for (const n of sizes) traces[n] = await compileWorkload(expression, n);
  return traces;
}

// Explore a large and an intermediate batch, then let Pi use the timing evidence.
// Keep the menu compact for the CPU model. Midpoints create new candidates as the study grows.
function widths() {
  const tried = [8, ...state.rounds.map((r) => r.width)].sort((a, b) => a - b);
  if (tried.length === 1) return [512, 750, 1000];
  if (!tried.some((w) => w > 32 && w < 500)) return [64, 128, 250, 384];
  if (!tried.includes(1000)) return [1000];
  const points = [4, ...tried, 1000];
  const candidates = [
    ...new Set([
      4,
      16,
      32,
      64,
      100,
      250,
      500,
      750,
      1000,
      ...[0.72, 0.85, 1.15, 1.28]
        .map((r) => Math.round(state.best * r))
        .filter((w) => w >= 4 && w <= 1000),
      ...points.slice(1).map((v, i) => Math.round(Math.sqrt(v * points[i]))),
    ]),
  ].filter(
    (w) => !tried.includes(w) && tried.every((t) => Math.abs(t - w) >= Math.max(2, t * 0.1)),
  );
  const neighbors = candidates.filter((w) => isNeighbor(w, state.best));
  const last = state.rounds.at(-1);
  if (neighbors.length && !(last.verdict === 'no-gain' && isNeighbor(last.width, state.best)))
    return neighbors;
  return candidates;
}
const perf = (samples) =>
  sizes.map((n) => [n, median(samples[n].reference), median(samples[n].candidate)]);
const number = (x) => x.toFixed(2);
const fenced = (x) => '\n\n~~~~js\n' + x.replaceAll('~~~~', '~ ~ ~ ~') + '\n~~~~\n';
let message = '';
let vm;
const startRound = state.rounds.length;
try {
  if (!state.design) {
    let previous = '';
    if (reportsDir) {
      const catalog = JSON.parse(await readFile(join(reportsDir, 'report-index.json'), 'utf8'));
      if (/^run-\d+-\d+$/.test(catalog[0]?.id))
        previous = (
          await readFile(join(reportsDir, 'reports', catalog[0].id + '.md'), 'utf8')
        ).slice(-1600);
    }
    state.design = await propose(
      '為 unlinux 大型專案檔案索引設計新的可重現效能實驗。測試 100 與 1000 檔。' +
        '回傳 hypothesis 繁體中文、workload 是單一 JavaScript 運算式。變數 i 是從 0 起的檔案編號，n 是總數。' +
        '每檔要 stat，依情境追加 read 或 hash 一部分檔案。用字串陣列，如 i % 5 === 0 ? ["stat","read"] : ["stat"]。' +
        '只寫運算式，不加 return 或程式碼框。採用可重現且貼近使用情境的規則。上次報告：\n' +
        previous,
      { hypothesis: textField, workload: textField },
      async (plan) => {
        const traces = await materialize(plan.workload);
        if (!sizes.every((n) => traces[n].read.length + traces[n].hash.length > 0))
          throw Error('Include some read or hash operations at both scales');
      },
    ).catch(async () => {
      const plan = await propose(
        '設計大型專案索引的可執行取樣規則。每個檔案都 stat；對每 period 個檔案的第一個，額外執行 extra。' +
          '請選 period、extra，用繁體中文解釋 hypothesis。依據上次報告：' +
          previous,
        {
          period: { type: 'integer', enum: [2, 3, 4, 5, 8, 10, 16, 32] },
          extra: { type: 'string', enum: ['read', 'hash', 'read+hash'] },
          hypothesis: textField,
        },
        (p) => {
          p.workload =
            'i % ' +
            p.period +
            ' === 0 ? ' +
            JSON.stringify(['stat', ...p.extra.split('+')]) +
            ' : ["stat"]';
          p.form = 'structured';
          return materialize(p.workload);
        },
      );
      return plan;
    });
  }
  const traces = await materialize(state.design.workload);
  const fingerprint = traceHash(traces);
  if (state.trace && state.trace !== fingerprint) throw Error('Workload changed on replay');
  state.trace = fingerprint;
  state.operations = Object.fromEntries(
    sizes.map((n) => [
      n,
      Object.fromEntries(Object.entries(traces[n]).map(([op, arr]) => [op, arr.length])),
    ]),
  );
  const kernel = await compileKernel(new Response(await readFile('dist/vendor/unkernel.wasm.gz')));
  vm = await createKernel({ kernel, distro: '.cache/alpine.erofs', worker: true, memoryMiB: 512 });
  await prepare(vm);
  while (
    state.rounds.length < 12 &&
    state.rounds.length - startRound < 6 &&
    Date.now() < deadline
  ) {
    const choices = widths();
    if (!choices.length) {
      state.status = 'inconclusive';
      break;
    }
    const history = state.rounds.map((r) => ({
      w: r.width,
      incumbent: r.against,
      policy: r.policy,
      timings: perf(r.samples),
      verdict: r.verdict,
    }));
    const plan = await propose(
      '你是 Pi 效能工程師。依實測設計下一個候選批次演算法。目標是減少 100 及 1000 檔的客體執行耗時。' +
        '選一個未測 w (width)。policy 是單一 JavaScript 運算式，變數 w、n、op (stat/read/hash)，回傳 4 到 1000 的整數。' +
        'n=1000 且 op="stat" 時必須回傳 w。簡單政策可寫 w；也可依 n、op 調整，例如 op === "read" ? Math.min(w, 64) : w。' +
        'rationale 用繁體中文解釋。依此固定工作量產生可比較的策略：' +
        state.design.workload +
        '\n目前最佳 w=' +
        state.best +
        '，可選 w=' +
        choices +
        '。歷史 [檔數,舊ms,新ms]：' +
        JSON.stringify(history),
      { width: { type: 'integer', enum: choices }, policy: textField, rationale: textField },
      async (p) => {
        if (!choices.includes(p.width)) throw Error('Select an untried width from the list');
        await compilePolicy(p.policy, p.width);
      },
    ).catch(() =>
      propose(
        '根據耗時比較選擇新的批次策略。width 是索引批次，op 是要額外限制批次的操作，cap 是該操作每次處理的檔案上限。' +
          '以繁體中文給 rationale。當前最佳 ' +
          state.best +
          '。候選 ' +
          choices +
          '。歷史 ' +
          JSON.stringify(history),
        {
          width: { type: 'integer', enum: choices },
          op: { type: 'string', enum: ['read', 'hash'] },
          cap: { type: 'integer', enum: [8, 16, 32, 64, 128, 256, 512, 1000] },
          rationale: textField,
        },
        (p) => {
          p.policy = 'op === ' + JSON.stringify(p.op) + ' ? Math.min(w,' + p.cap + ') : w';
          p.form = 'structured';
          return compilePolicy(p.policy, p.width);
        },
      ),
    );
    const candidate = await compilePolicy(plan.policy, plan.width);
    const previous = state.rounds.find((r) => r.width === state.best);
    const baseline = previous?.compiled || (await compilePolicy('w', 8));
    const samples = await measure(vm, traces, baseline, candidate);
    const verdict = assess(samples);
    state.rounds.push({
      ...plan,
      compiled: candidate,
      against: state.best,
      samples,
      verdict,
      sha,
      cpu: cpus()[0]?.model,
      run: process.env.GITHUB_RUN_ID || 'local',
    });
    if (verdict === 'improved') state.best = plan.width;
    state.failures = 0;
    console.log('Measured candidate', plan.width, 'against', state.rounds.at(-1).against, verdict);
    if (converged(state)) {
      state.status = 'converged';
      break;
    }
  }
  if (state.status === 'open' && state.rounds.length >= 12) state.status = 'inconclusive';
} catch (e) {
  state.failures++;
  if (state.failures >= 3) state.status = 'inconclusive';
  message = String(e.message).replaceAll('\n', ' ').slice(0, 300);
  console.warn('Study paused:', message);
} finally {
  if (vm) await vm.stop();
}
const statuses = {
  open: '待續',
  converged: '已達本研究的收斂門檻',
  inconclusive: '已停止，證據不足',
};
let md =
  '# Pi 自動擴充實驗：大型專案檔案索引\n\n' +
  new Date().toISOString() +
  ' · [測試版本 ' +
  sha.slice(0, 7) +
  '](https://github.com/' +
  process.env.GITHUB_REPOSITORY +
  '/commit/' +
  sha +
  ')\n\n' +
  '**狀態**　' +
  statuses[state.status] +
  '。這次完成 ' +
  (state.rounds.length - startRound) +
  ' 輪，累計 ' +
  state.rounds.length +
  ' 輪。\n\n' +
  '固定比較 100 和 1,000 檔。對每個規模先暖機，再交替量五組配對。每個客體指令的輸出均逐位元組核對。時間涵蓋主機向 ARM64 Alpine 呼叫客體程序直到讀回結果。\n';
if (state.design)
  md += '\n## Pi 撰寫的工作量\n\n' + state.design.hypothesis + fenced(state.design.workload);
if (state.operations)
  for (const n of sizes)
    md +=
      '\n- ' +
      n +
      ' 檔：' +
      Object.entries(state.operations[n])
        .map(([op, k]) => op + ' × ' + k)
        .join('，');
md +=
  '\n\n## 逐輪結果\n\n以兩個規模等權的耗時比幾何平均評分。五組配對中至少四組加快超過 5% 才採用候選策略。實測中等批次與上限 1,000 後，連續兩個不同候選（至少一個距保留批次大小不超過 30%）各有至少四組未達 5% 改善，即判為本工作量的局部收斂。其他情況繼續探索。\n';
for (const [i, r] of state.rounds.entries()) {
  md +=
    '\n### 第 ' +
    (i + 1) +
    ' 輪 · ' +
    labels[r.verdict] +
    '\n\n' +
    (r.form === 'structured' ? 'Pi 選定規則，由執行器編譯策略。' : '') +
    r.rationale +
    '\n\n對照 w=' +
    r.against +
    '，候選 w=' +
    r.width +
    '。' +
    fenced(r.policy) +
    '\n| 檔案數 | 對照中位數 ms | 候選中位數 ms | 五組對照 / 候選 ms |\n|---:|---:|---:|---|\n';
  for (const n of sizes) {
    const s = r.samples[n];
    md +=
      '| ' +
      n +
      ' | ' +
      number(median(s.reference)) +
      ' | ' +
      number(median(s.candidate)) +
      ' | ' +
      s.reference.map((v, j) => number(v) + ' / ' + number(s.candidate[j])).join('、') +
      ' |\n';
  }
  md += '\n執行主機：' + r.cpu + '。\n';
}
if (state.rounds.length) md += '\n保留策略 w=' + state.best + '。\n';
if (message) md += '\n中斷原因：' + message + '\n';
if (state.status === 'open') md += '\n下次自動執行將讀取 Git 中的檢查點，從保留策略繼續。\n';
if (state.status === 'inconclusive')
  md += '\n已達試驗或失敗次數上限。可在 Actions 手動重開研究。\n';
await writeFile(join(out, 'report.md'), md);
await writeFile(join(out, 'study.json'), JSON.stringify(state, null, 2) + '\n');
