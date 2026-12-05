import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { CATEGORIES, escapeHtml, renderCard, renderCards, renderFeatured, renderGroups, validateRegistry } from '../site/assets/registry.js';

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

test('hub groups tools by category, in build order, and skips empty groups', () => {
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
  assert.match(one, /1 live of 1/);
  assert.ok(new Set(CATEGORIES.map((c) => c.id)).size === CATEGORIES.length);
});

test('with 20 or more tools, no group holds most of them', () => {
  if (registry.tools.length < 20) return;
  for (const c of CATEGORIES) {
    assert.ok(registry.tools.filter((t) => t.category === c.id).length <= registry.tools.length / 2, c.id);
  }
});

test('validator rejects bad entries', () => {
  const cases = [
    [(r) => { r.tools[0].id = 'Bad Id'; }, /id/],
    [(r) => { r.tools.push({ ...r.tools[0], number: 2 }); }, /used twice/],
    [(r) => { r.tools.push({ ...r.tools[0], id: 'b' }); }, /number 1 is used twice/],
    [(r) => { r.tools[0].status = 'done'; }, /status/],
    [(r) => { r.tools[0].kind = 'app'; }, /kind/],
    [(r) => { r.tools[0].category = 'misc'; }, /category/],
    [(r) => { delete r.tools[0].category; }, /category/],
    [(r) => { r.tools[0].summary = ' '; }, /summary/],
    [(r) => { r.tools[0].status = 'live'; }, /needs a page/],
    [(r) => { r.tools[0].page = '../evil'; }, /page/],
  ];
  for (const [mutate, expected] of cases) {
    const r = good();
    mutate(r);
    const problems = validateRegistry(r);
    assert.ok(problems.some((p) => expected.test(p)), `expected ${expected} in ${JSON.stringify(problems)}`);
  }
  assert.deepEqual(validateRegistry({}), ['registry must have a "tools" array']);
  assert.deepEqual(validateRegistry(good()), []);
});

test('cards escape text so a tool name cannot inject HTML', () => {
  const html = renderCard({ ...good().tools[0], name: '<img src=x onerror=alert(1)>' });
  assert.ok(!html.includes('<img'));
  assert.ok(html.includes('&lt;img'));
  assert.equal(escapeHtml(`"'&`), '&quot;&#39;&amp;');
});

test('cards link to the tool page only when there is one', () => {
  const tool = good().tools[0];
  assert.ok(!renderCard(tool).includes('<a '));
  assert.ok(renderCard({ ...tool, status: 'live', page: 'a-tool' }).includes('<a href="./a-tool/">'));
  assert.equal(renderCards(registry).match(/<article/g).length, registry.tools.length);
});

test('hub page loads the hub script and the tool list container', () => {
  const html = read('site/index.html');
  assert.match(html, /<script type="module" src="\.\/assets\/hub\.js"><\/script>/);
  assert.match(html, /id="tools"/);
  assert.match(read('site/assets/hub.js'), /fetch\('\.\/tools\.json'/);
  assert.match(read('site/assets/hub.js'), /renderGroups\(registry\)/);
});

test('the hub shows every live tool first, under "Ready to use now", with an Open button', () => {
  const html = renderFeatured(registry);
  const live = registry.tools.filter((t) => t.status === 'live');
  assert.ok(live.length > 0);
  assert.match(html, /^<section class="featured" id="ready"><h2>Ready to use now/);
  for (const tool of live) {
    assert.ok(html.includes(`data-id="${tool.id}"`), tool.id);
    assert.ok(html.includes(`<a class="button" href="./${tool.page}/">Open ${escapeHtml(tool.name)} →</a>`), tool.id);
  }
  assert.equal((html.match(/featured-card/g) ?? []).length, live.length);
  // koilib fixes, which Carl could not find, is one of them
  assert.ok(html.includes('href="./koilib-fixes/"'));
  // and the hub puts this section before the groups
  assert.match(read('site/assets/hub.js'), /renderFeatured\(registry\) \+ renderGroups\(registry\)/);
});

test('"Ready to use now" escapes text and is empty when nothing is live', () => {
  const html = renderFeatured({ tools: [{ ...good().tools[0], status: 'live', page: 'a-tool', name: '<img src=x onerror=alert(1)>', summary: '"><script>' }] });
  assert.ok(!html.includes('<img'));
  assert.ok(!html.includes('<script'));
  assert.equal(renderFeatured(good()), '');
  assert.equal(renderFeatured({ tools: [{ ...good().tools[0], status: 'live', page: null }] }), '');
});
