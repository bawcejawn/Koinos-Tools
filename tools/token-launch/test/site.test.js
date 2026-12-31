// The launch page and its build wiring: safe and complete.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { BUILT_CODE, TOOL_SOURCES } from '../../../scripts/build-site.js';
import { fullCheckRunsScript, publishCommands } from '../../../scripts/test-plan.js';

const root = new URL('../../../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');

test('the page: pinned local scripts only, the import map hash matches, no key or seed fields', () => {
  const html = read('site/token-launch/index.html');
  const csp = html.match(/Content-Security-Policy" content="([^"]+)"/)[1];
  for (const m of html.matchAll(/<script[^>]*src="([^"]+)"/g)) assert.ok(!/^https?:/.test(m[1]), m[1]);
  const inline = html.match(/<script type="importmap">([^<]*)<\/script>/)[1];
  assert.ok(csp.includes(`'sha256-${createHash('sha256').update(inline).digest('base64')}'`));
  assert.doesNotMatch(csp, /unsafe-inline/);
  assert.match(csp, /form-action 'none'/);
  assert.doesNotMatch(html, /type="password"|private key"|seed phrase"|mnemonic/i);
  // long loads before koilib, so supplies up to 2^64 - 1 stay exact
  assert.ok(html.indexOf('lib/long/index.js') < html.indexOf('lib/koilib/koinos.min.js'));
});

test('the page shows data only as text and imports only this repo\'s code', () => {
  const app = read('site/token-launch/app.js');
  assert.doesNotMatch(app, /innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(|new Function/);
  for (const m of app.matchAll(/from '([^']+)'/g)) if (!['../assets/dom.js', '../assets/node-choice.js'].includes(m[1])) if (!['../assets/wallet.js', '../assets/setup-help.js'].includes(m[1])) assert.match(m[1], /^\.\.\/lib\/tools\/(token-launch|koilib-fixes)\/src\//); // the shared wallet connection
  // the code it uploads is checked against the pinned fingerprint before use
  assert.match(app, /await sha256Hex\(bytes\) !== TEMPLATE_SHA256/);
  // one-way actions need a tick
  assert.match(app, /ONE_WAY\.includes\(action\) && !ui\.confirm\?\.checked/);
  assert.match(app, /confirm: \$\('action-confirm'\)/);
});

test('the A Few Pools step only links out and only marks the A Few Pools pool contract', () => {
  const app = read('site/token-launch/app.js');
  const html = read('site/token-launch/index.html');
  // The link comes only from afpLaunchLink (fixed site, checked addresses) and opens in a new tab without an opener.
  assert.match(app, /\$\('lq-go'\)\.href = afpLaunchLink\(token\.address, \$\('lq-pair'\)\.value\)/);
  assert.equal([...app.matchAll(/\.href = /g)].length, 1);
  assert.match(html, /<a id="lq-go" class="button" target="_blank" rel="noopener noreferrer" hidden>/);
  // The mark button can only add the A Few Pools pool contract, through the same review-then-send path.
  assert.match(app, /runOwnerAction\('set_pool', \{ address: AFP_POOL, enabled: true \}/);
  // Nothing from afewpools.com is loaded into the page.
  assert.doesNotMatch(html, /<(script|iframe|img)[^>]+afewpools/i);
  assert.doesNotMatch(app, /fetch\([^)]*afewpools/);
  // A token read on a test chain never feeds the mainnet step; switching networks forgets it.
  assert.match(app, /if \(!token \|\| token\.network !== 'mainnet'\)/);
  assert.match(app, /state\.token = \{ address, info, network: net\.network \}/);
  assert.match(app, /\$\('network'\)\.addEventListener\('change', \(\) => \{[^]*?state\.token = null;/);
});

test('a link can only point the page at a node on this computer, never at someone else\'s node', () => {
  const app = read('site/token-launch/app.js');
  const source = app.match(/const LOCAL_NODE = (\/.+\/);/)[1];
  const LOCAL_NODE = new Function(`return ${source}`)();
  for (const ok of ['http://127.0.0.1:8460', 'http://localhost:8080/', 'http://127.0.0.1']) assert.ok(LOCAL_NODE.test(ok), ok);
  for (const bad of ['https://attacker.example', 'http://127.0.0.1.attacker.example', 'http://localhost@attacker.example', 'http://localhost:80evil', 'javascript:alert(1)']) assert.ok(!LOCAL_NODE.test(bad), bad);
  assert.match(app, /if \(LOCAL_NODE\.test\(params\.get\('rpc'\)/);
});

test('the site build copies the tool code and the built template', () => {
  assert.ok(TOOL_SOURCES.includes('tools/token-launch/src'));
  assert.deepEqual(BUILT_CODE.find(([from]) => from.startsWith('tools/token-launch/')), ['tools/token-launch/contract/build/launch-token.wasm', 'token-launch/launch-token.wasm']);
  assert.match(read('.gitignore'), /^tools\/token-launch\/contract\/build\/$/m);
});

test('a publish builds the template before the site, and full-check runs the end-to-end test', () => {
  const pages = publishCommands().join('\n');
  assert.ok(pages.indexOf('npm run build:token-contract') > 0);
  assert.ok(pages.indexOf('npm run build:token-contract') < pages.indexOf('npm run build:site'));
  assert.ok(fullCheckRunsScript('test:token-launch'), 'npm run full-check runs test:token-launch');
});

test('the page switches the paused options off on mainnet, says so, and checks again before the wallet', () => {
  const app = read('site/token-launch/app.js');
  const html = read('site/token-launch/index.html');
  assert.match(app, /const paused = \(\) => !ALL_OPTIONS_ON_MAINNET && \$\('network'\)\.value === 'mainnet'/);
  assert.match(app, /for \(const id of \['opt-team', 'opt-mint'\]\) \{\s*if \(off\) \$\(id\)\.checked = false;/);
  assert.match(app, /if \(off\) \$\('lock-code'\)\.checked = true;/);
  assert.match(app, /problems\.push\(\.\.\.mainnetProblems\(args, pickNetwork\(\)\.network\)\)/);
  assert.match(html, /id="paused-note"/);
  assert.match(html, /<input id="lock-code" type="checkbox" checked>/);
});

test('UX fix 7: bad values are caught as the person types, and the KOIN needed is shown at the top', async () => {
  const { readFileSync } = await import('node:fs');
  const { readLaunchForm } = await import('../src/launch.js');
  const owner = '1AzD8atS6Y7kg9BNpfvzMiZ2gpRigi6Anc';
  const bad = readLaunchForm({ name: 'A', symbol: 'A', supply: '-5', decimals: '99', buyTax: '50', sellTax: '0', owner }).problems;
  assert.ok(bad.some((p) => /^Decimals:/.test(p)));
  assert.ok(bad.some((p) => /^Buy tax:/.test(p)));
  assert.ok(readLaunchForm({ name: 'A', symbol: 'A', supply: '-5', decimals: '8', buyTax: '0', sellTax: '0', owner }).problems.some((p) => /^Total supply/.test(p)));
  const app = readFileSync(new URL('../../../site/token-launch/app.js', import.meta.url), 'utf8');
  const page = readFileSync(new URL('../../../site/token-launch/index.html', import.meta.url), 'utf8');
  for (const id of ['name', 'symbol', 'decimals', 'supply', 'buy-tax', 'sell-tax']) assert.match(app, new RegExp(`'?${id}'?: /`), id);
  assert.match(app, /addEventListener\('input', \(\) => \{ touched\.add\(id\); liveCheck\(\); \}\)/);
  assert.match(page, /id="form-check"[^>]*aria-live="polite"/);
  assert.match(page, /id="launch-cost"/);
  assert.match(app, /You will need about \$\{koin\.toLocaleString\('en-US'\)\} KOIN in your main wallet/);
  assert.doesNotMatch(app + page, /stays in the token account for good/); // only the code is locked: its key can still send KOIN out
});
