// Pi writes the file workload in JavaScript. Only the resulting operation list crosses
// from QuickJS into the benchmark runner. Each real guest command has its own oracle.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { getQuickJS } from 'quickjs-emscripten';
import { exec, shell } from '../public/guest.js';

export const sizes = [100, 1000];
const ops = {
  stat: ['stat', '-c', '%n %s'],
  read: ['cat'],
  hash: ['sha256sum'],
};
const digest = (data) => createHash('sha256').update(data).digest('hex');
const path = (i) => '/tmp/pi-study/f' + i;
const contents = (i) => 'unlinux file ' + i + '\n';
const oracle = {
  stat: (i) => path(i) + ' ' + Buffer.byteLength(contents(i)) + '\n',
  read: contents,
  hash: (i) => digest(contents(i)) + '  ' + path(i) + '\n',
};

async function evaluate(expression, source) {
  if (typeof expression !== 'string' || !expression.trim() || expression.length > 1600)
    throw Error('Expected a short JavaScript expression');
  const engine = await getQuickJS();
  const runtime = engine.newRuntime();
  runtime.setMemoryLimit(8 * 1024 * 1024);
  runtime.setMaxStackSize(256 * 1024);
  const until = performance.now() + 500;
  runtime.setInterruptHandler(() => performance.now() > until);
  const ctx = runtime.newContext();
  try {
    const result = ctx.evalCode(source);
    if (result.error) {
      const detail = ctx.dump(result.error);
      result.error.dispose();
      throw Error('QuickJS: ' + String(detail?.message || 'invalid expression').slice(0, 120));
    }
    let rows;
    try {
      if (ctx.typeof(result.value) !== 'string') throw Error('Expected serialized rows');
      rows = JSON.parse(ctx.getString(result.value));
    } finally {
      result.value.dispose();
    }
    return rows;
  } finally {
    ctx.dispose();
    runtime.dispose();
  }
}

export async function compileWorkload(expression, n) {
  const rows = await evaluate(
    expression,
    'const n=' + n + '; JSON.stringify(Array.from({length:n}, (_,i) => (' + expression + '\n)))',
  );
  if (!Array.isArray(rows) || rows.length !== n) throw Error('Incorrect file count');
  // Paths and command arguments come from the harness, never from model text.
  const groups = { stat: [], read: [], hash: [] };
  rows.forEach((row, i) => {
    if (
      !Array.isArray(row) ||
      row.length > 3 ||
      new Set(row).size !== row.length ||
      !row.every((op) => typeof op === 'string' && Object.hasOwn(ops, op))
    )
      throw Error('Each file must select a subset of stat, read, hash');
    for (const op of row) groups[op].push(i);
  });
  if (groups.stat.length !== n) throw Error('The index workload must stat every file');
  return groups;
}

export async function compilePolicy(expression, width) {
  const result = {};
  for (const n of sizes) {
    const row = await evaluate(
      expression,
      'const w=' +
        width +
        ',n=' +
        n +
        '; JSON.stringify(["stat","read","hash"].map(op=>(' +
        expression +
        '\n)))',
    );
    if (
      !Array.isArray(row) ||
      row.length !== 3 ||
      !row.every((v) => Number.isInteger(v) && v >= 4 && v <= 1000)
    )
      throw Error('Policy must return integer widths from 4 to 1000');
    result[n] = Object.fromEntries(Object.keys(ops).map((op, i) => [op, row[i]]));
  }
  if (result[1000].stat !== width) throw Error('The 1000-file stat width must equal w');
  return result;
}

export async function prepare(vm) {
  await shell(
    vm,
    'set -eu; mkdir -p /tmp/pi-study; i=0; while [ "$i" -lt "$1" ]; do printf "unlinux file %s\\n" "$i" > "/tmp/pi-study/f$i"; i=$((i+1)); done',
    [String(Math.max(...sizes))],
  );
}

export async function measure(vm, traces, incumbent, challenger) {
  const outputs = {};
  for (const n of sizes) {
    // Build inputs and the expected bytes outside the timing interval.
    function plan(policy) {
      const commands = [];
      for (const [op, ids] of Object.entries(traces[n])) {
        const width = policy[n][op];
        for (let i = 0; i < ids.length; i += width) {
          const chunk = ids.slice(i, i + width);
          const [cmd, ...flags] = ops[op];
          commands.push([cmd, [...flags, ...chunk.map(path)], chunk.map(oracle[op]).join('')]);
        }
      }
      return commands;
    }
    async function timed(commands) {
      let ms = 0;
      for (const [cmd, args, expected] of commands) {
        const start = performance.now();
        const output = await exec(vm, cmd, args);
        ms += performance.now() - start;
        assert.ok(output === expected, cmd + ' output did not match the reference');
      }
      return ms;
    }
    const a = plan(incumbent),
      b = plan(challenger);
    const reference = [],
      candidate = [];
    await timed(a);
    await timed(b);
    for (let pair = 0; pair < 5; pair++) {
      if (pair % 2 === 0) {
        reference.push(await timed(a));
        candidate.push(await timed(b));
      } else {
        candidate.push(await timed(b));
        reference.push(await timed(a));
      }
    }
    outputs[n] = { reference, candidate };
  }
  return outputs;
}

export function traceHash(traces) {
  return digest(JSON.stringify(traces));
}
export const median = (xs) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];

export function assess(samples) {
  const ratios = Array.from({ length: 5 }, (_, i) =>
    Math.sqrt(
      sizes.reduce((product, n) => {
        const a = samples[n].reference[i],
          b = samples[n].candidate[i];
        if (!(a > 0 && b > 0 && Number.isFinite(a) && Number.isFinite(b)))
          throw Error('Invalid timing');
        return (product * b) / a;
      }, 1),
    ),
  );
  if (ratios.filter((r) => r < 0.95).length >= 4) return 'improved';
  if (ratios.filter((r) => r >= 0.95).length >= 4) return 'no-gain';
  return 'uncertain';
}

export function converged(state) {
  const widths = [8, ...state.rounds.map((r) => r.width)];
  return (
    widths.includes(1000) &&
    state.rounds.slice(-2).some((r) => isNeighbor(r.width, state.best)) &&
    widths.some((n) => n > 32 && n < 500) &&
    state.rounds.length >= 3 &&
    state.rounds.slice(-2).every((r) => r.verdict === 'no-gain') &&
    state.rounds.at(-1).width !== state.rounds.at(-2).width
  );
}

export function isNeighbor(width, best) {
  return width >= best * 0.7 && width <= best * 1.3;
}
