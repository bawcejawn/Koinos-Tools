import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chainBesidePage, claims, filesOf, formatSummary, makeLane, networkChanged, parseArgs, planRuns, seedsIn, usesChain } from '../scripts/full-check.js';
import { droppedLoadsEnv, nameDroppedLoads } from '../scripts/dropped-loads.js';
import { runInLanes } from '../scripts/lanes.js';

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
  assert.deepEqual(parseArgs(['--only', 'a, b', '--from', 'b', '--list']), { only: ['a', 'b'], from: 'b', list: true, jobs: 1, at: '' });
  assert.throws(() => parseArgs(['--rm']), /Unknown option/);
});

test('the summary says plainly what failed, with the seeds to replay', () => {
  const s = formatSummary([{ name: 'test', ok: true, ms: 60_000 }, { name: 'test:escrow', ok: false, ms: 120_000, seeds: ['42'] }], { started: new Date(0), platform: 'win32' });
  assert.match(s, /\*\*1 FAILED:\*\* test:escrow/);
  assert.match(s, /\| test:escrow \| FAIL \| 2\.0 min \| 42 \|/);
  assert.match(formatSummary([{ name: 'test', ok: true, ms: 1 }]), /Everything passed/);
  assert.deepEqual(seedsIn('x # stress seed 12 (replay) y stress seed 7'), ['12', '7']);
});

test('--jobs and --at are checked', () => {
  assert.equal(parseArgs(['--jobs', '3']).jobs, 3);
  for (const bad of ['0', '9', 'x', '1.5']) assert.throws(() => parseArgs(['--jobs', bad]), /number from 1 to 8/);
  assert.equal(parseArgs(['--at', '2027-01-01T00:03:00Z']).at, '2027-01-01T00:03:00Z');
  assert.throws(() => parseArgs(['--at', 'midnight']), /"midnight" is not a time/);
});

test('--jobs: tests that share a port or a Docker project are known, and every chain test claims its port', () => {
  const chain = Object.keys(scripts).filter((n) => n.startsWith('test:') && usesChain(scripts, n));
  assert.ok(chain.length > 40, `${chain.length} tests start a local chain`);
  for (const n of chain) {
    const c = [...claims(scripts, n)];
    assert.ok(c.some((x) => /^\d+$/.test(x)), `${n} names its port as a plain number`);
    assert.ok(c.some((x) => x.startsWith('koinos-tools-')), `${n} names its Docker project`);
  }
  assert.equal(usesChain(scripts, 'test:glossary'), false);
  assert.deepEqual(filesOf({ a: 'npm run b && node --test x/one.e2e.js', b: 'node --test two.e2e.js && npm run a' }, 'a'), ['x/one.e2e.js', 'two.e2e.js']);
});

test('--jobs: every test runs once, side by side, but never two that need the same thing', async () => {
  const needs = { a: ['8380'], b: ['8380'], c: ['8390'], d: [], e: ['8390', '8380'] };
  const running = new Set();
  const done = [];
  let most = 0;
  await runInLanes(Object.keys(needs), [1, 2, 3], (n) => new Set(needs[n]), async (n) => {
    for (const other of running) assert.ok(!needs[other].some((x) => needs[n].includes(x)), `${n} ran next to ${other}`);
    running.add(n);
    most = Math.max(most, running.size);
    await new Promise((r) => setTimeout(r, 5));
    running.delete(n);
    done.push(n);
  });
  assert.deepEqual([...done].sort(), Object.keys(needs));
  assert.equal(most, 3);
});

test('--jobs: only a page cut off by another lane\'s Docker network gets a second run, and the summary says so', () => {
  assert.equal(networkChanged("'Failed to load resource: net::ERR_NETWORK_CHANGED'"), true);
  assert.equal(networkChanged('page.goto: net::ERR_CONNECTION_REFUSED, Timeout 30000ms exceeded'), false);
  assert.match(formatSummary([{ name: 'test:x', ok: true, ms: 1, again: true }]), /pass \(second run, alone/);
});

test('a page that loses a script file to a network change says so in the log, and nothing else is reported', async () => {
  const on = {};
  const context = { on: (name, f) => { on[name] = f; } };
  const browser = { newContext: async () => context, newPage: async () => ({ context: () => context }) };
  const chromium = { launch: async () => browser };
  const said = [];
  nameDroppedLoads(chromium, (x) => said.push(x));
  await (await chromium.launch()).newPage();
  const failed = (errorText, url = 'http://127.0.0.1:1/app.js?node=x#y') => on.requestfailed({ failure: () => errorText && { errorText }, url: () => url });
  failed('net::ERR_ABORTED');
  failed(null);
  failed('net::ERR_NETWORK_CHANGED');
  assert.deepEqual(said, ['net::ERR_NETWORK_CHANGED: http://127.0.0.1:1/app.js']);
  assert.equal(networkChanged(said[0]), true);
  const env = droppedLoadsEnv({ NODE_OPTIONS: '--no-warnings', KEPT: '1' });
  assert.equal(env.KEPT, '1');
  assert.match(env.NODE_OPTIONS, /^--no-warnings --import "file:\/\/\/.*scripts\/dropped-loads\.js"$/);
});

test('no test script runs a local chain and a page side by side: its own Docker network would drop the page\'s files', () => {
  assert.deepEqual(chainBesidePage(scripts), [], 'add --test-concurrency=1');
  const files = { 'a.e2e.js': "import { startChain } from '../../local-chain/src/index.js';", 'b.e2e.js': "const { chromium } = await import('playwright');" };
  const read = (f) => files[f];
  assert.deepEqual(chainBesidePage({ 'test:x': 'node --test a.e2e.js b.e2e.js', 'test:y': 'node --test --test-concurrency=1 a.e2e.js b.e2e.js', 'test:z': 'node --test a.e2e.js && node --test b.e2e.js' }, read), ['test:x']);
});

test('the summary says why each one failed, and the line that runs only those again', () => {
  const s = formatSummary([{ name: 'test:escrow', ok: false, ms: 1, why: ['  ✗ a deal is taken', '    in tools/escrow/e2e/escrow.e2e.js:99'] }, { name: 'test', ok: false, ms: 1, why: [] }]);
  assert.match(s, /### test:escrow\n\n```text\n  ✗ a deal is taken\n    in tools\/escrow\/e2e\/escrow\.e2e\.js:99\n```/);
  assert.match(s, /npm run full-check -- --only escrow,test\n/);
});

test('--jobs: git lists the same files in a lane as in the repo, since some tests ask it', (t) => {
  const root = fileURLToPath(new URL('../', import.meta.url));
  if (!existsSync(join(root, '.git'))) return t.skip('this copy of the repo has no .git');
  const base = mkdtempSync(join(tmpdir(), 'kt-lane-'));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const listed = (cwd) => spawnSync('git', ['ls-files'], { cwd, encoding: 'utf8', maxBuffer: 1 << 26 }).stdout;
  const lane = makeLane(base, 1);
  assert.ok(listed(root).length > 0);
  assert.equal(listed(lane), listed(root));
});
