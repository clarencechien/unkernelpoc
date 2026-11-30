import test from 'node:test';
import assert from 'node:assert/strict';
import { assess, compilePolicy, compileWorkload, converged } from '../adaptive.mjs';

test('generated workloads and policies are executable and bounded', async () => {
  const trace = await compileWorkload('i % 5 === 0 ? ["stat","hash"] : ["stat"]', 1000);
  assert.equal(trace.stat.length, 1000);
  assert.equal(trace.hash.length, 200);
  const policy = await compilePolicy('op === "read" ? Math.min(w,n,32) : w', 512);
  assert.equal(policy[1000].stat, 512);
  assert.equal(policy[100].read, 32);
  await assert.rejects(compileWorkload('["anything"]', 100));
  await assert.rejects(compileWorkload('process.env', 100));
  await assert.rejects(compileWorkload('(()=>{while(true){}})()', 100));
  await assert.rejects(compilePolicy('0', 512));
});
test('noisy pairs, inadequate coverage and improvements cannot signal convergence', () => {
  function score(candidate) {
    const s = { reference: [100, 100, 100, 100, 100], candidate };
    return assess({ 100: s, 1000: s });
  }
  assert.equal(score([60, 80, 90, 85, 120]), 'improved');
  assert.equal(score([60, 80, 100, 110, 120]), 'uncertain');
  assert.equal(score([90, 98, 100, 110, 120]), 'no-gain');
  const rounds = [
    { width: 1000, verdict: 'improved' },
    { width: 100, verdict: 'no-gain' },
    { width: 750, verdict: 'no-gain' },
  ];
  assert.ok(
    !converged({ best: 1000, rounds: [rounds[0], rounds[1], { width: 64, verdict: 'no-gain' }] }),
  );
  assert.ok(converged({ best: 1000, rounds }));
  assert.ok(!converged({ best: 1000, rounds: rounds.slice(1) }));
  assert.ok(!converged({ best: 1000, rounds: [...rounds, { width: 70, verdict: 'uncertain' }] }));
});
