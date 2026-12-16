import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { CATEGORIES, escapeHtml, isLiveUpgrade, filterHub, hubCountText, toolTotals, totalsText, hubOrder, matchesQuery, renderCard, renderCards, renderGroups, renderHub, validateRegistry } from '../site/assets/registry.js';
import { oneEntryPerFamily, rootOf } from '../site/assets/families.js';

const root = new URL('..', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');
const registry = JSON.parse(read('site/tools.json'));

const good = () => ({
  tools: [
    { id: 'a-tool', number: 1, name: 'A', icon: '🔓', tagline: 'Does a', kind: 'tool', category: 'wallet', status: 'planned', summary: 'Does a.', page: null },
  ],
});

test('site/tools.json is valid', () => {
  assert.deepEqual(validateRegistry(registry), []);
});

test('every live tool has a page folder with an index.html', () => {
  for (const tool of registry.tools.filter((t) => t.page)) {
    assert.ok(existsSync(new URL(`site/${tool.page}/index.html`, root)), `missing site/${tool.page}/index.html`);
  }
});

test('README roadmap lists every tool in the registry, in order', () => {
  const readme = read('README.md');
  let last = -1;
  for (const tool of registry.tools) {
    const at = readme.indexOf(tool.name);
    assert.ok(at >= 0, `README is missing "${tool.name}"`);
    assert.ok(at > last, `"${tool.name}" is out of order in the README`);
    last = at;
  }
});

test('README roadmap shows each tool\'s group', () => {
  const rows = read('README.md').split('\n').filter((line) => line.startsWith('| '));
  for (const tool of registry.tools) {
    const row = rows.find((line) => line.includes(tool.name));
    const group = CATEGORIES.find((c) => c.id === tool.category);
    assert.ok(row?.includes(`| ${group.short} |`), `README row for "${tool.name}" should say ${group.short}`);
  }
});

const onSite = registry.tools.filter((t) => t.status !== 'removed' && !isLiveUpgrade(t) && typeof t.site !== 'string');
// Tools that work together are one card for their page of tabs (fix 20, site/assets/families.js).
const notFirstTab = (t) => t.status === 'live' && rootOf(t.id) !== t.id;
const onHubCards = onSite.filter((t) => !notFirstTab(t));

test('hub groups tools by category, in group order, and skips empty groups', () => {
  const html = renderGroups(registry);
  assert.equal(html.match(/<article/g).length, onHubCards.length);
  // A group whose tools are all still planned (Play, for now) waits under Coming soon.
  const used = CATEGORIES.filter((c) => registry.tools.some((t) => t.category === c.id && t.status === 'live'));
  assert.equal(html.match(/<section class="group"/g).length, used.length);
  let last = -1;
  for (const c of used) {
    const at = html.indexOf(`id="group-${c.id}"`);
    assert.ok(at > last, `group ${c.id} out of order`);
    last = at;
  }
  const one = renderGroups({ tools: [{ ...good().tools[0], status: 'live', page: 'a-tool' }] });
  assert.equal(one.match(/<section/g).length, 1);
  assert.match(one, /1 tool</);
  assert.ok(new Set(CATEGORIES.map((c) => c.id)).size === CATEGORIES.length);
});

test('hub page loads the hub script and the tool list container', () => {
  const html = read('site/index.html');
  assert.match(html, /<script type="module" src="\.\/assets\/hub\.js"><\/script>/);
  assert.match(html, /id="tools"/);
  assert.match(read('site/assets/hub.js'), /fetch\('\.\/tools\.json'/);
  assert.match(read('site/assets/hub.js'), /renderHub\(registry\)/);
});

test('the hub shows every tool exactly once (Carl: no duplicate "ready" section)', () => {
  const html = renderHub(registry);
  for (const tool of registry.tools) {
    assert.equal(html.split(`data-id="${tool.id}"`).length - 1, tool.status === 'removed' || typeof tool.site === 'string' || isLiveUpgrade(tool) || notFirstTab(tool) ? 0 : 1, tool.id);
  }
  assert.equal(html.match(/<article/g).length, onHubCards.length);
  assert.ok(!html.includes('Ready to use now'));
  // every live tool's card is a link to its page (the whole card is clickable); koilib fixes, which
  // Carl could not find, is one
  for (const tool of oneEntryPerFamily(registry.tools.filter((t) => t.status === 'live' && !isLiveUpgrade(t)))) {
    assert.ok(html.includes(`<h3><a href="./${tool.page}/">${escapeHtml(tool.name)}</a></h3>`), tool.id);
    assert.ok(html.includes(`<p>${escapeHtml(tool.tagline)}</p>`), `${tool.id}: the card shows its one-line tagline`);
  }
  assert.ok(html.includes('href="./koilib-fixes/"'));
  assert.match(read('site/assets/hub.js'), /renderHub\(registry\)/);
});

test('the hub has a labelled search box and one jump link per group', () => {
  const html = renderHub(registry);
  assert.match(html, /<label class="sr-only" for="hub-search">/);
  assert.match(html, /<input type="search" id="hub-search"/);
  const onHub = (t) => t.status === 'live' && !isLiveUpgrade(t) && !notFirstTab(t);
  const used = CATEGORIES.filter((c) => registry.tools.some((t) => t.category === c.id && onHub(t)));
  assert.equal(html.match(/data-jump=/g).length, used.length);
  for (const c of used) {
    const n = registry.tools.filter((t) => t.category === c.id && onHub(t)).length;
    assert.ok(html.includes(`href="#group-${c.id}" data-jump="${c.id}">${escapeHtml(c.short)} <span class="n">${n}</span>`), c.id);
  }
  assert.ok(html.indexOf('hub-search') < html.indexOf('<section class="group"'));
});

test('status is a badge on the card; tools not live yet sit in one folded "Coming soon" section', () => {
  const base = { ...good().tools[0] };
  assert.match(renderCard(base), /<span class="pill pill-planned">Coming soon<\/span>/);
  assert.match(renderCard({ ...base, status: 'building' }), /Being built/);
  const live = renderCard({ ...base, status: 'live', page: 'a-tool' });
  assert.ok(!live.includes('pill'));
  assert.ok(live.includes('<a href="./a-tool/">'));
  assert.ok(!renderCard(base).includes('<a '), 'a tool that is not live has no link');
  assert.match(renderCard({ ...base, kind: 'standard' }), />Standard</);
  const groups = renderGroups({ tools: [base, { ...base, id: 'b', number: 2, status: 'live', page: 'b' }] });
  assert.match(groups, /1 tool</);
  assert.match(groups, /<section class="group soon" id="group-soon" data-group="soon"><h2>Coming soon <span class="count">1 tool<\/span><\/h2><details><summary>/);
  assert.ok(groups.indexOf('data-id="b"') < groups.indexOf('group-soon'), 'live tools first, coming soon last');
});

test('cards show the icon and tagline, escaped; tagline and icon are checked', () => {
  const base = { ...good().tools[0], status: 'live', page: 'a-tool', icon: '🔓', tagline: 'A <b>line</b>' };
  const html = renderCard(base);
  assert.ok(html.includes('<span class="tool-icon" aria-hidden="true">🔓</span>'));
  assert.ok(html.includes('<p>A &lt;b&gt;line&lt;/b&gt;</p>'));
  const problems = (tool) => validateRegistry({ tools: [{ ...good().tools[0], ...tool }] });
  assert.deepEqual(problems({}), []);
  assert.ok(problems({ icon: 'ab' }).some((p) => p.includes('icon')));
  assert.ok(problems({ icon: '<' }).some((p) => p.includes('icon')));
  assert.ok(problems({ tagline: 'x'.repeat(71) }).some((p) => p.includes('tagline')));
  assert.ok(problems({ tagline: '' }).some((p) => p.includes('tagline')));
});

test('inside a group, ready tools come first, then A to Z', () => {
  const t = (id, name, status) => ({ ...good().tools[0], id, name, status, page: status === 'live' ? id : null });
  const order = hubOrder([t('z', 'zeta', 'live'), t('p', 'Alpha', 'planned'), t('b', 'beta', 'live'), t('a', 'Alpha', 'live')]);
  assert.deepEqual(order.map((x) => x.id), ['a', 'b', 'z', 'p']);
});

test('search matches every word, ignores case, and looks at name, summary and group', () => {
  const tool = registry.tools.find((t) => t.id === 'mana-calculator');
  assert.ok(matchesQuery(tool, ''));
  assert.ok(matchesQuery(tool, '  MANA  '));
  assert.ok(!matchesQuery(tool, 'mana zzzz'));
  const group = CATEGORIES.find((c) => c.id === tool.category);
  assert.ok(matchesQuery(tool, group.short));
  const all = filterHub(registry, '');
  assert.equal(all.ids.size, onSite.length);
  // The same number as the top of Home (toolTotals), not the number of cards (one card per family of tabs).
  assert.equal(all.text, `Showing all ${onSite.length} tools.`);
  assert.equal(all.text, `Showing all ${toolTotals(registry).live + toolTotals(registry).coming + toolTotals(registry).later} tools.`);
  assert.equal(filterHub(registry, 'fair sale bonding').ids.size, 0, 'a removed tool is never found');
  const none = filterHub(registry, 'qqqqnothing');
  assert.equal(none.ids.size, 0);
  assert.ok(Object.values(none.groups).every((n) => n === 0));
  assert.match(none.text, /No tools match/);
  const some = filterHub(registry, 'mana');
  assert.ok(some.ids.has('mana-calculator'));
  assert.equal(some.text, hubCountText(onSite.filter((t) => matchesQuery(t, 'mana')).length, onSite.length));
  assert.equal(Object.values(some.groups).reduce((a, b) => a + b, 0), some.ids.size);
});

test('hub cards escape text from tools.json', () => {
  const html = renderHub({ tools: [{ ...good().tools[0], status: 'live', page: 'a-tool', name: '<img src=x onerror=alert(1)>', summary: '"><script>' }] });
  assert.ok(!html.includes('<img'));
  assert.ok(!html.includes('<script'));
});

test('the hub has a "Support this project" spot; a tip address, once set, must be a Koinos address', () => {
  const html = read('site/index.html');
  assert.match(html, /<section class="support" id="support"[\s\S]*Support this project[\s\S]*<div id="donate">/);
  assert.match(read('site/assets/hub.js'), /code\.textContent = address/, 'the address is shown as text');
  assert.deepEqual(validateRegistry({ ...good(), donate: { koinos: null } }), []);
  assert.deepEqual(validateRegistry({ ...good(), donate: { koinos: '1KoinosAddressxxxxxxxxxxxxxx' } }), []);
  assert.ok(validateRegistry({ ...good(), donate: { koinos: '<script>' } }).some((p) => p.includes('donate')));
  assert.ok(validateRegistry({ ...good(), donate: { koinos: '0xabc' } }).some((p) => p.includes('donate')));
});

test('the hub\'s tip address is Carl\'s real Koinos address (checksum ok) with a Send a tip button to the tip jar', async () => {
  const { readFileSync } = await import('node:fs');
  const { utils } = await import('koilib');
  const registry = JSON.parse(readFileSync(new URL('../site/tools.json', import.meta.url), 'utf8'));
  assert.equal(registry.donate.koinos, '199cBBMxGYyJpS7Lr5wdEQpCmoPTweD8bB'); // Carl, 2026-12-06
  assert.equal(utils.isChecksumAddress(registry.donate.koinos), true);
  const hub = readFileSync(new URL('../site/assets/hub.js', import.meta.url), 'utf8');
  assert.match(hub, /tip\.href = `\.\/tip-jar\/\?to=\$\{encodeURIComponent\(address\)\}/);
  assert.doesNotMatch(hub.slice(hub.indexOf('function showTipAddress'), hub.indexOf('try {')), /innerHTML/);
});

test('an upgrade names the tool it upgrades, and once live it shares that page and has no hub card', () => {
  const base = good().tools[0];
  const tool = { ...base, status: 'live', page: 'a-tool' };
  const up = { ...base, id: 'a-tool-more', number: 2, name: 'A, more', kind: 'upgrade', upgrades: 'a-tool' };
  assert.deepEqual(validateRegistry({ tools: [tool, up] }), []);
  assert.deepEqual(validateRegistry({ tools: [tool, { ...up, status: 'live', page: 'a-tool' }] }), []);
  assert.match(validateRegistry({ tools: [tool, { ...up, status: 'live', page: 'elsewhere' }] }).join(), /must be the page of a-tool/);
  assert.match(validateRegistry({ tools: [tool, { ...up, upgrades: 'nothing' }] }).join(), /upgrades "nothing"/);
  assert.match(validateRegistry({ tools: [tool, { ...up, upgrades: undefined }] }).join(), /names the tool it upgrades/);
  assert.match(validateRegistry({ tools: [{ ...tool, upgrades: 'a-tool' }] }).join(), /only an upgrade has that field/);
  assert.match(validateRegistry({ tools: [tool, { ...up, id: 'u2', number: 3 }, { ...up, upgrades: 'u2' }] }).join(), /not an upgrade/);
  // Planned: shown under Coming soon with an Upgrade badge. Live: no card of its own, not counted.
  const planned = renderHub({ tools: [tool, up] });
  assert.match(planned, /data-id="a-tool-more"[\s\S]*>Upgrade</);
  const live = { tools: [tool, { ...up, status: 'live', page: 'a-tool' }] };
  assert.ok(!renderHub(live).includes('data-id="a-tool-more"'));
  assert.match(renderHub(live), /Showing all 1 tools\./);
  assert.equal(filterHub(live, '').ids.size, 1);
});

test('every upgrade on the real list names a real tool', () => {
  for (const t of registry.tools.filter((x) => x.kind === 'upgrade')) {
    assert.ok(registry.tools.some((x) => x.id === t.upgrades && x.kind !== 'upgrade'), `${t.id} upgrades ${t.upgrades}`);
  }
});

test('UX fix 29: the hub says how many tools are live and how many are coming, upgrades not counted twice', () => {
  const registry = JSON.parse(readFileSync(new URL('../site/tools.json', import.meta.url), 'utf8'));
  const { live, coming } = toolTotals(registry);
  assert.ok(live >= 50);
  assert.equal(coming, 0, 'Carl scrapped every unbuilt item (2026-12-12); Pocket Signer has its own site');
  const pages = registry.tools.filter((t) => t.status === 'live' && !isLiveUpgrade(t)).length;
  assert.equal(live, pages);
  assert.equal(totalsText({ live: 50, coming: 42 }), '🧰 50 tools live, 42 coming next');
  assert.equal(totalsText({ live: 50, coming: 12, later: 24 }), '🧰 50 tools live, 12 coming next, 24 saved for later');
  assert.equal(totalsText({ live: 7, coming: 0 }), '🧰 7 tools live');
  // Carl, 2026-12-11: his picks are "coming next"; the rest (parked) are "saved for later".
  const { later } = toolTotals(registry);
  const notLive = registry.tools.filter((t) => t.status !== 'live' && t.status !== 'removed' && typeof t.site !== 'string');
  assert.equal(coming, notLive.filter((t) => !t.parked).length);
  assert.equal(later, notLive.filter((t) => t.parked).length);
  assert.equal(coming + later, notLive.length);
  assert.match(readFileSync(new URL('../site/index.html', import.meta.url), 'utf8'), /<li id="hub-totals" hidden><\/li>/);
});

test('UX fix 26: every page has the site icon', async () => {
  const { readdirSync } = await import('node:fs');
  const site = new URL('../site/', import.meta.url);
  for (const d of readdirSync(site, { withFileTypes: true })) {
    if (!d.isDirectory() || ['lib', 'assets'].includes(d.name)) continue;
    const page = new URL(`${d.name}/index.html`, site);
    if (!existsSync(page)) continue;
    assert.match(readFileSync(page, 'utf8'), /<link rel="icon" href="[^"]+" type="image\/svg\+xml">/, d.name);
  }
  assert.ok(existsSync(new URL('assets/favicon.svg', site)));
});
