// A warning that matters stays in sight: the places on a page where one can appear are never inside a closed fold
// (the review of PR 338 found four that a tidy-up had folded away). New place for a warning = add it here.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const root = new URL('../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');

const PLACES = {
  'mana-sponsor': ['station-notices', 'offer', 'look-status', 'review-box'],
  'swap-quote': ['unread', 'headline', 'status'],
  'burn-rewards': ['check', 'status'],
  'health-board': ['summary', 'status'],
  'pool-depth': ['drops', 'summary'],
  'token-holders': ['words', 'big-line'],
  'dao-voting': ['where', 'rules', 'create-review', 'propose-review'],
  'dao-wallet': ['rules', 'treasury'],
};

/** How many closed <details> the element with this id sits in, or -1 when the page has no such element. */
export function foldsAround(html, id) {
  let open = [];
  for (const m of html.replace(/<!--[\s\S]*?-->/g, '').matchAll(/<(\/?)([a-z][a-z0-9-]*)\b([^>]*)>/gi)) {
    const [, close, tag, attrs] = m;
    if (tag === 'details' && close) open = open.slice(0, -1);
    else if (tag === 'details') open.push(/\sopen\b/.test(attrs));
    if (new RegExp(`\\sid="${id}"`).test(attrs)) return open.filter((o) => !o).length;
  }
  return -1;
}

test('the check itself sees a fold', () => {
  const page = '<details><summary>More</summary><p id="a"></p></details><details open><p id="b"></p></details><p id="c">';
  assert.deepEqual(['a', 'b', 'c', 'd'].map((id) => foldsAround(page, id)), [1, 0, 0, -1]);
});

test('no place for a warning is inside a closed fold', () => {
  for (const [page, ids] of Object.entries(PLACES)) {
    const html = read(`site/${page}/index.html`);
    for (const id of ids) {
      if (!html.includes(`id="${id}"`)) assert.fail(`${page}: #${id} is not on the page (rename it here too)`);
      assert.equal(foldsAround(html, id), 0, `${page}: #${id} is folded away`);
    }
  }
});

test('what could not be read is said next to the answer, and never shown as good news', () => {
  assert.match(read('site/swap-quote/app.js'), /\$\('unread'\)\.hidden = !live\?\.problems\.length;/);
  assert.match(read('site/health-board/app.js'), /if \(!alerts\.length && !blocksRead\) \{\n    box\.className = 'answer unsure';/);
  assert.match(read('site/health-board/app.js'), /renderSummary\(alerts, Boolean\(stats\)\);/);
  assert.match(read('site/governance/app.js'), /\(sum\.verified === sum\.total \? more : card\)\.append\(/);
  assert.match(read('site/upgrade-transparency/app.js'), /Nothing unexpected changed in the \$\{results\.length - n\('unread'\)\} we could read/);
  // The rules of a DAO wallet that can cost someone their tokens are lines of their own, not only in "All the rules".
  assert.match(read('site/dao-wallet/app.js'), /\.\.\.rulesInSight\(d\.info, meta\)\.map/);
  assert.match(read('site/book/index.html'), /<summary>[^<]*Never open its old address again<\/summary>/);
});
