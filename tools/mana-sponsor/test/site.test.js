// The Mana sponsor for any app page: safe by the repo's rules. Written by `npm run new-tool`; keep it passing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { TOOL_SOURCES } from '../../../scripts/build-site.js';

const root = new URL('../../../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');
const page = read('site/mana-sponsor/index.html');
const app = read('site/mana-sponsor/app.js');
const lib = read('tools/mana-sponsor/src/mana-sponsor.js');
const code = (text) => text.replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');

test('everything from the chain or a person is shown as text', () => {
  for (const c of [app, lib]) assert.doesNotMatch(code(c), /innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(|new Function/);
});

test('no key or seed fields, no forms or frames', () => {
  assert.doesNotMatch(page, /type="password"|<iframe|<form/i);
  for (const m of page.matchAll(/<(input|textarea|label)\b[^>]*>([^<]*)/g)) assert.doesNotMatch(m[0], /seed|phrase|password|mnemonic|secret|wif|private/i, m[0]);
  assert.match(page, /never asks for a private key or seed phrase/);
});

test('transactions are signed in the person\'s own wallet only, after a check box', () => {
  assert.doesNotMatch(code(app), /privateKey|fromWif|fromSeed|localStorage|signHash/);
  assert.match(page, /Check before you sign/);
  assert.match(app, /kondorAccounts\(\)/);
  assert.doesNotMatch(app, /kondor\.getAccounts\(/);
});

test('scripts: this site only; links to other sites open safely', () => {
  const srcs = [...page.matchAll(/<script[^>]*src="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(srcs, ['../lib/long/index.js', '../lib/koilib/koinos.min.js', '../lib/kondor-js/kondor.min.js', '../assets/copy.js', 'app.js', '../assets/wallet.js']);
  for (const m of page.matchAll(/<a\b[^>]*href="(https?:[^"]+)"[^>]*>/g)) {
    if (!m[1].startsWith('https://github.com/bawcejawn/')) assert.match(m[0], /rel="noopener noreferrer"/, m[0]);
  }
  for (const dir of ['tools/mana-sponsor/src', 'tools/kit/src']) assert.ok(TOOL_SOURCES.includes(dir), dir);
});

test('start here: three paths, each leads to a step that is on the page (Carl, 2026-12-17)', () => {
  const tiles = [...page.matchAll(/class="path-tile" data-path="(\w+)"/g)].map((m) => m[1]);
  assert.deepEqual(tiles, ['get', 'run', 'new']);
  const goal = Object.fromEntries([...app.matchAll(/(get|run|new): '([\w-]+)'/g)].map((m) => [m[1], m[2]]));
  assert.deepEqual(Object.keys(goal), tiles);
  for (const id of Object.values(goal)) assert.match(page, new RegExp(`id="${id}"`), id);
  assert.match(page, /id="station-row"/);
  // The station shows as meters, and the upgrade wallet is folded away under Advanced.
  for (const id of ['tank-mana', 'gauges', 'my-gauge']) assert.match(page, new RegExp(`id="${id}"`));
  assert.match(page, /<details class="advanced">\s*<summary>Advanced: upgrade wallet[\s\S]*?id="setup-upgrader"[\s\S]*?<\/details>/);
});

test('one page (Carl, 2026-12-19): a dashboard, then three tabs with a panel each, and one Check before you sign box', () => {
  assert.equal((page.match(/<section class="step-card[^"]*"/g) ?? []).length, 1, 'one card: no step-by-step guide');
  assert.doesNotMatch(page, /wizard\.js/);
  for (const path of ['get', 'run', 'new']) {
    assert.match(page, new RegExp(`data-path="${path}"[^>]*aria-controls="panel-${path}"`), path);
    assert.match(page, new RegExp(`id="panel-${path}" class="ms-panel" data-panel="${path}"`), path);
  }
  assert.equal((page.match(/id="review-box"/g) ?? []).length, 1);
  // The owner lands on Run my station, everyone else on Get Mana, until they pick a tab.
  assert.match(app, /if \(!state\.picked\) choosePath\(isOwner/);
  // Review fix: the box is dropped when another station opens, a read fails, or another tab is picked.
  assert.match(app, /if \(address !== state\.station\) \{ clearReview\(\);/);
  assert.match(app, /function forgetStation\(\) \{\s*state\.read = null;\s*state\.station = '';\s*state\.prices = \[\];\s*clearReview\(\);/);
  // Review fix: only the newest station read fills the page; a failed or other-network read forgets the old one.
  assert.match(app, /if \(stale\(\)\) return;\s*\n\s*state\.station = address;/);
  assert.match(app, /catch \(e\) \{\s*if \(stale\(\)\) return;\s*forgetStation\(\);/);
  assert.match(app, /function networkChanged\(\) \{[\s\S]*?state\.readSeq\+\+;\s*forgetStation\(\);/);
  assert.match(app, /if \(tile\.dataset\.path !== state\.path\) clearReview\(\);/);
  assert.doesNotMatch(page + app, /step [1-6]\b/i, 'no "step N" left from the old step-by-step page');
});

test('a station list, so nobody has to know an address (Carl, 2026-12-19), and prices that are always explained', async () => {
  const { ADDRESS, KNOWN_STATIONS } = await import('../src/sponsor.js');
  assert.ok(KNOWN_STATIONS.mainnet.length >= 1);
  for (const k of KNOWN_STATIONS.mainnet) {
    assert.match(k.address, ADDRESS);
    assert.ok(k.name && k.name.length <= 60, k.name);
  }
  // Carl's live station is in the keys map too.
  assert.match(read('docs/ops/keys-and-addresses.md'), new RegExp(KNOWN_STATIONS.mainnet[0].address));
  for (const id of ['station-pick', 'station-other', 'ways', 'prices-empty', 'plan-total', 'owner-todo', 'go-prices']) assert.match(page, new RegExp(`id="${id}"`), id);
  // An empty box is not an error: only a press of Open says "type the address".
  assert.match(app, /asked \? 'Type the station\\'s address/);
  // A station that sells nothing says so, and Buy is off.
  assert.match(app, /\$\('plan-quote'\)\.disabled = empty;/);
  assert.match(app, /showPricesEmpty\(!selling,/);
});

test('the set-up panel says what Koinos Tools gets: 50 KOIN once and 10% of sales, and asks for enough KOIN', () => {
  const panel = page.slice(page.indexOf('id="panel-new"'), page.indexOf('id="review-box"'));
  assert.match(panel, /class="ms-fee-line"[^]*one-time set-up fee of 50 KOIN[^]*10% of each plan/);
  assert.match(panel, /Put about 170 KOIN in the new account first\.<\/strong> 50 KOIN is the set-up fee\./);
  assert.doesNotMatch(panel, /Free to set up/);
});
