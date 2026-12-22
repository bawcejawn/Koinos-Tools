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
  assert.match(app, /function forgetStation\(\) \{\s*state\.read = null;\s*state\.station = '';\s*state\.prices = \[\];\s*state\.pairs = null;\s*clearReview\(\);/);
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

test('owner tab: use this station in your app (prompt + code with Copy) and the would-pay check', () => {
  assert.match(page, /<summary><span aria-hidden="true">🔌<\/span> Use this station in your app<\/summary>/);
  assert.match(page, /data-copy="app-prompt">Copy<\/button><pre id="app-prompt"><\/pre>/);
  assert.match(page, /data-copy="app-snippet">Copy<\/button><pre id="app-snippet"><\/pre>/);
  for (const id of ['pc-wallet', 'pc-target', 'pc-contract', 'pc-method', 'pc-mana', 'pc-check', 'pc-result']) assert.match(page, new RegExp(`id="${id}"`));
  // Filled for the open station (and emptied when it is forgotten), using its own limit and covered contracts.
  assert.match(app, /function fillAppHelp\(\)/);
  assert.match(app, /function forgetStation\(\) \{[^}]*fillAppHelp\(\);/);
  assert.match(app, /appPrompt\(station, \{ targets, maxRc, network, openOn, pairs: state\.pairs \}\)/);
  // The check asks the station (read only), and drops an answer for a station that is no longer open.
  assert.match(app, /await wouldPay\(conn\(\)\.provider, station, \{ sender, rc, contract, entryPoint \}\)/);
  assert.match(app, /const ask = \+\+state\.payCheckSeq;/);
  assert.match(app, /const latest = \(\) => ask === state\.payCheckSeq && seq === state\.readSeq && station === state\.station;/);
  assert.match(app, /if \(latest\(\)\) say\('pc-result', plainError\(e\), 'bad'\);/);
  // A failed token read is not kept (a busy node is not a finding).
  assert.match(app, /catch\(\(e\) => \{ state\.tokens\.delete\(address\);/);
});

test('prices job names the payment token on every price, and the tank shows an easy number', () => {
  assert.match(page, /<p id="p-token-name" class="ms-token-name" aria-live="polite">/);
  for (const id of ['p-1d', 'p-7d', 'p-30d', 'p-big', 'p-max']) assert.match(page, new RegExp(`<label for="${id}">[^<]*, in <span class="p-unit">the token</span>`));
  assert.match(app, /setUnits\(t\.symbol\);/);
  assert.match(app, /\$\('p-token'\)\.addEventListener\('input'/);
  assert.match(app, /\$\('tank-mana'\)\.textContent = `\$\{manaEasy\(rc\)\} Mana`/);
  const css = read('site/assets/style.css');
  assert.doesNotMatch(css.match(/\.ms-tank \{[^}]*\}/)[0], /color: #fff/, 'the Mana card is light, with dark text');
});

test('a fresh tester on the local test chain kit (developer tools review, 2026-12-22): its port, its KOIN, method numbers, set-up cost up front', () => {
  const html = read('site/mana-sponsor/index.html');
  const app = read('site/mana-sponsor/app.js');
  // The "Local test chain" choice uses the kit's node (8280), never a hard-coded 8080.
  assert.match(app, /NETWORKS\.local\.nodes\[0\]/);
  assert.doesNotMatch(app + html, /127\.0\.0\.1:8080/);
  // Set-up on a test chain asks for its KOIN in a box (shown off mainnet only), filled from ?koin= or the kit's /info.
  assert.match(html, /id="setup-koin-row" hidden/);
  assert.match(app, /http:\/\/127\.0\.0\.1:8281\/info/);
  assert.match(app, /\$\('setup-koin'\)\.value\.trim\(\)/);
  // Method numbers are explained where people type them.
  assert.match(html, /entry_point in the contract's ABI/);
  // What a new station costs, on the tile that starts it.
  assert.match(html, /I want my own station<\/strong><span>About 170 KOIN/);
  // The code example says where its import comes from and matches the +1.5 Mana rule.
  assert.match(html, /clone <a href="https:\/\/github\.com\/bawcejawn\/Koinos-Tools"/);
  assert.match(html, /rcLimit: 250_000_000n/);
  assert.doesNotMatch(html, /rcLimit: 50_000_000n/);
});

test('a station whose allowance check did not finish shows a warning and sells nothing (audit 2026-12-22)', () => {
  const app = read('site/mana-sponsor/app.js');
  // In sight at the top of the station's card, before the first fold.
  assert.match(app, /const notices = \[.*\.\.\.stationNotices\(read\)\];/);
  assert.match(read('site/mana-sponsor/index.html'), /id="order" class="ms-order" hidden/, 'no order form before a station is open');
  const html = read('site/mana-sponsor/index.html');
  const card = html.slice(html.indexOf('id="station-card"'));
  assert.ok(card.indexOf('id="station-notices"') > 0 && card.indexOf('id="station-notices"') < card.indexOf('id="tank-mana"'));
  assert.ok(card.indexOf('id="station-notices"') < card.indexOf('<details'), 'never inside a fold');
  assert.equal(app.match(/needStation\(\);\n\s+if \(state\.exitOnly\) throw new Error\(EXIT_ONLY\);\n\s+if \(state\.read\?\.allowanceWarning\) throw new Error\(state\.read\.allowanceWarning\);/g)?.length, 2);
  // A flagged station opens only for its owner, and the page signs nothing for it but Withdraw (checked before review and Sign).
  assert.match(app, /const exitOnly = !read\.proven && read\.flagged === true && Boolean\(me\(\)\) && me\(\) === read\.info\?\.owner;/);
  assert.match(app, /function refusal\(pending\) \{\n  if \(state\.exitOnly && !onlyWithdraw\(pending\.operations\)\) return EXIT_ONLY;\n  if \(pending\.payment && state\.read\?\.allowanceWarning\)/);
  assert.equal(app.match(/const no = refusal\(pending\);\n  if \(no\) \{ clearReview\(\);/g)?.length, 2, 'before the box fills, and before Sign');
});

test('an answer that comes late never fills the check box: every ask is numbered and checked (review of PR 338)', () => {
  const app = read('site/mana-sponsor/app.js');
  assert.match(app, /function review\(ask, pending\) \{\n  if \(!current\(ask\)\) return;/);
  // Whoever asks passes its own number on, and the fee is worked out only for the station that is still open.
  assert.equal(app.match(/\breview\((?!ask, )/g), null);
  assert.equal(app.match(/if \(!current\(ask\)\) return;[^\n]*\n    review\(ask, \{ lines: (?:plan|big)Review\(/g)?.length, 2);
  // Another wallet, station or network empties the box, and so makes the answers on their way worthless.
  assert.match(app, /\$\('wallet'\)\.addEventListener\('change', \(\) => \{ clearReview\(\);/);
  assert.match(app, /if \(address !== state\.station\) \{ clearReview\(\);/);
  assert.match(app, /function forgetStation\(\) \{[\s\S]*?clearReview\(\);/);
});

test('no local name hides current(), the check for a late answer (it did in the gift step)', () => {
  const app = read('site/mana-sponsor/app.js');
  assert.equal(app.match(/\b(?:const|let|var) current\b/g)?.length, 1);
});
