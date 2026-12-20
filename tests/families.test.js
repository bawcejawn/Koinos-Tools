// Fix 20 (Carl, 2026-12-08): tools that do one job together are one page with tabs. Every tab is a live tool in
// one family only, the menus and the hub show one entry per family, and a search for any tab still finds it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { FAMILIES, familyOf, oneEntryPerFamily, rootOf, tabsOf } from '../site/assets/families.js';
import { browserSearch, browserTabs } from '../site/assets/shell.js';
import { TOOLS } from '../site/assets/site-map.js';

const registry = JSON.parse(readFileSync(new URL('../site/tools.json', import.meta.url), 'utf8'));
const live = registry.tools.filter((t) => t.status === 'live' && t.kind !== 'upgrade');

test('every tab is a live tool with a page, in one family only, and families have 2 or more tabs', () => {
  const seen = new Set();
  for (const f of FAMILIES) {
    assert.ok(f.tabs.length >= 2, `${f.id} has one tab`);
    assert.ok(f.name && f.icon && f.tagline, `${f.id} needs a name, icon and tagline`);
    for (const [id, label] of f.tabs) {
      assert.ok(live.some((t) => t.id === id && t.page), `${f.id}: ${id} is not a live tool with a page`);
      assert.ok(label, `${f.id}: ${id} has no tab label`);
      assert.ok(!seen.has(id), `${id} is in two families`);
      seen.add(id);
    }
  }
});

test('one entry per family, named as the family, in the first tab\'s place', () => {
  const listed = oneEntryPerFamily(live);
  const tabCount = FAMILIES.reduce((n, f) => n + f.tabs.length, 0);
  assert.equal(listed.length, live.length - tabCount + FAMILIES.length);
  const money = listed.find((t) => t.id === 'pay-links');
  assert.equal(money.name, 'Pay and get paid');
  assert.equal(money.tabs, 4);
  assert.ok(!listed.some((t) => ['gift-links', 'tip-jar', 'split-bill'].includes(t.id)));
  assert.equal(live.find((t) => t.id === 'pay-links').name, 'Pay me links', 'the original list is not changed');
  assert.equal(rootOf('tip-jar'), 'pay-links');
  assert.equal(rootOf('wallet-scanner'), 'wallet-scanner');
  assert.equal(familyOf('wallet-scanner'), null);
});

test('the tab strip of a family page marks the page it is on', () => {
  const tabs = tabsOf('gift-links', live);
  assert.deepEqual(tabs.map((t) => t.id), ['pay-links', 'gift-links', 'tip-jar', 'split-bill']);
  assert.deepEqual(tabs.filter((t) => t.current).map((t) => t.id), ['gift-links']);
  assert.deepEqual(tabsOf('wallet-scanner', live), []);
});

test('the tool browser shows one card per family, and a search for a tab or the family name finds it', () => {
  const cards = browserTabs().filter((g) => g.id !== 'popular').flatMap((g) => g.sections.flatMap((sec) => sec.tools.map((t) => t.id)));
  for (const f of FAMILIES) {
    const [root, ...rest] = f.tabs.map(([id]) => id);
    assert.equal(cards.filter((id) => id === root).length, 1, `${root} card`);
    for (const id of rest) assert.ok(!cards.includes(id), `${id} has its own card`);
  }
  const ids = (q) => browserSearch(q).map((t) => t.id);
  assert.ok(ids('tip jar').includes('tip-jar'));
  assert.ok(ids('check a token').includes('token-report-card'));
  assert.ok(ids('koincity').includes('koincity-stakes'));
  assert.ok(TOOLS.length > 0);
});

test('a family that already has its own tab bar (the wallet pages) gets no second strip, and every one of its pages has that bar', () => {
  for (const f of FAMILIES.filter((x) => x.ownTabs)) {
    for (const [id] of f.tabs) {
      const html = readFileSync(new URL(`../site/${id}/index.html`, import.meta.url), 'utf8');
      assert.match(html, /<nav class="wallet-tabs" data-current=/, `${id} has no wallet tab bar`);
    }
  }
  assert.match(readFileSync(new URL('../site/assets/shell.js', import.meta.url), 'utf8'), /familyOf\(tool\.id\)\.ownTabs\) return null/);
});
