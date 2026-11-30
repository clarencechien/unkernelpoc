import { readFile } from 'node:fs/promises';
import { createKernel } from 'unkernel/node';
import { compileKernel } from '../public/kernel.js';
import { median } from './adaptive.mjs';
import { compare, workload } from './topic-bench.mjs';

export async function runTopic(topic, state, pick) {
  const start = state.rounds.length;
  const options = [1, 2, 4, 8];
  let vm,
    message = '';
  try {
    const kernel = await compileKernel(
      new Response(await readFile('dist/vendor/unkernel.wasm.gz')),
    );
    vm = await createKernel({
      kernel,
      distro: '.cache/alpine.erofs',
      worker: true,
      memoryMiB: 512,
    });
    const run = await workload(vm, topic);
    while (state.status === 'open' && state.rounds.length - start < 6) {
      const tried = new Set([1, ...state.rounds.map((r) => r.width)]);
      const remaining = options.filter((w) => !tried.has(w));
      const confirmation = !remaining.length;
      // Validate the retained policy on fresh paired samples against its strongest challenger.
      const margins = new Map();
      for (const r of state.rounds) {
        const ratio = median(r.samples.candidate.map((v, i) => v / r.samples.reference[i]));
        if (r.against === state.best) margins.set(r.width, ratio);
        if (r.width === state.best) margins.set(r.against, 1 / ratio);
      }
      const width = confirmation
        ? [...margins].sort((a, b) => a[1] - b[1])[0][0]
        : remaining.length === 1
          ? remaining[0]
          : (
              await pick(
                '依照這個 unlinux 實驗和歷史數據選下一個尚未測的寬度。' +
                  topic.title +
                  '。' +
                  JSON.stringify(
                    state.rounds.map((r) => [
                      r.against,
                      r.width,
                      r.verdict,
                      median(r.samples.reference),
                      median(r.samples.candidate),
                    ]),
                  ),
                'width',
                remaining,
              )
            ).width;
      const against = state.best;
      const result = await compare(run, against, width);
      state.rounds.push({ against, width, confirmation, ...result });
      if (result.verdict === 'improved') state.best = width;
      if (confirmation && result.verdict === 'no-gain') state.status = 'converged';
      if (state.status === 'open' && state.rounds.length >= 8) state.status = 'inconclusive';
      state.failures = 0;
      console.log(topic.id, against, width, result.verdict, state.status);
    }
  } catch (e) {
    message = e.message.slice(0, 220);
    state.failures++;
    if (state.failures >= 3) state.status = 'inconclusive';
    console.warn('Topic paused:', message);
  } finally {
    if (vm) await vm.stop();
  }

  const word = { open: '待續', converged: '本次候選已收斂', inconclusive: '證據不足' };
  const result = { improved: '採用候選', 'no-gain': '未達改善門檻', uncertain: '配對結果不一致' };
  let md =
    '# ' +
    topic.title +
    '\n\n' +
    new Date().toISOString() +
    ' · [測試版本 ' +
    state.sha.slice(0, 7) +
    '](https://github.com/' +
    process.env.GITHUB_REPOSITORY +
    '/commit/' +
    state.sha +
    ')\n\n' +
    '**狀態**　' +
    word[state.status] +
    '。這次完成 ' +
    (state.rounds.length - start) +
    ' 輪，累計 ' +
    state.rounds.length +
    ' 輪。\n\n' +
    '**量測項目**　' +
    topic.metric +
    '。' +
    (topic.family === 'folders'
      ? '每個目錄含兩個檔案和一個子目錄。'
      : '每個測試檔案含 4 KiB 填充及檔案編號。') +
    '使用 512 MiB ARM64 Alpine 客體。\n\n每個寬度先暖機，再交替量五組配對；四組以上加快超過 5% 才採用。測過 1、2、4、8 後，對保留策略與最接近的已比較對手重新量測，確認未達改善門檻才結案。\n\n' +
    '| 階段 | 對照寬度 | 候選寬度 | 對照中位數 ms | 候選中位數 ms | 對照 / 候選 ms（五組） | 結果 |\n|---|---:|---:|---:|---:|---|---|\n';
  for (const r of state.rounds) {
    const a = r.samples.reference,
      b = r.samples.candidate;
    md +=
      '| ' +
      [
        r.confirmation ? '重新驗證' : '探索',
        r.against,
        r.width,
        median(a).toFixed(2),
        median(b).toFixed(2),
        a.map((v, i) => v.toFixed(2) + ' / ' + b[i].toFixed(2)).join('、'),
        result[r.verdict],
      ].join(' | ') +
      ' |\n';
  }
  if (state.rounds.length) md += '\n目前保留寬度 ' + state.best + '。\n';
  if (message) md += '\n本次中斷原因：' + message + '。\n';
  return md;
}
