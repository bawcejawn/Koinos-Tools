import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { CATEGORIES, renderRoadmap, renderRoadmapStep, roadmapSummary, visibleIds } from '../site/assets/registry.js';

const root = new URL('..', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');
const registry = JSON.parse(read('site/tools.json'));

const tool = (id, status, category = 'wallet', extra = {}) => ({
  id, number: id.length, name: `Name ${id}`, kind: 'tool', category, status,
  summary: `Does ${id}.`, page: status === 'live' ? id : null, ...extra,
});

test('summary counts each status and picks the next item to build', () => {
  const r = { tools: [tool('a', 'live'), tool('bb', 'planned'), tool('ccc', 'building'), tool('dddd', 'planned')] };
  const s = roadmapSummary(r);
  assert.deepEqual({ total: s.total, live: s.live, building: s.building, planned: s.planned }, { total: 4, live: 1, building: 1, planned: 2 });
  assert.equal(s.next.id, 'ccc', 'an item being built comes before planned ones');
  assert.equal(roadmapSummary({ tools: [tool('a', 'live'), tool('bb', 'planned')] }).next.id, 'bb');
  assert.equal(roadmapSummary({ tools: [tool('a', 'live')] }).next, null);
});

test('roadmap shows every item once, in build order, numbered from 1', () => {
  const html = renderRoadmap(registry);
  assert.equal(html.match(/<li class="step/g).length, registry.tools.length);
  let last = -1;
  registry.tools.forEach((t, i) => {
    const at = html.indexOf(`data-id="${t.id}"`);
    assert.ok(at > last, `${t.id} out of order`);
    last = at;
    assert.ok(html.slice(at).includes(`>${i + 1}</span>`), `${t.id} should be step ${i + 1}`);
  });
  const live = registry.tools.filter((t) => t.status === 'live').length;
  assert.match(html, new RegExp(`${live} of ${registry.tools.length} live`));
  assert.match(html, new RegExp(`<progress max="${registry.tools.length}" value="${live}"`));
});

test('roadmap has one filter button per used group, plus All', () => {
  const html = renderRoadmap(registry);
  const used = CATEGORIES.filter((c) => registry.tools.some((t) => t.category === c.id));
  assert.equal(html.match(/data-filter="/g).length, used.length + 1);
  assert.match(html, /data-filter="all" aria-pressed="true"/);
  const one = renderRoadmap({ tools: [tool('a', 'planned', 'trading')] });
  assert.equal(one.match(/data-filter="/g).length, 2);
  assert.match(one, /data-filter="trading"/);
  assert.match(one, /Next up:<\/strong> Name a/);
});

test('says so when everything is live', () => {
  assert.match(renderRoadmap({ tools: [tool('a', 'live')] }), /Everything on the list is live/);
});

test('filter shows only the picked group, in build order', () => {
  const r = { tools: [tool('a', 'live', 'wallet'), tool('bb', 'planned', 'network'), tool('ccc', 'planned', 'wallet')] };
  assert.deepEqual(visibleIds(r, 'all'), ['a', 'bb', 'ccc']);
  assert.deepEqual(visibleIds(r, 'wallet'), ['a', 'ccc']);
  assert.deepEqual(visibleIds(r, 'trading'), []);
});

test('only live items link to their page, and links stay inside the site', () => {
  assert.match(renderRoadmapStep(tool('a', 'live'), 1), /<a href="\.\.\/a\/">Name a<\/a>/);
  assert.ok(!renderRoadmapStep(tool('a', 'planned', 'wallet', { page: 'a' }), 1).includes('<a '));
  assert.ok(!renderRoadmapStep(tool('a', 'building', 'wallet', { page: 'a' }), 1).includes('<a '));
});

test('roadmap escapes text so tool data cannot inject HTML', () => {
  const bad = '<img src=x onerror=alert(1)>';
  const html = renderRoadmap({ tools: [tool('a', 'planned', 'wallet', { name: bad, summary: bad })] });
  assert.ok(!html.includes('<img'));
  assert.ok(html.includes('&lt;img'));
  const step = renderRoadmapStep(tool('a', 'live', 'wallet', { id: '"x', category: '"><b>', page: 'a"b' }), 1);
  assert.ok(!step.includes('"x"') && !step.includes('<b>') && !step.includes('a"b'));
});

test('roadmap page loads its script with a strict content policy', () => {
  const html = read('site/roadmap/index.html');
  assert.match(html, /<script type="module" src="\.\.\/assets\/roadmap\.js"><\/script>/);
  assert.match(html, /id="roadmap"/);
  const csp = html.match(/Content-Security-Policy" content="([^"]+)"/)[1];
  assert.match(csp, /default-src 'none'/);
  assert.match(csp, /script-src 'self';/);
  assert.ok(!csp.includes('unsafe'), 'no unsafe-inline or unsafe-eval');
  assert.ok(!/<input/i.test(html), 'no input fields');
  const js = read('site/assets/roadmap.js');
  assert.match(js, /fetch\('\.\.\/tools\.json'/);
  assert.match(js, /validateRegistry\(registry\)/);
  assert.match(js, /renderRoadmap\(registry\)/);
});

test('hub and README link to the roadmap page', () => {
  assert.match(read('site/index.html'), /href="\.\/roadmap\/"/);
  assert.ok(read('README.md').includes('https://bawcejawn.github.io/Koinos-Tools/roadmap/'));
});
