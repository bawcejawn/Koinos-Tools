// "Try an example" buttons (upgrade pass, 2026-12-11): the example wallet is the site's own public tip jar,
// page examples are plain public addresses, and the shell loads the helper only where it has a box to fill.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { EXAMPLE_WALLET } from '../site/assets/try-example.js';

const root = new URL('../', import.meta.url);
const read = (p) => readFileSync(new URL(p, root), 'utf8');

test('the example wallet is the public tip jar from tools.json', () => {
  assert.equal(EXAMPLE_WALLET, JSON.parse(read('site/tools.json')).donate.koinos);
});

test('page examples are public Koinos addresses and name a real button', () => {
  let found = 0;
  for (const dir of readdirSync(new URL('site/', root), { withFileTypes: true })) {
    const file = `site/${dir.name}/index.html`;
    if (!dir.isDirectory() || !existsSync(new URL(file, root))) continue;
    const html = read(file);
    for (const m of html.matchAll(/data-example="([^"]*)" data-example-run="([^"]*)"/g)) {
      found += 1;
      assert.match(m[1], /^1[1-9A-HJ-NP-Za-km-z]{25,34}$/, file);
      assert.match(html, new RegExp(`id="${m[2]}"`), `${file}: no button #${m[2]}`);
    }
  }
  assert.ok(found >= 2);
});

test('the shell loads it only on tool pages with a box to fill; text only', () => {
  const shell = read('site/assets/shell.js');
  assert.match(shell, /if \(tool && document\.querySelector\('\[data-example\], \[data-wallet-fill="koinos"\]\[data-wallet-run\]'\)\) import\('\.\/try-example\.js'\)/);
  const code = read('site/assets/try-example.js');
  assert.doesNotMatch(code, /innerHTML|outerHTML|insertAdjacentHTML|localStorage|fetch\(/);
});
