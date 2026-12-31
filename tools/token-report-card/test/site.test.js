// The token report card page: read only, text only, A Few Pools first, built-in message layouts only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { TOOL_SOURCES } from '../../../scripts/build-site.js';
import { DEFAULTS } from '../../local-chain/src/local-chain.js';

const root = new URL('../../../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');
const page = read('site/token-report-card/index.html');
const app = read('site/token-report-card/app.js');
const lib = read('tools/token-report-card/src/report.js');

test('the page and the library show chain data as text only, and have no key or seed fields', () => {
  for (const code of [app, lib]) {
    assert.doesNotMatch(code, /innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(|new Function/);
    assert.doesNotMatch(code, /privateKey|signTransaction|submit_transaction|kondor|localStorage|sessionStorage|Serializer|from 'koilib'/i);
  }
  assert.doesNotMatch(page, /type="password"|<iframe|<form/i);
  const fields = [...page.matchAll(/<(input|textarea|label)\b[^>]*>([^<]*)/g)].map((m) => m[0]);
  assert.ok(fields.length >= 4);
  for (const field of fields) assert.doesNotMatch(field, /key|seed|phrase|password|mnemonic|secret|wif/i, field);
  assert.match(page, /never asks for a wallet, a key or a seed phrase/);
});

test('scripts come from this site only, with no inline script', () => {
  const srcs = [...page.matchAll(/<script[^>]*src="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(srcs, ['../assets/copy.js', 'app.js', '../assets/sponsor-spot.js', '../assets/wallet.js']);
  assert.equal([...page.matchAll(/<script(?![^>]*src=)[^>]*>/g)].length, 0);
  const csp = page.match(/http-equiv="Content-Security-Policy" content="([^"]+)"/)[1];
  assert.doesNotMatch(csp, /unsafe/);
});

test('links: A Few Pools first and the big button, KoinDX second, never KoinCity; outside links open safely', () => {
  const links = [...page.matchAll(/<a\b[^>]*href="(https?:[^"]+)"[^>]*>/g)];
  for (const m of links) assert.ok(['github.com', 'afewpools.com', 'koindx.com'].includes(new URL(m[1]).hostname), m[1]);
  for (const m of links) if (!m[1].startsWith('https://github.com/bawcejawn/')) assert.match(m[0], /rel="noopener noreferrer"/, m[0]);
  assert.match(page, /<a id="swap" class="button" href="https:\/\/afewpools\.com\/\?ref=tools"[^>]*>Swap on A Few Pools</);
  assert.ok(page.indexOf('afewpools.com') < page.indexOf('koindx.com'), 'A Few Pools before KoinDX');
  for (const code of [page, app, lib]) assert.doesNotMatch(code, /koincity/i);
  assert.match(app, /https:\/\/koinosscan\.com\/address\/\$\{encodeURIComponent\(address\)\}/);
  assert.match(app, /onMainnet \? el\('a'/, 'explorer links on mainnet only');
});

test('nodes: mainnet is the official node, local is the kit', () => {
  const nodes = read('site/assets/node-choice.js'); // the shared node choice
  assert.match(app, /import \{[^}]*\bnodeUrl\b[^}]*\} from '\.\.\/assets\/node-choice\.js'/);
  assert.match(nodes, /url: 'https:\/\/api\.koinos\.io'/);
  assert.match(nodes, new RegExp(`url: 'http://127\\.0\\.0\\.1:${DEFAULTS.rpcPort}'`));
  assert.match(page, /id="venues-row" hidden/);
});

test('the library adds no checks of its own: it reads through the other tools only', () => {
  assert.doesNotMatch(lib, /fetch\(|rpc\(url/, 'every node call goes through another tool\'s read-only helpers');
  for (const tool of ['wallet-scanner', 'token-list', 'token-launch', 'token-holders', 'token-lock', 'liquidity-positions', 'swap-quote']) {
    assert.match(lib, new RegExp(`from '\\.\\./\\.\\./${tool}/src/`), tool);
  }
  assert.match(lib, /token-lock\/src\/builds\.js'/, 'not lock.js, which needs koilib');
});

test('the site build copies the library and everything it imports', () => {
  const imports = [...lib.matchAll(/from '\.\.\/\.\.\/([^/]+)\/src\/[^']+'/g)].map((m) => `tools/${m[1]}/src`);
  for (const dir of ['tools/token-report-card/src', ...imports]) assert.ok(TOOL_SOURCES.includes(dir), dir);
});

test('UX fix 14: no buy button on a D or an F, a plain warning instead, and a neutral maker heading', async () => {
  const { readFileSync } = await import('node:fs');
  const { LOW_GRADES, LOW_GRADE_WARNING } = await import('../src/report.js');
  assert.deepEqual([...LOW_GRADES], ['D', 'F']);
  assert.match(LOW_GRADE_WARNING, /does not suggest buying/);
  const page = readFileSync(new URL('../../../site/token-report-card/index.html', import.meta.url), 'utf8');
  const app = readFileSync(new URL('../../../site/token-report-card/app.js', import.meta.url), 'utf8');
  assert.match(page, /<h2>Where this token came from<\/h2>/);
  assert.doesNotMatch(page, /<h2>Who made this token\?<\/h2>/);
  assert.match(page, /id="low-grade"[^>]*hidden/);
  assert.match(app, /ui\.lowGrade\.textContent = card\.warning \?\? '';/);
  assert.match(app, /'19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK': 'KOIN'/);
});

test('the points the page explains are the points the grade uses', async () => {
  const { GRADING } = await import('../src/report.js');
  const html = readFileSync(new URL('../../../site/token-report-card/index.html', import.meta.url), 'utf8');
  const { bad, warn, info } = GRADING.points;
  assert.ok(html.includes(`red ${bad}, amber ${warn}, grey (like not being on a list) ${info}, green nothing`));
});
