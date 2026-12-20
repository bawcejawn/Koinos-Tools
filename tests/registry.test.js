import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { CATEGORIES, comingSoon, isLiveUpgrade, toolTotals, totalsText, matchesQuery, validateRegistry } from '../site/assets/registry.js';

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

test('hub page loads the hub script and the tool browser (Carl, 2026-12-20: tools you can see on Home)', () => {
  const html = read('site/index.html');
  assert.match(html, /<script type="module" src="\.\/assets\/hub\.js"><\/script>/);
  assert.match(html, /<div id="tool-browser"/);
  const hub = read('site/assets/hub.js');
  assert.match(hub, /fetch\('\.\/tools\.json'/);
  assert.match(hub, /toolBrowser\(\{ search: true, soon, words, idPrefix: 'home' \}\)/);
  assert.doesNotMatch(hub, /innerHTML/, 'Home draws text only');
  // the browser sits right under the task tiles and the Mana Station spot, above everything else
  assert.ok(html.indexOf('What do you want to do?') < html.indexOf('id="tool-browser"'));
  assert.ok(html.indexOf('id="tool-browser"') < html.indexOf('Fresh on Koinos'));
  assert.doesNotMatch(html, /Browse by group|all-tools-fold|id="group-cards"/, 'the old group cards and folded card list are gone');
});

test('Home: Coming soon lists every tool not live yet, never a removed one or one with its own site', () => {
  const soon = comingSoon(registry);
  const expected = registry.tools.filter((t) => (t.status === 'planned' || t.status === 'building') && typeof t.site !== 'string');
  assert.deepEqual(soon.map((t) => t.id), expected.map((t) => t.id));
  for (const t of soon) assert.ok(t.name && t.icon && ['planned', 'building'].includes(t.status), t.id);
  const mine = comingSoon({ tools: [{ ...good().tools[0] }, { ...good().tools[0], id: 'b', status: 'removed' }, { ...good().tools[0], id: 'c', status: 'live', page: 'c' }] });
  assert.deepEqual(mine.map((t) => t.id), ['a-tool']);
});

test('tagline and icon are checked', () => {
  const problems = (tool) => validateRegistry({ tools: [{ ...good().tools[0], ...tool }] });
  assert.deepEqual(problems({}), []);
  assert.ok(problems({ icon: 'ab' }).some((p) => p.includes('icon')));
  assert.ok(problems({ icon: '<' }).some((p) => p.includes('icon')));
  assert.ok(problems({ tagline: 'x'.repeat(71) }).some((p) => p.includes('tagline')));
  assert.ok(problems({ tagline: '' }).some((p) => p.includes('tagline')));
});

test('search words match every word, ignore case, and look at name, summary and group', () => {
  const tool = registry.tools.find((t) => t.id === 'mana-calculator');
  assert.ok(matchesQuery(tool, ''));
  assert.ok(matchesQuery(tool, '  MANA  '));
  assert.ok(!matchesQuery(tool, 'mana zzzz'));
  const group = CATEGORIES.find((c) => c.id === tool.category);
  assert.ok(matchesQuery(tool, group.short));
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
