// Sections inside each group (site/assets/topics.js): the table of contents, menus and hub use them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { TOPICS, sectionsOf } from '../site/assets/topics.js';

const registry = JSON.parse(readFileSync(new URL('../site/tools.json', import.meta.url), 'utf8'));
const byId = new Map(registry.tools.map((t) => [t.id, t]));

test('every id in a section is a tool of that group, listed once', () => {
  const seen = new Set();
  for (const [category, sections] of Object.entries(TOPICS)) {
    assert.ok(registry.tools.some((t) => t.category === category), `${category} is a group`);
    for (const s of sections) {
      assert.match(s.id, /^[a-z-]+$/);
      assert.ok(s.label.length > 0 && s.label.length <= 30, s.label);
      for (const id of s.ids) {
        assert.ok(byId.has(id), `${id} is in tools.json`);
        assert.equal(byId.get(id).category, category, `${id} is in group ${category}`);
        assert.ok(!seen.has(id), `${id} listed once`);
        seen.add(id);
      }
    }
  }
});

test('sectionsOf: each tool once, section order kept, the rest under More, empty sections left out', () => {
  const tools = [
    { id: 'b', category: 'x' }, { id: 'a', category: 'x' }, { id: 'z', category: 'x' }, { id: 'o', category: 'y' },
  ];
  TOPICS.x = [{ id: 's1', label: 'One', ids: ['a', 'b'] }, { id: 's2', label: 'Two', ids: ['nope'] }];
  try {
    assert.deepEqual(sectionsOf('x', tools).map((s) => [s.label, s.tools.map((t) => t.id)]), [['One', ['a', 'b']], ['More', ['z']]]);
    assert.deepEqual(sectionsOf('y', tools).map((s) => [s.label, s.tools.map((t) => t.id)]), [['Tools', ['o']]]);
    assert.deepEqual(sectionsOf('none', tools), []);
  } finally {
    delete TOPICS.x;
  }
});

test('every live tool sits in exactly one section of its group', () => {
  const live = registry.tools.filter((t) => t.status === 'live' && t.page);
  for (const category of new Set(live.map((t) => t.category))) {
    const ids = sectionsOf(category, live).flatMap((s) => s.tools.map((t) => t.id));
    assert.deepEqual([...ids].sort(), live.filter((t) => t.category === category).map((t) => t.id).sort());
  }
});

test('table of contents: numbered parts, each live tool once, coming soon by part, text only', async () => {
  const { contentsOf, matches } = await import('../site/assets/contents.js');
  const parts = contentsOf(registry);
  assert.deepEqual(parts.map((p) => p.number), parts.map((_, i) => i + 1));
  const listed = parts.flatMap((p) => p.sections.flatMap((s) => s.tools.map((t) => t.id)));
  const live = registry.tools.filter((t) => t.status === 'live' && t.page && t.kind !== 'upgrade').map((t) => t.id);
  assert.deepEqual([...listed].sort(), [...live].sort());
  const soon = parts.flatMap((p) => p.soon.map((t) => t.id));
  assert.deepEqual([...soon].sort(), registry.tools.filter((t) => ['planned', 'building'].includes(t.status)).map((t) => t.id).sort());
  assert.ok(!listed.includes('fair-sale') && !soon.includes('fair-sale'), 'removed items are left out');
  assert.equal(matches({ name: 'Portfolio', tagline: 'What a wallet holds' }, ['wallet', 'holds']), true);
  assert.equal(matches({ name: 'Portfolio', tagline: '' }, ['zzz']), false);
  const src = readFileSync(new URL('../site/assets/contents.js', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /innerHTML|insertAdjacentHTML|document\.write/);
  const html = readFileSync(new URL('../site/contents/index.html', import.meta.url), 'utf8');
  assert.match(html, /<script type="module" src="\.\.\/assets\/contents\.js"><\/script>/);
  assert.match(html, /<script type="module" src="\.\.\/assets\/wallet\.js"><\/script>/);
});

test('the tool browser shows section headings inside big groups, and Home links the table of contents', async () => {
  const { browserTabs } = await import('../site/assets/shell.js');
  const wallet = browserTabs().find((g) => g.id === 'wallet');
  assert.ok(wallet.sections.some((sec) => sec.label === 'Stay safe'));
  assert.match(readFileSync(new URL('../site/index.html', import.meta.url), 'utf8'), /href="contents\/"/);
  assert.match(readFileSync(new URL('../site/assets/shell.js', import.meta.url), 'utf8'), /class: 'tb-head', text: sec\.label/);
});
