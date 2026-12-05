import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { CATEGORIES, escapeHtml, filterHub, hubCountText, hubOrder, matchesQuery, renderCard, renderCards, renderGroups, renderHub, validateRegistry } from '../site/assets/registry.js';

const root = new URL('..', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');
const registry = JSON.parse(read('site/tools.json'));

const good = () => ({
  tools: [
    { id: 'a-tool', number: 1, name: 'A', kind: 'tool', category: 'wallet', status: 'planned', summary: 'Does a.', page: null },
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

test('hub groups tools by category, in group order, and skips empty groups', () => {
  const html = renderGroups(registry);
  assert.equal(html.match(/<article/g).length, registry.tools.length);
  const used = CATEGORIES.filter((c) => registry.tools.some((t) => t.category === c.id));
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
    assert.equal(html.split(`data-id="${tool.id}"`).length - 1, 1, tool.id);
  }
  assert.equal(html.match(/<article/g).length, registry.tools.length);
  assert.ok(!html.includes('Ready to use now'));
  // every live tool has an Open button to its page; koilib fixes, which Carl could not find, is one
  for (const tool of registry.tools.filter((t) => t.status === 'live')) {
    assert.ok(html.includes(`<a class="button" href="./${tool.page}/" aria-label="Open ${escapeHtml(tool.name)}">Open</a>`), tool.id);
  }
  assert.ok(html.includes('href="./koilib-fixes/"'));
  assert.match(read('site/assets/hub.js'), /renderHub\(registry\)/);
});

test('the hub has a labelled search box and one jump link per group', () => {
  const html = renderHub(registry);
  assert.match(html, /<label class="sr-only" for="hub-search">/);
  assert.match(html, /<input type="search" id="hub-search"/);
  const used = CATEGORIES.filter((c) => registry.tools.some((t) => t.category === c.id));
  assert.equal(html.match(/data-jump=/g).length, used.length);
  for (const c of used) {
    const n = registry.tools.filter((t) => t.category === c.id).length;
    assert.ok(html.includes(`href="#group-${c.id}" data-jump="${c.id}">${escapeHtml(c.short)} <span class="n">${n}</span>`), c.id);
  }
  assert.ok(html.indexOf('hub-search') < html.indexOf('<section class="group"'));
});

test('status is a badge on the card, not a separate section', () => {
  const base = { ...good().tools[0] };
  assert.match(renderCard(base), /<span class="pill pill-planned">Coming soon<\/span>/);
  assert.match(renderCard({ ...base, status: 'building' }), /Being built/);
  const live = renderCard({ ...base, status: 'live', page: 'a-tool' });
  assert.ok(!live.includes('pill'));
  assert.ok(live.includes('>Open</a>'));
  assert.ok(!renderCard(base).includes('>Open</a>'));
  assert.match(renderCard({ ...base, kind: 'standard' }), />Standard</);
  const groups = renderGroups({ tools: [base, { ...base, id: 'b', number: 2, status: 'live', page: 'b' }] });
  assert.match(groups, /2 tools, 1 coming soon/);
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
  assert.equal(all.ids.size, registry.tools.length);
  assert.equal(all.text, `Showing all ${registry.tools.length} tools.`);
  const none = filterHub(registry, 'qqqqnothing');
  assert.equal(none.ids.size, 0);
  assert.ok(Object.values(none.groups).every((n) => n === 0));
  assert.match(none.text, /No tools match/);
  const some = filterHub(registry, 'mana');
  assert.ok(some.ids.has('mana-calculator'));
  assert.equal(some.text, hubCountText(some.ids.size, registry.tools.length));
  assert.equal(Object.values(some.groups).reduce((a, b) => a + b, 0), some.ids.size);
});

test('hub cards escape text from tools.json', () => {
  const html = renderHub({ tools: [{ ...good().tools[0], status: 'live', page: 'a-tool', name: '<img src=x onerror=alert(1)>', summary: '"><script>' }] });
  assert.ok(!html.includes('<img'));
  assert.ok(!html.includes('<script'));
});
