// The event alert recipes: the page is off the site (2026-12-16); the command line and its end-to-end test stay.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { TOOL_SOURCES, siteCommit } from '../../../scripts/build-site.js';
import { fullCheckRunsScript, ciFilesPresent } from '../../../scripts/test-plan.js';

const root = new URL('../../../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');

test('the page is off the site (Carl, 2026-12-16): no folder, roadmap items 26 and 75 removed, nothing links to it', () => {
  assert.equal(existsSync(new URL('site/event-recipes', root)), false);
  assert.ok(!TOOL_SOURCES.includes('tools/event-recipes/src'), 'its code is not copied into the site');
  const tools = JSON.parse(read('site/tools.json')).tools;
  for (const id of ['event-recipes', 'approval-alerts']) {
    const item = tools.find((x) => x.id === id);
    assert.equal(item.status, 'removed', id);
    assert.equal(item.page, null, id);
  }
  for (const file of ['site/allowances/app.js', 'site/allowances/index.html', 'site/big-holder-moves/index.html', 'site/event-decoder/index.html', 'site/assets/topics.js', 'site/book/chapters.js', 'tools/glossary/src/glossary.js', 'site/sitemap.xml', 'site/assets/site-map.js']) {
    assert.doesNotMatch(read(file), /event-recipes/, file);
  }
});

test('the site build records its commit (GitHub\'s, or git\'s)', () => {
  assert.equal(siteCommit(undefined, { GITHUB_SHA: 'a'.repeat(40) }), 'a'.repeat(40));
  const local = siteCommit(undefined, {});
  assert.ok(local === null || /^[0-9a-f]{40}$/.test(local));
});

test('scripts, and full-check runs the end-to-end test', () => {
  const pkg = JSON.parse(read('package.json'));
  assert.equal(pkg.scripts['event-alert'], 'node tools/event-recipes/src/run.js');
  assert.equal(pkg.scripts['test:event-recipes'], 'node --test tools/event-recipes/e2e/event-recipes.e2e.js');
  assert.ok(fullCheckRunsScript('test:event-recipes'), 'npm run full-check runs it');
  // AB-144: nothing here runs the action against mainnet (no CI file at all since 2026-12-12).
  assert.deepEqual(ciFilesPresent(), []);
});

test('a removed upgrade may name a removed tool; a live one may not', async () => {
  const { validateRegistry } = await import('../../../site/assets/registry.js');
  const base = { id: 'alerts', number: 1, name: 'Alerts', icon: '📬', tagline: 't', kind: 'tool', category: 'developer', status: 'removed', summary: 's', page: null };
  const up = { id: 'more-alerts', number: 2, name: 'More', icon: '📩', tagline: 't', kind: 'upgrade', category: 'developer', status: 'removed', summary: 's', page: null, upgrades: 'alerts' };
  assert.doesNotMatch(validateRegistry({ tools: [base, up] }).join(), /must be a tool on the list/);
  assert.match(validateRegistry({ tools: [base, { ...up, status: 'planned' }] }).join(), /must be a tool on the list/);
});
