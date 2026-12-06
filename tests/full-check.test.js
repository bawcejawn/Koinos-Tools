import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { formatSummary, parseArgs, planRuns, seedsIn } from '../scripts/full-check.js';

const scripts = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).scripts;

test('full-check runs npm test first, then every test:* script exactly once', () => {
  const runs = planRuns(scripts);
  assert.equal(runs[0], 'test');
  const e2e = Object.keys(scripts).filter((n) => n.startsWith('test:'));
  assert.deepEqual([...runs.slice(1)].sort(), [...e2e].sort());
  assert.equal(new Set(runs).size, runs.length);
});

test('--only and --from pick and resume, and refuse unknown names', () => {
  assert.deepEqual(planRuns(scripts, { only: ['escrow', 'test:multisig'] }), ['test:escrow', 'test:multisig']);
  const all = planRuns(scripts);
  const from = planRuns(scripts, { from: 'multisig' });
  assert.equal(from[0], 'test:multisig');
  assert.equal(from.length, all.length - all.indexOf('test:multisig'));
  assert.throws(() => planRuns(scripts, { only: ['nope'] }), /No test called "nope"/);
  assert.throws(() => planRuns(scripts, { from: 'nope' }), /No test called "nope"/);
  assert.deepEqual(parseArgs(['--only', 'a, b', '--from', 'b', '--list']), { only: ['a', 'b'], from: 'b', list: true });
  assert.throws(() => parseArgs(['--rm']), /Unknown option/);
});

test('the summary says plainly what failed, with the seeds to replay', () => {
  const s = formatSummary([{ name: 'test', ok: true, ms: 60_000 }, { name: 'test:escrow', ok: false, ms: 120_000, seeds: ['42'] }], { started: new Date(0), platform: 'win32' });
  assert.match(s, /\*\*1 FAILED:\*\* test:escrow/);
  assert.match(s, /\| test:escrow \| FAIL \| 2\.0 min \| 42 \|/);
  assert.match(formatSummary([{ name: 'test', ok: true, ms: 1 }]), /Everything passed/);
  assert.deepEqual(seedsIn('x # stress seed 12 (replay) y stress seed 7'), ['12', '7']);
});
