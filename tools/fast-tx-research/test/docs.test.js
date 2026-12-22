import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { PENDING_LIMIT } from '../src/index.js';
import { WAITING_LIMIT, race } from '../src/replay.js';
import { fullCheckRunsScript } from '../../../scripts/test-plan.js';

const root = new URL('../../../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');
const page = read('site/fast-tx-research/index.html');

test('the page loads only its own scripts, and has no forms or key fields', () => {
  const scripts = [...page.matchAll(/<script[^>]*>/gi)].map((m) => m[0]);
  assert.deepEqual(scripts, ['<script type="module" src="../assets/copy.js">', '<script type="module" src="app.js">', '<script type="module" src="../assets/wallet.js">']);
  assert.doesNotMatch(page, /<form|<input|<textarea|<iframe|type="password"/i);
  assert.match(page, /nothing here ever sees a private key/i);
  assert.match(page, /never\s+touches the real Koinos network/);
});

test('the command on the page runs a test file that exists', () => {
  const m = /<pre id="run-test">node --test \$HOME\\Koinos-Tools\\([^<]+)<\/pre>/.exec(page);
  assert.ok(m, 'run-test command');
  assert.ok(existsSync(new URL(m[1].replaceAll('\\', '/'), root)), m[1]);
});

test('the import in the developer snippet exists and exports what it uses', async () => {
  const paths = [...page.matchAll(/from 'koinos-tools\/([^']+)'/g)].map((m) => m[1]);
  assert.deepEqual([...new Set(paths)], ['tools/fast-tx-research/src/index.js']);
  const api = await import('../src/index.js');
  for (const m of page.matchAll(/import \{ ([^}]+) \} from 'koinos-tools/g)) {
    for (const name of m[1].split(',').map((n) => n.trim())) assert.ok(name in api, `${name} is not exported`);
  }
});

test('the page, README and research note agree on the limit, and the proposal is marked unposted', () => {
  const note = read('docs/research/fast-back-to-back-transactions.md');
  const readme = read('tools/fast-tx-research/README.md');
  assert.equal(PENDING_LIMIT, 10);
  for (const text of [page, note, readme]) assert.match(text, /up to 10/);
  const proposal = read('docs/upstream/koinos-node-proposal.md');
  assert.match(proposal, /nothing here has been posted/i);
  assert.match(note, /^## Item 18|Research for roadmap item 18/m);
});

test('the e2e test has its npm script and a CI job, and uses its own port and project', () => {
  const pkg = JSON.parse(read('package.json'));
  assert.equal(pkg.scripts['test:fast-tx'], 'node --test tools/fast-tx-research/e2e/fast-tx.e2e.js');
  assert.ok(fullCheckRunsScript('test:fast-tx'), 'npm run full-check runs test:fast-tx');
  const e2e = read('tools/fast-tx-research/e2e/fast-tx.e2e.js');
  assert.match(e2e, /const PROJECT = 'koinos-tools-fast-tx-test';/);
  assert.match(e2e, /const RPC_PORT = 8380;/);
  assert.match(e2e, /assert\.notEqual\(info\.chainId, MAINNET_CHAIN_ID\)/);
});

test('the race on the page: one send a block, or up to 10 in the same block', () => {
  assert.equal(WAITING_LIMIT, PENDING_LIMIT);
  assert.equal(race(10).waiting.seconds, 30);
  assert.equal(race(10).together.seconds, 3);
  assert.deepEqual(race(11).together.blocks, [...Array(10).fill(1), 2]);
  assert.equal(race(25).together.seconds, 9);
  for (const bad of [0, 101, 1.5, NaN, '3']) assert.throws(() => race(bad), RangeError);
  for (const m of page.matchAll(/data-sends="(\d+)"/g)) assert.ok(race(Number(m[1])));
  assert.doesNotMatch(read('site/fast-tx-research/app.js'), /innerHTML|fetch\(|kondor/);
});
