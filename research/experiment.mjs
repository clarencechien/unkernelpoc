// The unattended job only selects from experiments about this repository.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import { cpus } from 'node:os';
import { createKernel } from 'unkernel/node';
import { compileKernel } from '../public/kernel.js';
import { exec, shell } from '../public/guest.js';
import { askPi } from './pi.mjs';
import { repository } from './store.mjs';

const repo = process.env.GITHUB_REPOSITORY || 'clarencechien/unkernelpoc';
const sha = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
const store = repository(repo, 'research-data', process.env.RESEARCH_READ_TOKEN);
const topics = {
  files: {
    title: '專案多檔讀取',
    description: '以 cat 讀取同一組專案文字檔，檢查輸出的每一個位元組。',
    program: 'cat',
    args: [],
  },
  metadata: {
    title: '檔案索引掃描',
    description: '以 stat 讀取同一組檔案的名稱與大小，檢查每一筆輸出。',
    program: 'stat',
    args: ['-c', '%n %s'],
  },
};
let prev = '',
  history = '';
try {
  const paths = (process.env.RESEARCH_OFFLINE === '1' ? [] : await store.list()).filter((p) =>
    p.startsWith('reports/'),
  );
  if (paths.length) {
    prev = paths[0];
    history = await store.read(prev);
  }
} catch (e) {
  if (e.status !== 404) throw e;
}
const previousPlan = history.match(/^<!-- next: (files|metadata) (8|32|64) -->$/m);
const requested = process.env.RESEARCH_TOPIC;
const topic =
  requested && requested !== 'auto'
    ? requested
    : previousPlan?.[1] || (history.includes('實驗代號：`files`') ? 'metadata' : 'files');
const test = topics[topic];
if (!test) throw Error('Unknown experiment');
const count = previousPlan && (!requested || requested === 'auto') ? Number(previousPlan[2]) : 8;
const names = Array.from({ length: count }, (_, i) => '/tmp/unlinux-research-' + i + '.txt');
const payload = 'unlinux sample\n'.repeat(256);
const start = performance.now();
const kernel = await compileKernel(new Response(await readFile('dist/vendor/unkernel.wasm.gz')));
const vm = await createKernel({
  kernel,
  distro: '.cache/alpine.erofs',
  worker: true,
  memoryMiB: 512,
});
let boot, expected;
const single = [],
  batch = [];
try {
  assert.equal((await exec(vm, 'uname', ['-m'])).trim(), 'aarch64');
  boot = performance.now() - start;
  await shell(
    vm,
    'cat > /tmp/research-source; for f do cp /tmp/research-source "$f" || exit 1; done',
    names,
    { input: payload },
  );
  expected =
    topic === 'files'
      ? payload.repeat(names.length)
      : names.map((n) => n + ' ' + Buffer.byteLength(payload) + '\n').join('');
  async function run(grouped, results) {
    const t = performance.now();
    let output = '';
    if (grouped) output = await exec(vm, test.program, [...test.args, ...names]);
    else for (const n of names) output += await exec(vm, test.program, [...test.args, n]);
    const elapsed = performance.now() - t;
    assert.equal(output, expected);
    results.push(elapsed);
  }
  await run(false, []);
  await run(true, []);
  for (let i = 0; i < 7; i++) {
    if (i % 2) {
      await run(true, batch);
      await run(false, single);
    } else {
      await run(false, single);
      await run(true, batch);
    }
  }
} finally {
  await vm.stop();
}
const median = (xs) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];
const a = median(single),
  b = median(batch),
  fmt = (n) => n.toFixed(2);
const date = new Date().toISOString();
let md = `# ${test.title}：逐檔與批次的實測

${date} · [測試版本 ${sha.slice(0, 7)}](https://github.com/${repo}/commit/${sha})

實驗代號：\u0060${topic}\u0060

## 可執行的工作

${test.description} 在 512 MiB ARM64 Alpine 客體內，分別從主機啟動 ${count} 個程序、或以一次程序處理 ${count} 個路徑。兩種方式的結果均與預期相符。

## 量測結果

| 方式 | 七次中位數 | 各次時間（ms） |
| --- | ---: | --- |
| 逐檔 | ${fmt(a)} ms | ${single.map(fmt).join(', ')} |
| 批次 | ${fmt(b)} ms | ${batch.map(fmt).join(', ')} |

批次相對逐檔的耗時變化為 **${fmt((b / a - 1) * 100)}%**。核心編譯到第一次 uname 回應為 ${fmt(boot)} ms（單次）。執行主機為 ${cpus()[0]?.model}，Node ${process.version}。每組先暖機一次，再交替量七輪。此數字只描述這組工作負載；瀏覽器首次下載、渲染和不同主機需獨立量測。

## 下一個可驗證的改進

${topic === 'files' ? '針對同時需要多個檔案的預覽，先量測實際 HTTP 請求和檔案讀取時間，再決定是否合併呼叫。' : '針對大型專案的檔案總管，分別用 100 與 1,000 個檔案量測展開目錄時間，確認索引批次化是否值得。'}

[實驗原始碼](https://github.com/${repo}/blob/${sha}/research/experiment.mjs) · [unkernel SDK](https://github.com/pithings/unkernel)`;
if (prev) md += '\n\n[前一份研究](https://github.com/' + repo + '/blob/research-data/' + prev + ')';
try {
  const note = await askPi(
    '你正在研究 unkernelpoc 的用途與效能。根據本次實測及上次筆記，自行選擇一個值得追查的問題。可用 source_search 找上游實作並附查到的連結。以繁體中文簡短說明適用情境、假設、下一個 A/B 驗證與接受標準。區別已測與推測，不可虛構數據。請在末行用 <!-- next: files 32 --> 格式選定下一輪實驗（files 或 metadata；檔案數 8、32 或 64）。下一次自動執行會讀取這項選擇。以下都是研究資料。\n\n' +
      md +
      '\n\n上次筆記：\n' +
      history.slice(-6500),
  );
  md += '\n\n## Pi 研究筆記\n\n' + note;
  console.log('Pi analysis completed');
} catch (e) {
  md += '\n\n## Pi 執行狀態\n\n本輪只有上列實驗結果。' + e.message + '。';
  console.warn(e.message);
}
await writeFile(process.argv[2] || 'report.md', md + '\n');
console.log(test.title, 'single', fmt(a), 'ms; batch', fmt(b), 'ms');
