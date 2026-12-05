import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { escapeHtml, renderCard, renderCards, validateRegistry } from '../site/assets/registry.js';

const root = new URL('..', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');
const registry = JSON.parse(read('site/tools.json'));

const good = () => ({
  tools: [
    { id: 'a-tool', number: 1, name: 'A', kind: 'tool', status: 'planned', summary: 'Does a.', page: null },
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

test('validator rejects bad entries', () => {
  const cases = [
    [(r) => { r.tools[0].id = 'Bad Id'; }, /id/],
    [(r) => { r.tools.push({ ...r.tools[0], number: 2 }); }, /used twice/],
    [(r) => { r.tools.push({ ...r.tools[0], id: 'b' }); }, /number 1 is used twice/],
    [(r) => { r.tools[0].status = 'done'; }, /status/],
    [(r) => { r.tools[0].kind = 'app'; }, /kind/],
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
});
