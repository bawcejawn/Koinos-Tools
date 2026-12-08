// UX fix 12: greyed-out buttons say why. Every page loads site/assets/why-off.js through wallet.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

test('every page gets the greyed-button reasons through wallet.js, written as text only', () => {
  assert.match(read('site/assets/wallet.js'), /^import '\.\/why-off\.js';/m);
  const code = read('site/assets/why-off.js');
  assert.match(code, /line\.textContent = button\.dataset\.whyOff/);
  assert.doesNotMatch(code, /innerHTML|insertAdjacentHTML|outerHTML/);
  assert.match(code, /attributeFilter: \['disabled'\]/);
});

test('the buttons the UX review named carry a plain reason', () => {
  const want = {
    'site/airdrop/index.html': ['start'],
    'site/gift-links/index.html': ['claim'],
    'site/token-lock/index.html': ['send', 'setup'],
    'site/multisig/index.html': ['confirm-send', 'setup'],
  };
  for (const [page, ids] of Object.entries(want)) {
    const html = read(page);
    for (const id of ids) {
      const tag = new RegExp(`<button[^>]*id="${id}"[^>]*>`).exec(html)?.[0] ?? '';
      assert.match(tag, /data-why-off="[^"<>]{10,200}"/, `${page} #${id}`);
    }
  }
});
