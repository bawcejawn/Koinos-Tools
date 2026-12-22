// The website around every tool (site/assets/shell.js): menus, search, "More tools like this", footer.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { MENU_NAMES, siteMapSource } from '../scripts/site-map.js';
import { TOOLS } from '../site/assets/site-map.js';
import { GROUPS, GUIDES, NEXT_STEPS, OWN_SITES, POPULAR, browserSearch, browserTabs, currentTool, menuOf, moreLikeThis, myProfileShortcut, searchKind, searchShortcut, searchTools } from '../site/assets/shell.js';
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

test('searchTools finds a tool by name in any case, and drops a word that fits nothing (more in tests/search.test.js)', () => {
  assert.deepEqual(searchTools(''), []);
  assert.deepEqual(searchTools('   '), []);
  const port = searchTools('PORTFOLIO');
  assert.ok(port.some((t) => t.id === 'portfolio'));
  assert.equal(searchTools('portfolio zzzzzz')[0].id, 'portfolio');
  assert.deepEqual(searchTools('zzzzzz'), []);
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
  assert.match(css, /nav\.wallet-tabs ul \{ display: grid; grid-template-columns: repeat\(3,/);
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

test('the guides come first: the book and the tour together at the top of Home, the menu and the footer', () => {
  assert.deepEqual(OWN_SITES.map((x) => x.href), ['https://sams-koinos-book.pages.dev/', 'https://pocket-signer.pages.dev/']);
  assert.deepEqual(GUIDES.map((g) => g.id), ['book', 'site-tour']);
  assert.ok(TOOLS.some((t) => t.id === 'site-tour'), 'the tour is live');
  const home = read('site/index.html');
  const banners = home.slice(home.indexOf('class="hero-banners guides"'), home.indexOf('</header>'));
  assert.match(banners, /class="book-banner" href="\.\/book\/"/);
  assert.match(banners, /class="book-banner tour-banner" href="\.\/site-tour\/"/);
  assert.ok(home.indexOf('tour-banner') < home.indexOf('What do you want to do?'), 'the guides sit above the task tiles');
  // Pocket Signer is still one click away from Home, but as a plain line, like any other wallet (Carl, 2026-12-09).
  assert.doesNotMatch(home, /pocket-banner/);
  assert.match(home, /class="pocket-link" href="https:\/\/pocket-signer\.pages\.dev\/" target="_blank" rel="noopener"/);
  const shell = read('site/assets/shell.js');
  // Carl, 2026-12-09: the guides at the top of Home are enough; the top bar on other pages stays slim.
  assert.match(shell, /make\('div', \{ class: 'site-menus' \}, menu\)/, 'only All tools in the top bar');
  assert.doesNotMatch(shell, /site-guides/);
  assert.match(shell, /text: 'Start here'/, 'the guides still open the All tools menu');
  assert.match(read('site/assets/contents.js'), /OWN_SITES\.map/);
});

test('Home has a task tile for every group with games: Play a game opens the Play group', () => {
  const home = read('site/index.html');
  const tiles = home.slice(home.indexOf('What do you want to do?'), home.indexOf('</section>', home.indexOf('What do you want to do?')));
  assert.match(tiles, /<a class="task" href="contents\/\?group=play">[^\n]*Play a game/);
  const tools = JSON.parse(read('site/tools.json')).tools;
  assert.ok(tools.some((t) => t.category === 'play' && t.status === 'live'), 'the Play group has live games');
});

test('Home keeps A Few Pools and Knode Games up front, and a weekly reason to come back', () => {
  const home = read('site/index.html');
  assert.match(home, /class="friend-card afp" href="https:\/\/afewpools\.com\/\?ref=tools" target="_blank" rel="noopener"/);
  assert.match(home, /class="friend-card kg" href="https:\/\/knodegames\.com\/" target="_blank" rel="noopener"/);
  for (const id of ['this-week', 'new-on-koinos', 'token-grades']) {
    assert.match(home, new RegExp(`class="fresh-card" href="\\./${id}/"`));
    assert.ok(TOOLS.some((t) => t.id === id), `${id} is live`);
  }
});

test('keyboard: a skip link to the tool that never touches the address (a gift link holds its key after #)', () => {
  const shell = read('site/assets/shell.js');
  const link = shell.slice(shell.indexOf('function skipLink'), shell.indexOf('// Phones: a table wider'));
  assert.match(link, /e\.preventDefault\(\);/);
  assert.doesNotMatch(link, /location/);
  assert.match(read('site/assets/style.css'), /:focus-visible \{ outline: 3px solid var\(--accent\)/);
});

test('a group page is the contents with ?group=<id>; anything else shows the whole table', () => {
  assert.equal(pickedGroup('?group=wallet')?.id, 'wallet');
  assert.equal(pickedGroup('?group=nope'), null);
  assert.equal(pickedGroup(''), null);
  for (const g of GROUPS) assert.ok(g.blurb, `${g.id} has a one-line blurb for its page`);
});

test('search box: an address opens its profile card; a transaction id and an @name open their pages', () => {
  const a = '199cBBMxGYyJpS7Lr5wdEQpCmoPTweD8bB';
  assert.deepEqual(searchKind(` ${a} `), { kind: 'address', value: a });
  const s = searchShortcut(a);
  assert.match(s.href, /\/wallet-profile\/\?address=199cBBMxGYyJpS7Lr5wdEQpCmoPTweD8bB$/);
  assert.equal(s.name, 'Profile of 199cBB…D8bB');
  assert.match(myProfileShortcut(a).href, /\/wallet-profile\/\?address=199cBB/);
  assert.equal(myProfileShortcut('not an address'), null);
  assert.equal(myProfileShortcut(''), null);
  const tx = `0x1220${'AB'.repeat(32)}`;
  assert.match(searchShortcut(tx).href, new RegExp(`/tx-explainer/\\?id=0x1220${'ab'.repeat(32)}$`));
  assert.match(searchShortcut('@Carl').href, /\/names\/\?q=carl$/);
  for (const q of ['swap', 'mana calculator', '1short', '0x1234', '@', 'I0lO1abcdefghijklmnopqrstuvwxyz']) assert.equal(searchShortcut(q), null, q);
});

test('Carl 2026-12-20: the tool browser (All tools and Home) opens on "Most used", then a tab per group, every page in it', () => {
  const tabs = browserTabs();
  assert.equal(tabs[0].id, 'popular');
  assert.deepEqual(tabs.slice(1).map((g) => g.id), menuOf().map((g) => g.id));
  for (const id of POPULAR) assert.ok(TOOLS.some((t) => t.id === id), `${id} in Most used is a live tool`);
  assert.equal(tabs[0].sections[0].tools.length, new Set(POPULAR).size, 'no tool twice in Most used');
  const reached = new Set(tabs.flatMap((g) => g.sections.flatMap((s) => s.tools.flatMap((t) => [t.page, ...t.tabs.map((x) => x.page)]))));
  for (const t of TOOLS) assert.ok(reached.has(t.page), `${t.id} is in the tool browser`);
  // search: every word must match; the group and section names count; extra words (Home: the summary) count too
  assert.ok(browserSearch('mana station').some((t) => t.id === 'mana-sponsor'));
  assert.ok(browserSearch('stay safe').some((t) => t.id === 'wallet-scanner'));
  assert.deepEqual(browserSearch('qqqq nothing'), []);
  assert.deepEqual(browserSearch('   '), []);
  assert.ok(browserSearch('zebra', TOOLS, new Map([['portfolio', 'zebra']])).some((t) => t.id === 'portfolio'));
  const shell = read('site/assets/shell.js');
  assert.doesNotMatch(shell, /innerHTML|insertAdjacentHTML/, 'text only');
  assert.match(shell, /toolBrowser\(\{ start: own, hover: true, idPrefix: 'menu' \}\)/, 'the All tools menu is the tool browser');
});

test('Carl 2026-12-20: Mana Station is easy to find: Most used, its own Mana section in Wallet, and a spot on Home', () => {
  assert.ok(POPULAR.includes('mana-sponsor'));
  const wallet = browserTabs().find((g) => g.id === 'wallet');
  const mana = wallet.sections.find((sec) => sec.id === 'mana');
  assert.equal(mana.tools[0].id, 'mana-sponsor', 'first in the Mana section');
  assert.equal(wallet.sections[1].id, 'mana', 'right after See your wallet');
  const home = read('site/index.html');
  assert.match(home, /<a class="spotlight mana-spot" href="\.\/mana-sponsor\/">/);
  assert.ok(home.indexOf('mana-spot') < home.indexOf('id="tool-browser"'), 'above the tool list');
});

test('every place that counts tools counts the same ones: the Home headline, the menu tabs and the table of contents groups (T1)', async () => {
  const { toolTotals } = await import('../site/assets/registry.js');
  const registry = JSON.parse(readFileSync(new URL('../site/tools.json', import.meta.url), 'utf8'));
  const { live } = toolTotals(registry);
  assert.equal(TOOLS.length, live, 'site-map.js lists every live tool once');
  assert.equal(menuOf().reduce((sum, g) => sum + g.count, 0), live, 'the groups add up to the headline');
});

test('menus call a tool what its own page calls it, never by a standard\'s name', () => {
  for (const [id, name] of Object.entries(MENU_NAMES)) {
    assert.equal(TOOLS.find((t) => t.id === id)?.name, name, id);
    const h1 = readFileSync(new URL(`../site/${id}/index.html`, import.meta.url), 'utf8').match(/<h1[^>]*>([\s\S]*?)<\/h1>/)[1];
    assert.ok(h1.includes(name), `${id}: ${h1}`);
  }
});
