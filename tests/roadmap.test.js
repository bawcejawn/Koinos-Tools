import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { CATEGORIES, renderRoadmap, renderRoadmapStep, renderUpNext, roadmapSummary, upNext, validateRegistry, visibleIds } from '../site/assets/registry.js';

const root = new URL('..', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');
const registry = JSON.parse(read('site/tools.json'));

const tool = (id, status, category = 'wallet', extra = {}) => ({
  id, number: id.length, name: `Name ${id}`, kind: 'tool', category, status,
  summary: `Does ${id}.`, icon: '🔓', tagline: `Does ${id}`, page: status === 'live' ? id : null, ...extra,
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
  const kept = registry.tools.filter((t) => t.status !== 'removed').length;
  assert.match(html, new RegExp(`${live} of ${kept} live`));
  assert.match(html, new RegExp(`<progress max="${kept}" value="${live}"`));
});

test('a removed item keeps its number, has no page, is shown as Removed and does not count toward the total', () => {
  const r = { tools: [tool('a', 'live'), tool('bb', 'removed'), tool('ccc', 'planned')] };
  const s = roadmapSummary(r);
  assert.deepEqual({ total: s.total, live: s.live, removed: s.removed }, { total: 2, live: 1, removed: 1 });
  assert.equal(s.next.id, 'ccc');
  const html = renderRoadmap(r);
  assert.match(html, /<li class="step status-removed" data-id="bb">/);
  assert.match(html, /pill-removed">Removed</);
  assert.match(html, /Removed 1</);
  // Carl removed the fair sale (2026-12-06): its number stays, nothing is left on the site
  const fair = registry.tools.find((t) => t.id === 'fair-sale');
  assert.equal(fair.status, 'removed');
  assert.equal(fair.number, 41);
  assert.equal(fair.page, null);
  assert.ok(!existsSync(new URL('site/fair-sale/', root)) && !existsSync(new URL('tools/fair-sale/', root)));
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
  // "Being built 0" is not shown; a real count is.
  assert.doesNotMatch(renderRoadmap({ tools: [tool('a', 'live'), tool('bb', 'planned')] }), /Being built 0/);
  assert.match(renderRoadmap({ tools: [tool('a', 'building')] }), /Being built 1/);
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

test('2026-12-12: the roadmap page is gone (Carl scrapped what was planned); nothing links to it', () => {
  assert.equal(existsSync(new URL('../site/roadmap', import.meta.url)), false);
  for (const f of ['site/index.html', 'site/assets/shell.js', 'site/assets/contents.js', 'site/book/book.js', 'README.md']) {
    assert.doesNotMatch(read(f), /roadmap\//, `${f} still links to the roadmap page`);
  }
});

// ---- Keeping the roadmap current (Carl, 2026-12-05) ----
// Every planned item goes on the roadmap as soon as it is planned, and switches to live in the
// pull request that builds it. These checks make both hard to forget.

// Items added after the first list are numbered one after another from here, with no gaps.
const FIRST_SEQUENTIAL_NUMBER = 28;

function readmeRows() {
  return read('README.md').split('\n')
    .filter((line) => /^\| \d+ \| \d+ \|/.test(line))
    .map((line) => {
      const cells = line.split('|').slice(1, -1).map((c) => c.trim());
      return { order: Number(cells[0]), number: Number(cells[1]), status: cells[cells.length - 1], line };
    });
}

test('README roadmap rows match tools.json: order, number and status', () => {
  const rows = readmeRows();
  assert.equal(rows.length, registry.tools.length, 'one README row per item in site/tools.json');
  registry.tools.forEach((t, i) => {
    const row = rows[i];
    assert.ok(row.line.includes(t.name), `README row ${i + 1} should be "${t.name}"`);
    assert.equal(row.order, i + 1, `"${t.name}" should be order ${i + 1}`);
    assert.equal(row.number, t.number, `"${t.name}" should have number ${t.number}`);
    assert.equal(row.status, t.status, `"${t.name}" status in README should be ${t.status}`);
  });
});

test(`items from number ${FIRST_SEQUENTIAL_NUMBER} on are numbered one after another, in build order`, () => {
  const later = registry.tools.filter((t) => t.number >= FIRST_SEQUENTIAL_NUMBER).map((t) => t.number);
  assert.deepEqual(later, later.map((_, i) => FIRST_SEQUENTIAL_NUMBER + i));
  const first = registry.tools.findIndex((t) => t.number >= FIRST_SEQUENTIAL_NUMBER);
  if (first >= 0) {
    assert.ok(registry.tools.slice(first).every((t) => t.number >= FIRST_SEQUENTIAL_NUMBER),
      'new items go at the end of the list');
  }
});

test('an item whose page has been built is marked live', () => {
  for (const t of registry.tools.filter((x) => x.status !== 'live')) {
    for (const folder of new Set([t.id, t.page].filter(Boolean))) {
      assert.ok(!existsSync(new URL(`site/${folder}/index.html`, root)),
        `site/${folder}/ exists, so "${t.name}" should be live in site/tools.json and the README`);
    }
  }
});

test('every item a research note plans is on the roadmap', () => {
  const numbers = new Set(registry.tools.map((t) => t.number));
  const dir = new URL('docs/research/', root);
  for (const file of readdirSync(dir).filter((f) => f.endsWith('.md'))) {
    const text = readFileSync(new URL(file, dir), 'utf8');
    for (const [, n] of text.matchAll(/^#{2,3} Item (\d+)\b/gm)) {
      assert.ok(numbers.has(Number(n)), `docs/research/${file} plans item ${n}, which is missing from site/tools.json`);
    }
  }
});

// ---- Build order (Carl, 2026-12-09) ----
// Numbers never move, so what to build next is its own list: buildOrder in site/tools.json.

test('buildOrder picks Next up and is shown on the roadmap, in its order, escaped', () => {
  const r = { buildOrder: ['dddd', 'a', 'bb'], tools: [tool('a', 'live'), tool('bb', 'planned'), tool('ccc', 'building'), tool('dddd', 'planned', 'wallet', { name: '<b>x' })] };
  assert.deepEqual(validateRegistry(r), []);
  assert.deepEqual(upNext(r).map((t) => t.id), ['dddd', 'bb'], 'live items drop out of the list');
  assert.equal(roadmapSummary(r).next.id, 'dddd', 'the build order wins over list order');
  const html = renderRoadmap(r);
  assert.match(html, /<summary>Build order: the next 2<\/summary>/);
  assert.ok(html.indexOf('data-next="dddd"') < html.indexOf('data-next="bb"'));
  assert.ok(!html.includes('<b>x') && html.includes('&lt;b&gt;x'));
  assert.ok(!renderRoadmap({ tools: [tool('a', 'planned')] }).includes('up-next'), 'no list without a buildOrder');
});

test('buildOrder names only items on the list, once each, never removed ones', () => {
  const tools = [tool('a', 'planned'), tool('bb', 'removed')];
  assert.match(validateRegistry({ buildOrder: ['zz'], tools }).join(), /not on the list/);
  assert.match(validateRegistry({ buildOrder: ['bb'], tools }).join(), /was removed/);
  assert.match(validateRegistry({ buildOrder: ['a', 'a'], tools }).join(), /twice/);
  assert.match(validateRegistry({ buildOrder: 'a', tools }).join(), /must be a list/);
});

test('every planned item is in the build order, and the README lists the same order', () => {
  const order = registry.buildOrder;
  assert.deepEqual(validateRegistry(registry), []);
  for (const t of registry.tools.filter((x) => x.status === 'planned')) {
    assert.ok(order.includes(t.id), `"${t.name}" is planned, so it needs a place in buildOrder`);
  }
  const section = read('README.md').split('### Build order')[1]?.split('\n## ')[0] ?? '';
  const listed = [...section.matchAll(/^\d+\. .*?#(\d+)\b/gm)].map((m) => Number(m[1]));
  assert.deepEqual(listed, order.map((id) => registry.tools.find((t) => t.id === id).number),
    'README "Build order" lists the same items as buildOrder, in the same order');
});

test('Carl\'s 2026-12-09 picks: builders first, report a scam before same-code warnings, dropped ideas removed', () => {
  const order = registry.buildOrder;
  // The builders went first and are live; report a scam went live before its same-code warning.
  for (const id of ['starter-app', 'code-cookbook', 'installable-app', 'report-scam']) {
    assert.equal(registry.tools.find((t) => t.id === id).status, 'live', id);
  }
  assert.equal(registry.tools.find((t) => t.id === 'known-scam-code').status, 'live', 'same-code warnings built after report a scam');
  for (const id of ['tidy-balances', 'qr-camera', 'nft-viewer', 'every-pool', 'price-embed', 'burn-pools', 'mana-cost-report', 'batch-reads', 'koinos-wrapped']) {
    assert.equal(registry.tools.find((t) => t.id === id).status, 'removed', id);
  }
});

test('2026-12-12: Carl scrapped every unbuilt item; since then only the games he picked on 2026-12-31 may be planned', () => {
  const planned = registry.tools.filter((t) => t.status === 'planned').map((t) => t.id);
  assert.deepEqual(registry.buildOrder, planned);
  for (const id of planned) assert.ok(['think-alike', 'copy-my-shot', 'gem-minute', 'add-a-beat'].includes(id), id);
  assert.deepEqual(registry.tools.filter((t) => t.parked).map((t) => t.id), []);
  for (const id of ['certificates', 'price-alerts', 'own-domain', 'shop-checkout']) assert.equal(registry.tools.find((t) => t.id === id).status, 'removed', id);
});

test('the build order says which tool an upgrade becomes part of, and shows parked items', () => {
  const base = tool('alerts', 'live', 'developer', { name: 'Event alert recipes', page: 'alerts' });
  const up = tool('price-alerts', 'planned', 'developer', { kind: 'upgrade', upgrades: 'alerts', number: 83 });
  const later = tool('own-domain', 'planned', 'developer', { parked: 'later' });
  const html = renderUpNext({ buildOrder: ['price-alerts', 'own-domain'], tools: [base, up, later] });
  assert.match(html, /data-next="price-alerts">.*?<span class="part-of">part of Event alert recipes/);
  assert.match(html, /data-next="own-domain">.*?<span class="pill pill-parked">Parked<\/span>/);
  assert.doesNotMatch(html, /data-next="alerts"/);
});

test('an item with its own site (Pocket Signer) is never counted or shown as coming soon on the hub', async () => {
  const { toolTotals } = await import('../site/assets/registry.js');
  assert.deepEqual(toolTotals(registry), { live: registry.tools.filter((t) => t.status === 'live' && t.kind !== 'upgrade').length, coming: registry.tools.filter((t) => t.status === 'planned').length, later: 0 });
  const ps = registry.tools.find((t) => t.id === 'pocket-signer');
  assert.equal(ps.site, 'https://pocket-signer.pages.dev/');
  assert.match(validateRegistry({ tools: [tool('a', 'building', 'wallet', { site: 'http://x.example/' })] }).join(), /site must be/);
  assert.match(validateRegistry({ tools: [tool('a', 'removed', 'wallet', { site: 'https://x.example/' })] }).join(), /site must be/);
  assert.deepEqual(validateRegistry({ tools: [tool('a', 'building', 'wallet', { site: 'https://x.example/' })] }), []);
});
