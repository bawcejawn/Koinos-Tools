import { test } from 'node:test';
import { lines } from '../../../scripts/installer-pin.js';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { MAINNET_CHAIN_ID as SITE_MAINNET, describeHead } from '../../../site/local-chain/status.js';
import { MAINNET_CHAIN_ID } from '../src/local-chain.js';
import { DEFAULTS } from '../src/local-chain.js';

const root = new URL('../../../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');

test('the page reports a running local chain', () => {
  const status = describeHead({ result: { head_topology: { height: '42' } } }, { result: { chain_id: 'EiLocal' } });
  assert.deepEqual(status, { ok: true, text: 'Your local test chain is running. Latest block: 42.' });
  assert.equal(describeHead({ result: { head_topology: {} } }, { result: { chain_id: 'x' } }).text, 'Your local test chain is running. Latest block: 0.');
});

test('the page warns about mainnet and about things that are not a node', () => {
  assert.equal(SITE_MAINNET, MAINNET_CHAIN_ID);
  assert.equal(describeHead({ result: { head_topology: { height: '1' } } }, { result: { chain_id: MAINNET_CHAIN_ID } }).ok, false);
  assert.equal(describeHead({}, {}).ok, false);
  assert.equal(describeHead(null, null).ok, false);
  assert.equal(describeHead({ result: { head_topology: { height: 'abc' } } }, { result: { chain_id: 'x' } }).ok, false);
});

test('the page shows node data as text, never as HTML, and loads no outside scripts', () => {
  const page = read('site/local-chain/index.html');
  const check = read('site/local-chain/check.js');
  assert.doesNotMatch(check, /innerHTML|outerHTML|insertAdjacentHTML|document\.write/);
  for (const src of page.matchAll(/<script[^>]*src="([^"]+)"/g)) assert.match(src[1], /^(\.\/|\.\.\/assets\/wallet\.js$)/); // the shared wallet bar
  assert.doesNotMatch(page, /type="password"|private key"|seed phrase"/i);
  assert.match(check, new RegExp(`127\\.0\\.0\\.1:${DEFAULTS.rpcPort}`));
  assert.match(page, new RegExp(`127\\.0\\.0\\.1:${DEFAULTS.rpcPort}`));
});

test('the Windows launcher uses CRLF and starts the kit from the repo root', () => {
  const cmd = readFileSync(new URL('tools/local-chain/start-local-chain.cmd', root));
  assert.match(read('.gitattributes'), /\*\.cmd text eol=crlf/);
  const text = cmd.toString('utf8');
  assert.match(text, /cd \/d "%~dp0\.\.\\\.\."/);
  assert.match(text, /npm run chain/);
});

test('guide: the fund command only ever contains an address', async () => {
  const { fundCommand } = await import('../../../site/local-chain/guide-logic.js');
  const addr = '1D67i9HugpJmmpAxXWCky428Uv5KMXFwHb';
  assert.equal(fundCommand(addr), `node $HOME\\Koinos-Tools\\tools\\local-chain\\src\\cli.js fund ${addr}`);
  assert.equal(fundCommand(`  ${addr} `).endsWith(` fund ${addr}`), true);
  for (const bad of ['', null, undefined, '1abc', `${addr}; Remove-Item C:\\ -Recurse`, `${addr}\nshutdown`, '0'.repeat(34), '$(evil)']) {
    assert.match(fundCommand(bad), / fund YOUR_ADDRESS$/, String(bad));
  }
});

test('guide: arrow keys move between tabs and wrap around', async () => {
  const { nextTab } = await import('../../../site/local-chain/guide-logic.js');
  assert.equal(nextTab(0, 3, 'ArrowRight'), 1);
  assert.equal(nextTab(2, 3, 'ArrowRight'), 0);
  assert.equal(nextTab(0, 3, 'ArrowLeft'), 2);
  assert.equal(nextTab(1, 3, 'Home'), 0);
  assert.equal(nextTab(1, 3, 'End'), 2);
  assert.equal(nextTab(1, 3, 'a'), null);
});

test('guide: one question with two answers, the rest folded; each tab points at a real panel, and every copy button has its text', () => {
  const page = read('site/local-chain/index.html');
  const tabs = [...page.matchAll(/role="tab" id="([^"]+)" aria-controls="([^"]+)"/g)];
  assert.deepEqual(tabs.map((m) => m[1]), ['tab-have', 'tab-need']);
  assert.match(page, /<h2>Do you have Docker on this computer\?<\/h2>/);
  const more = page.match(/<details class="dev-else">[\s\S]*?<\/details>/)[0];
  for (const id of ['unix-first', 'unix-again', 'unix-fund', 'fix-machine-config', 'fix-sfc']) assert.match(more, new RegExp(`<pre id="${id}">`), `${id} is still on the page`);
  for (const [, tab, panel] of tabs) {
    assert.match(page, new RegExp(`role="tabpanel" id="${panel}" aria-labelledby="${tab}"`));
  }
  // Panels start visible, so the page still works without JavaScript.
  assert.doesNotMatch(page, /role="tabpanel"[^>]*hidden/);
  const copies = [...page.matchAll(/data-copy="([^"]+)"/g)].map((m) => m[1]);
  assert.ok(copies.length >= 4);
  for (const id of copies) assert.match(page, new RegExp(`<pre id="${id}">`), id);
  // Both Docker tabs lead to the one-click installer.
  for (const panel of ['panel-have', 'panel-need']) {
    const start = page.indexOf(`id="${panel}"`);
    const end = page.indexOf('</section>', start);
    assert.match(page.slice(start, end), /href="\.\/install-koinos-test-chain\.cmd" download/, panel);
  }
  const js = read('site/local-chain/guide.js');
  assert.doesNotMatch(js, /innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(/);
});

test('guide: every command box has its own Copy button, and the page starts with what a test chain is', () => {
  const page = read('site/local-chain/index.html');
  const boxes = [...page.matchAll(/<pre id="([^"]+)">/g)].map((m) => m[1]);
  assert.ok(boxes.length >= 4);
  for (const id of boxes) assert.match(page, new RegExp(`data-copy="${id}">Copy</button><pre id="${id}">`), id);
  assert.doesNotMatch(page, /<pre>(?![\s\S]*?data-copy)/, 'no command box without a Copy button');
  assert.ok(page.indexOf('What it is') < page.indexOf('How to use it'));
  const fix = page.match(/<pre id="fix-machine-config">([^<]+)<\/pre>/)[1];
  assert.deepEqual(fix.split('\n'), [
    'cd /d C:\\Windows\\Microsoft.NET\\Framework64\\v4.0.30319\\Config',
    'copy machine.config machine.config.broken-backup',
    'copy /y machine.config.default machine.config',
  ]);
  assert.match(page, /fake/);
  assert.match(page, /mainnet/);
});

test('guide: says plainly that test coins only work on this kit\'s chain', () => {
  const page = read('site/local-chain/index.html');
  const note = page.match(/<p class="notice" id="coins-kit-only">([\s\S]*?)<\/p>/);
  assert.ok(note, 'the kit-only note is on the page');
  assert.match(note[1], /only on this kit's chain/);
  assert.match(note[1], /other test chains/);
  assert.match(note[1], /mainnet/);
  assert.ok(page.indexOf('id="coins-kit-only"') > page.indexOf('<h2>Get test coins</h2>'), 'note sits in the test coins section');
  assert.match(read('tools/local-chain/README.md'), /Test coins only work on this kit's chain/);
});

test('guide: both Docker tabs offer the installer AND the one PowerShell line, and there are start-again and stop lines', () => {
  const page = read('site/local-chain/index.html');
  const decode = (t) => t.replace(/&amp;/g, '&');
  const installLine = lines().localChain;
  for (const id of ['panel-have', 'panel-need']) {
    const panel = page.match(new RegExp(`<section[^>]*id="${id}"[\\s\\S]*?</section>`))[0];
    assert.match(panel, /href="\.\/install-koinos-test-chain\.cmd" download/, `${id} has the download button`);
    const box = panel.match(/data-copy="([^"]+)">Copy<\/button><pre id="([^"]+)">([^<]*)<\/pre>/);
    assert.ok(box, `${id} has a copy box`);
    assert.equal(box[1], box[2]);
    assert.equal(decode(box[3]), installLine, `${id} copy box holds the installer line`);
  }
  const cli = 'node $HOME\\Koinos-Tools\\tools\\local-chain\\src\\cli.js';
  const pre = (id) => decode(page.match(new RegExp(`<pre id="${id}">([^<]*)</pre>`))[1]);
  assert.equal(pre('start-again'), `${cli} start`);
  assert.equal(pre('stop-command'), `${cli} stop`);
  assert.match(page, /data-copy="start-again"/);
  assert.match(page, /data-copy="stop-command"/);
  // ids are unique, so each Copy button copies its own box
  const ids = [...page.matchAll(/ id="([^"]+)"/g)].map((m) => m[1]);
  assert.equal(new Set(ids).size, ids.length);
});

test('UX fix 16: the steps and the Check message name the exact installer file, and say why Windows warns', async () => {
  const { readFileSync } = await import('node:fs');
  const page = readFileSync(new URL('../../../site/local-chain/index.html', import.meta.url), 'utf8');
  const check = readFileSync(new URL('../../../site/local-chain/check.js', import.meta.url), 'utf8');
  assert.ok((page.match(/Open <strong>install-koinos-test-chain\.cmd<\/strong>/g) ?? []).length >= 3);
  assert.match(page, /not signed by a company, not because anything is wrong/);
  assert.match(check, /open install-koinos-test-chain\.cmd from your Downloads folder/);
});
