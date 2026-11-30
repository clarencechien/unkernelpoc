// The preflight uses only Node built-ins so an exhausted agenda can skip setup and inference.
import { createHash } from 'node:crypto';
import { appendFile, readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

export const families = {
  preview: {
    title: '預覽靜態資源的 HTTP 併發讀取',
    source: 'public/snapshot.js',
    evidence: 'vm.fetch(url.href)',
    metric: '讀完並核對所有 HTTP 回應所需的毫秒數',
  },
  editor: {
    title: '編輯器開啟多個文字檔的批次讀取',
    source: 'public/guest.js',
    evidence: 'export const readText',
    metric: '從客體讀回全部文字並還原各檔內容所需的毫秒數',
  },
  folders: {
    title: '工作區多個目錄的併發列舉',
    source: 'public/guest.js',
    evidence: 'export async function list',
    metric: '取得各目錄並核對檔案名稱與類型所需的毫秒數',
  },
};
export const profiles = { compact: 12, large: 48 };
const terminal = new Set(['converged', 'inconclusive']);
function derivedCount(id, family) {
  const match = /^(preview|editor|folders)-n([1-9][0-9]{0,2})$/.exec(id);
  if (match?.[1] === family && +match[2] >= 12 && +match[2] <= 192) return +match[2];
}
export const validId = (id) =>
  id === 'file-index' ||
  Object.keys(families).some(
    (f) => Object.keys(profiles).some((p) => id === f + '-' + p) || derivedCount(id, f),
  );
function scenario(def, family, key, profile, count) {
  return {
    ...def,
    family,
    profile,
    count,
    key,
    id: family + '-' + profile,
    title: def.title + '（' + count + (family === 'folders' ? ' 個目錄' : ' 個檔案') + '）',
  };
}

// A changed winner warrants a crossover test. A speedup at the largest size warrants a
// scale test. Each follow-up varies one dimension and keeps links to its measured parents.
export function followups(topics) {
  const ideas = [];
  for (const family of Object.keys(families)) {
    const studied = topics
      .filter(
        (t) =>
          t.family === family &&
          t.state?.key === t.key &&
          terminal.has(t.state.status) &&
          t.state.rounds.length,
      )
      .sort((a, b) => a.count - b.count);
    function add(count, parents, reason) {
      if (topics.some((t) => t.family === family && t.count === count)) return;
      const t = scenario(families[family], family, parents[0].key, 'n' + count, count);
      ideas.push({ ...t, parents: parents.map((p) => p.id), reason });
    }
    for (let i = 1; i < studied.length; i++) {
      const a = studied[i - 1],
        b = studied[i];
      if (
        b.count - a.count >= 8 &&
        (a.state.best !== b.state.best || a.state.status !== b.state.status)
      )
        add(
          Math.floor((a.count + b.count) / 2),
          [a, b],
          '相鄰規模的勝出寬度或結論不同，測試兩者之間的規模。',
        );
    }
    const last = studied.at(-1);
    if (last && last.state.status === 'converged' && last.state.best > 1 && last.count < 192)
      add(Math.min(last.count * 2, 192), [last], '最大已測規模仍受益於批次或併發，擴大規模驗證。');
  }
  return ideas;
}

export async function loadAgenda(data, legacyKey) {
  const topics = [
    {
      id: 'file-index',
      family: 'index',
      title: '大型專案檔案索引',
      source: 'public/guest.js',
      key: legacyKey,
    },
  ];
  let files = [];
  try {
    files = await readdir(join(data, 'studies'));
  } catch (e) {
    if (e.code !== 'ENOENT') throw e;
  }
  for (const [family, def] of Object.entries(families)) {
    const hash = createHash('sha256');
    for (const path of new Set([
      'research/agenda.mjs',
      'research/topic-bench.mjs',
      'research/topic-study.mjs',
      'public/kernel.js',
      'public/guest.js',
      'package-lock.json',
      def.source,
    ]))
      hash.update(await readFile(path));
    if (family === 'preview') hash.update(await readFile('public/vendor/httpd.gz'));
    const key = hash.digest('hex');
    for (const [profile, count] of Object.entries(profiles))
      topics.push(scenario(def, family, key, profile, count));
    for (const file of files.filter((f) => f.endsWith('.json'))) {
      const count = derivedCount(file.slice(0, -5), family);
      if (count) topics.push(scenario(def, family, key, 'n' + count, count));
    }
  }
  for (const topic of topics) {
    try {
      topic.state = JSON.parse(await readFile(join(data, 'studies', topic.id + '.json'), 'utf8'));
    } catch (e) {
      if (e.code !== 'ENOENT') throw e;
    }
  }
  return topics;
}

export function nextAction(topics, restart = false) {
  const open = topics.find((t) => t.state?.status === 'open' && t.state.key === t.key);
  if (open) return { mode: restart ? 'restart' : 'resume', topics: [open] };
  const pending = topics.filter(
    (t) => !t.state || t.state.key !== t.key || !terminal.has(t.state.status),
  );
  if (!pending.length) {
    const ideas = followups(topics);
    if (ideas.length) return { mode: 'select', topics: ideas };
    return { mode: restart ? 'select' : 'idle', topics: restart ? topics : [] };
  }
  const covered = new Set(
    topics
      .filter((t) => t.state?.key === t.key && terminal.has(t.state.status))
      .map((t) => t.family),
  );
  const fresh = pending.filter((t) => !covered.has(t.family));
  return { mode: 'select', topics: fresh.length ? fresh : pending };
}

export function evidence(topics) {
  return topics
    .filter((t) => t.state)
    .map((t) => {
      const s = t.state,
        last = s.rounds.at(-1);
      return {
        topic: t.id,
        status: s.status,
        rounds: s.rounds.length,
        retained: s.best,
        report:
          s.lastReport || (last?.run ? 'run-' + String(last.run).padStart(14, '0') + '-1' : null),
        timings: last?.samples,
        verdict: last?.verdict,
      };
    });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const manual = process.env.RESEARCH_TOPIC !== 'auto';
  const active =
    manual ||
    nextAction(
      await loadAgenda(process.argv[2], process.env.STUDY_KEY),
      process.env.STUDY_RESTART === 'true',
    ).mode !== 'idle';
  await appendFile(process.env.GITHUB_OUTPUT, 'active=' + active + '\n');
  console.log(
    active ? 'Research work available' : 'All available questions have a terminal checkpoint',
  );
}
