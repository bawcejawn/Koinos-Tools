// The twelve categories and their sections (site/assets/topics.js): Home, the menu, the footer and the contents use them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { FALLBACK, GROUPS, OLD_GROUPS, TOPICS, categoryOf, sectionsOf } from '../site/assets/topics.js';
import { FAMILIES } from '../site/assets/families.js';
import { SIGNS } from '../site/assets/signs.js';
import { SPOTS } from '../site/assets/spots.js';

const registry = JSON.parse(readFileSync(new URL('../site/tools.json', import.meta.url), 'utf8'));
const byId = new Map(registry.tools.map((t) => [t.id, t]));

const live = registry.tools.filter((t) => t.status === 'live' && t.page && t.kind !== 'upgrade');

test('twelve categories, each with words, a colour, a drawing, a spotlight tool of its own and a project', () => {
  const css = readFileSync(new URL('../site/assets/look.css', import.meta.url), 'utf8');
  assert.deepEqual(GROUPS.map((g) => g.id), Object.keys(TOPICS));
  assert.equal(GROUPS.length, 12);
  for (const g of GROUPS) {
    assert.ok(g.label && g.blurb && g.blurb.length <= 34, g.id);
    assert.ok(css.includes(`[data-cat="${g.id}"] { --cat:`), `${g.id} has a colour`);
    assert.ok(SIGNS[g.id], `${g.id} has a drawing`);
    assert.equal(categoryOf(byId.get(g.spotlight)), g.id, `${g.id}: its spotlight tool is one of its own`);
    assert.ok(SPOTS[g.project], `${g.id}: ${g.project} is a project`);
  }
});

test('every id in a section is a live tool, listed once; section ids are not used twice', () => {
  const ids = Object.values(TOPICS).flat().flatMap((s) => s.ids);
  for (const id of ids) assert.ok(live.some((t) => t.id === id), `${id} is live`);
  assert.equal(new Set(ids).size, ids.length);
  const sections = Object.values(TOPICS).flat().map((s) => s.id);
  assert.equal(new Set(sections).size, sections.length);
  for (const s of Object.values(TOPICS).flat()) assert.ok(/^[a-z-]+$/.test(s.id) && s.label.length > 0 && s.label.length <= 30, s.label);
});

test('sectionsOf: every tool in one category and one section, in order; a tool not listed goes under More of its group', () => {
  const placed = GROUPS.flatMap((g) => sectionsOf(g.id, live).flatMap((s) => s.tools.map((t) => t.id)));
  assert.deepEqual([...placed].sort(), live.map((t) => t.id).sort());
  const tools = [{ id: 'proof-of-when', category: 'wallet' }, { id: 'portfolio', category: 'wallet' }, { id: 'brand-new', category: 'wallet' }, { id: 'odd', category: 'nope' }];
  assert.deepEqual(sectionsOf('see', tools).map((s) => [s.label, s.tools.map((t) => t.id)]), [['See your wallet', ['portfolio']], ['Keep records', ['proof-of-when']], ['More', ['brand-new']]]);
  assert.deepEqual(sectionsOf('learn', tools).map((s) => [s.label, s.tools.map((t) => t.id)]), [['Tools', ['odd']]]);
  assert.deepEqual(sectionsOf('mana', tools), []);
});

test('every group of tools.json has a category to fall back to, and its old links still open', () => {
  for (const c of new Set(registry.tools.map((t) => t.category))) {
    assert.ok(TOPICS[FALLBACK[c]], c);
    assert.ok(OLD_GROUPS[c].every((id) => TOPICS[id]), c);
  }
  assert.deepEqual([...new Set(Object.values(OLD_GROUPS).flat())].sort(), Object.keys(TOPICS).sort());
});

test('table of contents: numbered parts, each live tool once, coming soon by part, text only', async () => {
  const { contentsOf, matches } = await import('../site/assets/contents.js');
  const parts = contentsOf(registry);
  assert.deepEqual(parts.map((p) => p.number), parts.map((_, i) => i + 1));
  const listed = parts.flatMap((p) => p.sections.flatMap((s) => s.tools.map((t) => t.id)));
  assert.deepEqual([...listed].sort(), live.map((t) => t.id).sort());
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

test('the menu shows section headings inside a category, and Home links the table of contents', () => {
  assert.match(readFileSync(new URL('../site/index.html', import.meta.url), 'utf8'), /href="contents\/"/);
  assert.match(readFileSync(new URL('../site/assets/shell.js', import.meta.url), 'utf8'), /class: 'tb-head', text: sec\.label/);
});

test('the tabs of one tool keep one colour: a family sits in one category (the wallet pages have a tab bar of their own)', () => {
  for (const f of FAMILIES.filter((x) => !x.ownTabs)) {
    assert.equal(new Set(f.tabs.map(([id]) => categoryOf(byId.get(id)))).size, 1, f.id);
  }
});
