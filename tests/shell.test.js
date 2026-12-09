// The website around every tool (site/assets/shell.js): menus, search, "More tools like this", footer.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { siteMapSource } from '../scripts/site-map.js';
import { TOOLS } from '../site/assets/site-map.js';
import { GROUPS, NEXT_STEPS, OWN_SITES, currentTool, menuOf, moreLikeThis, searchTools } from '../site/assets/shell.js';
import { pickedGroup } from '../site/assets/contents.js';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const registry = JSON.parse(read('site/tools.json'));

test('site-map.js is in step with tools.json (run: node scripts/site-map.js)', () => {
  assert.equal(read('site/assets/site-map.js').replace(/\r\n/g, '\n'), siteMapSource(registry));
});

test('site map holds every live tool with a page, and only those', () => {
  const live = registry.tools.filter((t) => t.status === 'live' && t.page && t.kind !== 'upgrade').map((t) => t.id); // an upgrade lives on its tool's page
  assert.deepEqual(TOOLS.map((t) => t.id), live);
  for (const t of TOOLS) assert.ok(GROUPS.some((g) => g.id === t.category), `${t.id}: group ${t.category} has a menu`);
});

test('every group in tools.json has a menu', () => {
  for (const c of new Set(registry.tools.map((t) => t.category))) assert.ok(GROUPS.some((g) => g.id === c), c);
});

test('currentTool finds the page from its folder, with or without index.html', () => {
  const t = TOOLS[0];
  assert.equal(currentTool(`/Koinos-Tools/${t.page}/`)?.id, t.id);
  assert.equal(currentTool(`/Koinos-Tools/${t.page}/index.html`)?.id, t.id);
  assert.equal(currentTool('/Koinos-Tools/'), null);
  assert.equal(currentTool('/'), null);
});

test('moreLikeThis: next steps first, then the same group, never the tool itself, at most n', () => {
  const t = TOOLS.find((x) => !NEXT_STEPS[x.id] && TOOLS.filter((y) => y.category === x.category).length > 3);
  const more = moreLikeThis(t, 3);
  assert.equal(more.length, 3);
  for (const m of more) { assert.equal(m.category, t.category); assert.notEqual(m.id, t.id); }
  assert.deepEqual(moreLikeThis(null), []);
});

test('searchTools matches every word in name or tagline, case ignored', () => {
  assert.deepEqual(searchTools(''), []);
  assert.deepEqual(searchTools('   '), []);
  const port = searchTools('PORTFOLIO');
  assert.ok(port.some((t) => t.id === 'portfolio'));
  assert.deepEqual(searchTools('portfolio zzzzzz'), []);
});

test('shell writes text only (no innerHTML) and fetches nothing', () => {
  const src = read('site/assets/shell.js');
  assert.doesNotMatch(src, /innerHTML|outerHTML|insertAdjacentHTML|document\.write/);
  assert.doesNotMatch(src, /fetch\(|XMLHttpRequest|WebSocket/);
});

test('every page gets the shell through wallet.js', () => {
  assert.match(read('site/assets/wallet.js'), /^import '\.\/shell\.js';/m);
});

test('the picture book keeps its own look: no site menus or second wallet bar there', () => {
  assert.match(read('site/book/index.html'), /<body class="book-page"/);
  assert.match(read('site/assets/shell.js'), /contains\('book-page'\)/);
  assert.match(read('site/assets/style.css'), /body:not\(\.book\):not\(\.book-page\)/);
  assert.match(read('site/assets/wallet.js'), /book-page'\) \|\| document\.body\.classList\.contains\('book'\)\) return null/);
  assert.match(read('site/book/book.css'), /\.book-page > header \.tagline \{ display: none; \}/);
});

test('UX fix 19: More like this starts with the logical next step, and every next step is a real tool', () => {
  const ids = new Set(registry.tools.map((t) => t.id));
  for (const [from, list] of Object.entries(NEXT_STEPS)) {
    assert.ok(ids.has(from), from);
    for (const id of list) assert.ok(ids.has(id), `${from} -> ${id}`);
  }
  const scanner = registry.tools.find((t) => t.id === 'wallet-scanner');
  const live = registry.tools.filter((t) => t.status === 'live');
  assert.equal(moreLikeThis(scanner, 6, live)[0].id, 'allowances');
  assert.ok(!moreLikeThis(scanner, 6, live).some((t) => t.id === 'wallet-scanner'));
  // a tab never suggests its own family (fix 20): token list -> not the report card it sits next to
  const tokenList = registry.tools.find((t) => t.id === 'token-list');
  assert.ok(!moreLikeThis(tokenList, 6, live).some((t) => ['token-list', 'token-report-card', 'token-grades'].includes(t.id)));
});

test('UX fix 18: the home page has paths for checking a token, prices, the network and community', () => {
  const hub = read('site/index.html');
  for (const page of ['./token-report-card/', './koin-usd-price/', './health-board/', './community-polls/']) assert.ok(hub.includes(`href="${page}"`), page);
});

test('UX fixes 22-25: phone rules for tabs, addresses, wide tables, Copy buttons and the menu', () => {
  const css = read('site/assets/style.css');
  assert.match(css, /nav\.wallet-tabs ul \{ flex-wrap: wrap;/);
  assert.match(css, /button\.copy, \.copy-small, td \.copy-small \{ min-height: 44px;/);
  const shell = read('site/assets/shell.js');
  assert.match(shell, /SWIPE_HINT/);
  assert.match(shell, /for \(const d of bar\.querySelectorAll\('details\.site-menu'\)\) d\.open = open;/);
});

test('Carl 2026-12-09: one All tools menu reaches every live page in two clicks (a family lists its other tabs)', () => {
  const menu = menuOf();
  const reached = new Set(menu.flatMap((g) => g.sections.flatMap((s) => s.tools.flatMap((t) => [t.page, ...t.tabs.map((x) => x.page)]))));
  for (const t of TOOLS) assert.ok(reached.has(t.page), `${t.id} is in the All tools menu`);
  for (const g of menu) assert.equal(g.count, TOOLS.filter((t) => t.category === g.id).length, g.id);
  const shell = read('site/assets/shell.js');
  assert.doesNotMatch(shell, /for \(const g of GROUPS\) \{\s*const tools = .*\s*.*make\('details'/, 'no menu per group in the top bar');
});

test('Pocket Signer and the picture book are one click away: the menu, Home, the footer and the contents', () => {
  assert.deepEqual(OWN_SITES.map((x) => x.href), ['https://pocket-signer.github.io/', 'https://sams-koinos-book.github.io/']);
  assert.match(read('site/index.html'), /class="book-banner pocket-banner" href="https:\/\/pocket-signer\.github\.io\/" target="_blank" rel="noopener"/);
  assert.match(read('site/assets/contents.js'), /OWN_SITES\.map/);
});

test('a group page is the contents with ?group=<id>; anything else shows the whole table', () => {
  assert.equal(pickedGroup('?group=wallet')?.id, 'wallet');
  assert.equal(pickedGroup('?group=nope'), null);
  assert.equal(pickedGroup(''), null);
  for (const g of GROUPS) assert.ok(g.blurb, `${g.id} has a one-line blurb for its page`);
});
