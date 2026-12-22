// The Weekly challenge page in a real browser (Chromium), with known files and a fake clock: never mainnet, no node.
// Not part of "npm test". Run it with:  npm run test:weekly-challenge  (needs Playwright's Chromium).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { buildSite } from '../../../scripts/build-site.js';
import { createSiteServer } from '../../../scripts/serve.js';
import { pretendNode, watchPage } from '../../kit/testing/pretend-node.js';
import { AFP_POOL, DAY_MS, goalFor, setChallenge, weekDates, weekOf } from '../src/weekly-challenge.js';

const SITE = fileURLToPath(new URL('../../../site/', import.meta.url));
// a week whose goal is A Few Pools moves, on its Wednesday morning
const WEEK = [...Array(12).keys()].map((i) => weekOf(Date.parse('2026-12-09T09:00:00Z')) + i).find((w) => goalFor(w).id === 'afp');
const NOW = (WEEK * 7 - 3 + 2) * DAY_MS + 9 * 3600_000;
const THIS = weekDates(WEEK);
const LAST = weekDates(WEEK - 1);
const ADDR = '1AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';

function weekFile(perDay, cursorAt = new Date(NOW - 20 * 60_000).toISOString()) {
  const days = {};
  for (const d of [...LAST.slice(5), ...THIS.slice(0, 3)]) days[d] = { blocks: 28800, tx: 100, payers: [ADDR], calls: { [AFP_POOL]: perDay } };
  return { standard: 'koinos-this-week/1', cursor: 5, cursorAt, days, system: [], labels: {}, koindx: [], fund: null };
}

async function open(browser, site, { challenge, week, now = NOW }) {
  const context = await browser.newContext();
  const page = await context.newPage();
  const seen = watchPage(page);
  const node = await pretendNode(page, { site, answers: {} });
  const serve = (body) => (route) => (body === null ? route.fulfill({ status: 404, body: 'none' })
    : route.fulfill({ contentType: 'application/json', body: JSON.stringify(body) }));
  await page.route('**/weekly-challenge/data/challenge.json', serve(challenge));
  await page.route('**/this-week/data/week.json', serve(week));
  await page.clock.setFixedTime(now);
  await page.goto(`${site}/weekly-challenge/`);
  return { context, page, seen, node };
}

test('weekly-challenge page', { timeout: 5 * 60_000 }, async (t) => {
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
  // last week: 4 past-week results, then this week's goal
  let challenge = null;
  for (let w = WEEK - 4; w <= WEEK; w += 1) challenge = setChallenge({ previous: challenge, weekFile: null, now: (w * 7 - 3) * DAY_MS + 3600_000 });
  challenge = { ...challenge, target: 100 };

  await t.test('this week\'s goal, the bar, help buttons, past weeks and the share line; no node read', async () => {
    const { context, page, seen, node } = await open(browser, site, { challenge, week: weekFile(20) });
    await page.waitForSelector('#goal:not([hidden])');
    assert.equal(await page.textContent('#title'), 'A Few Pools week');
    assert.match(await page.textContent('#says'), /^Goal: 100 swaps, adds and removes on A Few Pools this week\.$/);
    assert.equal(await page.textContent('#words'), '60 of 100 pool moves: 40 to go, 5 days left.'); // 3 days x 20
    assert.equal(await page.getAttribute('#bar', 'aria-valuenow'), '60');
    assert.match(await page.getAttribute('#fill', 'style'), /width: 60%/);
    assert.match(await page.textContent('#when'), /^Monday, \w+ \d+ to Sunday, \w+ \d+ \(midnight to midnight, UTC time\)\. Counted up to 20 minutes ago\.$/);
    assert.match(await page.textContent('#pace'), /Ahead of the pace/); // 60% by Wednesday morning
    assert.ok(await page.locator('#due').isVisible());
    const links = await page.locator('#help a').evaluateAll((as) => as.map((a) => [a.textContent, a.getAttribute('href'), a.target, a.rel]));
    assert.deepEqual(links[0], ['Swap on A Few Pools', 'https://afewpools.com/swap.html?ref=tools', '_blank', 'noopener noreferrer']);
    assert.deepEqual(links[1].slice(0, 3), ['See pool depth first', '../pool-depth/', '']);
    assert.match(await page.textContent('#share'), /A Few Pools week 🏊\n🟩{6}⬜{4} 60% \(60 of 100 pool moves\)/u);
    assert.equal(await page.locator('#past li').count(), 4);
    assert.match(await page.textContent('#past li:first-child'), new RegExp(`^➖ Monday, \\w+ \\d+: `));
    assert.equal(await page.textContent('#status'), '');
    assert.deepEqual(node.calls, []);
    assert.deepEqual(seen.errors, []);
    assert.deepEqual(seen.dialogs, []);
    await context.close();
  });

  await t.test('goal met; counts that are behind; a file still on last week', async () => {
    let o = await open(browser, site, { challenge, week: weekFile(50, new Date(NOW - 5 * 3600_000).toISOString()) });
    await o.page.waitForSelector('#goal:not([hidden])');
    assert.match(await o.page.textContent('#words'), /^Done! 150 pool moves, past the 100 goal\./);
    assert.equal(await o.page.getAttribute('#fill', 'class'), 'is-met');
    assert.match(await o.page.textContent('#when'), /Counted up to 5 hours ago\. The count is behind/);
    await o.context.close();

    o = await open(browser, site, { challenge, week: weekFile(20), now: NOW + 5 * DAY_MS });
    await o.page.waitForSelector('#goal:not([hidden])');
    assert.match(await o.page.textContent('#status'), /A new week has started/);
    await o.context.close();
  });

  await t.test('the first week shows a plain note under past weeks; a missing file: the goal and its buttons still show, with no made-up count', async () => {
    const fresh = setChallenge({ previous: null, weekFile: null, now: NOW });
    let o = await open(browser, site, { challenge: fresh, week: weekFile(1) });
    await o.page.waitForSelector('#goal:not([hidden])');
    assert.match(await o.page.textContent('#past'), /This is the first week/);
    await o.context.close();

    // No goal file yet (live 2026-12-16): the page sets this week's goal itself from the week's counts.
    o = await open(browser, site, { challenge: null, week: weekFile(1) });
    await o.page.waitForSelector('#goal:not([hidden])');
    assert.match(await o.page.textContent('#says'), /^Goal: [\d,]+ /);
    assert.match(await o.page.textContent('#past'), /This is the first week/);
    assert.doesNotMatch(await o.page.textContent('#status'), /did not load/);
    await o.context.close();

    for (const files of [{ challenge, week: null }, { challenge: { standard: 'nope' }, week: weekFile(1) }]) {
      o = await open(browser, site, files);
      await o.page.waitForSelector('#goal:not([hidden])');
      assert.equal(await o.page.textContent('#title'), 'A Few Pools week');
      assert.match(await o.page.textContent('#no-count'), /The count did not load/);
      assert.ok(await o.page.locator('#help a').count() >= 1);
      for (const id of ['#bar', '#share', '#past']) assert.ok(await o.page.locator(id).isHidden(), id);
      assert.doesNotMatch(await o.page.textContent('#says'), /\d/); // no number we don't know
      assert.ok(await o.page.locator('#retry').isVisible());
      assert.equal(await o.page.locator('#next li').count(), 3);
      await o.context.close();
    }
  });
});
