// The This week on Koinos page in a real browser (Chromium). The page reads only data/week.json, the token list and
// New on Koinos' new.json from this site: the test serves known files in their place and blocks every other request (no node).
// Not part of "npm test". Run it with:  npm run test:this-week  (needs Playwright's Chromium).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { buildSite } from '../../../scripts/build-site.js';
import { createSiteServer } from '../../../scripts/serve.js';
import { pretendNode, watchPage } from '../../kit/testing/pretend-node.js';
import { emptyState } from '../src/this-week.js';

const SITE = fileURLToPath(new URL('../../../site/', import.meta.url));
const DAY = 864e5;
// Noon today (UTC), not this very minute: the days below are whole UTC days, and just after midnight "10 minutes ago"
// is yesterday, which moved numbers to another day and failed this test for 10 minutes every evening (7 PM in New York).
const NOW = Math.floor(Date.now() / DAY) * DAY + DAY / 2;
const A = '1GJxaZw2BPU7NhB7fuVGKfQxaQ3tkhVKb8';
const B = '17e1q6Fh5RgnuA8K7v4KvXXH4k9qHgsT5s';
const P = '1AdzuXSpC6K9qtXdCBgD5NUpDNwHjMgrc9';
const VHP = '12Y5vW6gk8GceH53YfRkRre2Rrcsgw7Naq';
const PAIR = '1NqLghiFRwkXZR7NBFHHiCJkF5gLHyJap1'; // the real KOIN/VHP pair, in site/known-contracts/koindx-pairs.json
const iso = (t) => new Date(t).toISOString();
const dayKey = (t) => iso(t).slice(0, 10);

function week() {
  const w = { ...emptyState(), cursor: 41733700, cursorAt: iso(NOW - 600e3) };
  w.days[dayKey(NOW - 6 * DAY)] = { blocks: 28800, tx: 0, calls: {}, payers: [] };
  w.days[dayKey(NOW - DAY)] = { blocks: 28800, tx: 1200, calls: { [A]: 900, [B]: 300 }, payers: [P, A] };
  w.days[dayKey(NOW)] = { blocks: 100, tx: 34, calls: { [A]: 10 }, payers: [P] };
  w.labels = { [A]: { l: 'Fogata KOIN staking pool', kind: 'known', at: iso(NOW) }, [B]: { l: '<img src=x onerror=alert(1)>', kind: 'token', at: iso(NOW) } };
  w.system = [{ at: iso(NOW - DAY), h: 1, tx: '0x1', op: 'set_system_contract', target: A, on: true }];
  w.fund = {
    at: iso(NOW), total: 2,
    payout: { at: NOW + 10 * DAY, balance: 300000, remaining: 100000, budget: 60000 },
    projects: [
      { id: 11, title: 'Koinos Dev Proposal', desc: 'Core work', koinMonth: 35000, start: NOW - 30 * DAY, end: NOW + 60 * DAY, status: 'active', votes: 2439214, toFund: false, firstSeen: null },
      { id: 12, title: '<b>Armana</b> apps', desc: 'Apps', koinMonth: 50000, start: NOW - 30 * DAY, end: NOW + 60 * DAY, status: 'active', votes: 1316003, toFund: false, firstSeen: iso(NOW - DAY) },
    ],
  };
  w.koindx = [
    { at: iso(NOW - 7 * DAY), pairs: [{ id: PAIR, t0: '', t1: '', s0: 'vhp', s1: 'KOIN', usd: 5000, vol: 1000, tx: 10 }, { id: P, t0: A, t1: VHP, s0: 'KOIN', s1: 'VHP', usd: 10, vol: 0, tx: 0 }] },
    { at: iso(NOW - 3600e3), pairs: [{ id: PAIR, t0: '', t1: '', s0: 'vhp', s1: 'KOIN', usd: 5200, vol: 4500, tx: 31 }, { id: P, t0: A, t1: VHP, s0: 'KOIN', s1: 'VHP', usd: 10, vol: 40, tx: 2 }] },
  ];
  return w;
}
const NEW = { asOf: NOW, items: [{ kind: 'token', time: NOW - DAY }, { kind: 'upgrade', time: NOW - 2 * DAY }, { kind: 'token', time: NOW - 40 * DAY }] };

test('this-week page', { timeout: 5 * 60_000 }, async (t) => {
  const { chromium } = await import('playwright');
  buildSite();
  const server = createSiteServer(SITE);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const browser = await chromium.launch();
  t.after(async () => {
    await browser.close();
    server.close();
  });
  const site = `http://127.0.0.1:${server.address().port}`;
  const base = `${site}/this-week/`;

  async function open(file = week(), list = NEW) {
    const page = await browser.newPage();
    const seen = watchPage(page);
    const node = await pretendNode(page, { site });
    const body = (x) => (typeof x === 'string' ? x : JSON.stringify(x));
    await page.route(`${base}data/week.json`, (route) => (file === 404 ? route.fulfill({ status: 404, body: '' }) : route.fulfill({ contentType: 'application/json', body: body(file) })));
    await page.route(`${site}/new-on-koinos/new.json`, (route) => route.fulfill({ contentType: 'application/json', body: body(list) }));
    await page.goto(base);
    await page.waitForFunction(() => !/Loading/.test(document.querySelector('#status').textContent));
    return { page, seen, node };
  }

  await t.test('the week: numbers, fund, busiest contracts, KoinDX and new contracts, nothing read from a node', async () => {
    const { page, seen, node } = await open();
    const stats = await page.$$eval('#summary .stat', (els) => els.map((e) => e.textContent.replace(/\s+/g, ' ').trim()));
    assert.deepEqual(stats, ['1,234transactions', '2active wallets', '2open fund proposals', '$3,540traded, by KoinDX\'s count']);
    assert.match(await page.textContent('#summary .meaning'), /the busiest day was \w+ \d+, with 1,200\. The busiest contract was Fogata KOIN staking pool\. "Koinos Dev Proposal" has the most Koinos Fund votes/);
    const fund = await page.$$eval('#fund tbody tr', (rows) => rows.map((r) => r.dataset.id));
    assert.deepEqual(fund, ['11', '12'], 'most votes first');
    assert.equal(await page.getAttribute('#fund tr[data-id="11"] a', 'href'), 'https://kfs.koinscan.com/projects/11');
    assert.match(await page.textContent('#fund tr[data-id="11"]'), /35,000\s*Full payment/);
    assert.match(await page.textContent('#fund tr[data-id="12"]'), /25,000\s*Part payment/);
    assert.match(await page.textContent('#fund-budget'), /about 60,000 KOIN/);
    const busy = await page.$$eval('#busy tbody tr', (rows) => rows.map((r) => r.textContent.replace(/\s+/g, ' ').trim()));
    assert.match(busy[0], /^1Fogata KOIN staking pool 1GJxa…VKb8910$/);
    assert.equal(await page.getAttribute(`#busy a[data-address="${A}"]`, 'href'), `../chain-memory/?address=${A}`);
    assert.match(await page.textContent('#koindx tbody'), /KOIN\/VHP\$3,500/, 'KoinDX gives KOIN and VHP no address: the pair contract says which tokens it holds');
    const swaps = await page.$$eval('#koindx a', (as) => as.map((a) => [a.href, a.rel]));
    assert.equal(swaps.length, 1, 'only the pair on the verified token list gets a Swap link');
    assert.match(swaps[0][0], /^https:\/\/afewpools\.com\/swap\.html\?from=KOIN&to=VHP&ref=tools$/);
    assert.match(swaps[0][1], /noopener/);
    assert.match(await page.textContent('#koindx tbody'), /not on the verified list/, 'a look-alike KOIN pair gets no button');
    assert.match(await page.textContent('#new-sum'), /1 new token, 0 new contracts and 1 upgrade this week/);
    assert.match(await page.textContent('#system'), /System change: made a system contract/);
    assert.equal(node.calls.length, 0);
    assert.deepEqual(seen.errors, []);
    assert.deepEqual(seen.dialogs, []);
    await page.close();
  });

  await t.test('a list that did not load: no swap button, and no real token is called "not on the verified list"', async () => {
    const context = await browser.newContext();
    const page = await context.newPage();
    await pretendNode(page, { site });
    await page.route(`${base}data/week.json`, (route) => route.fulfill({ contentType: 'application/json', body: JSON.stringify(week()) }));
    await page.route(`${site}/known-contracts/koindx-pairs.json`, (route) => route.fulfill({ status: 404, body: '' }));
    await page.goto(base);
    await page.waitForSelector('#koindx tbody tr');
    const row = await page.textContent('#koindx tbody tr:first-child');
    assert.match(row, /could not be checked/);
    assert.equal(await page.locator('#koindx tbody tr:first-child a').count(), 0);
    await context.close();
  });

  await t.test('text from the file stays text', async () => {
    const { page, seen } = await open();
    assert.equal(await page.locator('main img, #fund b').count(), 0);
    assert.match(await page.textContent('#busy'), /"<img src=x onerror=alert\(1\)>" token/);
    assert.match(await page.textContent('#fund'), /<b>Armana<\/b> apps/);
    assert.deepEqual(seen.dialogs, []);
    await page.close();
  });

  await t.test('no file yet, a damaged file, and an empty week: one plain message each', async () => {
    for (const [file, re] of [[404, /not here right now/], ['not json', /not here right now/], [{ standard: 'x' }, /not here right now/], [emptyState(), /first week is still being read/]]) {
      const { page } = await open(file);
      assert.match(await page.textContent('#status'), re);
      assert.ok(await page.isHidden('#fund'), 'no empty tables under the message');
      await page.close();
    }
  });

  await t.test('one KoinDX snapshot and no fund read: the page says so', async () => {
    const w = week();
    w.koindx = w.koindx.slice(1);
    w.fund = null;
    const { page } = await open(w, 'broken');
    assert.match(await page.textContent('#koindx-sum'), /read once|read lately/);
    assert.doesNotMatch(await page.textContent('#summary'), /\?\s*traded on KoinDX/, 'no "?" tile (walk-through, 2026-12-16)');
    assert.equal(await page.isVisible('#koindx'), false, 'no empty table');
    assert.match(await page.textContent('#fund'), /could not be read/);
    assert.match(await page.textContent('#new-sum'), /did not load/);
    await page.close();
  });
});
