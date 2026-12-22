// The Streak garden page in a real browser (Chromium), with a fake clock. It must never read a node: every
// request that is not this test's own site is blocked. Run it with:  npm run test:streak-garden  (needs Playwright's Chromium).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { buildSite } from '../../../scripts/build-site.js';
import { createSiteServer } from '../../../scripts/serve.js';
import { pretendNode, watchPage } from '../../kit/testing/pretend-node.js';

const SITE = fileURLToPath(new URL('../../../site/', import.meta.url));
const KEY = 'koinos-tools.streak-garden.v1';
const DAY = 86_400_000;

test('streak-garden page', { timeout: 5 * 60_000 }, async (t) => {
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
  const base = `${site}/streak-garden/`;
  const monday = new Date('2026-12-07T09:00:00Z').getTime();

  await t.test('water day by day, a rain day covers a miss, a second miss wilts, the garden is kept', async () => {
    const context = await browser.newContext();
    const page = await context.newPage();
    const seen = watchPage(page);
    const node = await pretendNode(page, { site, answers: {} });
    await page.clock.install({ time: monday });
    await page.goto(base);
    assert.equal(await page.textContent('#stage'), 'Bare soil');
    assert.deepEqual(await page.locator('#future b').allTextContents(), ['Day 7', 'Day 30', 'Day 100']);
    assert.ok(await page.locator('#future li:last-child svg > *').count() > 1);
    assert.match(await page.textContent('#status'), /plant your seed/);
    await page.click('#water');
    assert.equal(await page.textContent('#stage'), 'Seed');
    assert.equal(await page.textContent('#streak'), '1 day');
    assert.ok(await page.locator('#water').isDisabled());
    assert.match(await page.textContent('#share'), /^Streak garden: 🌰 Seed, 1-day streak \(best 1\)/);

    // the page stays open past midnight UTC: it notices the new day
    await page.clock.runFor(DAY);
    await page.waitForFunction(() => /Thirsty/.test(document.querySelector('#status').textContent));
    assert.ok(await page.locator('#water').isEnabled());
    await page.click('#water');
    assert.equal(await page.textContent('#streak'), '2 days');

    // Tuesday watered, Wednesday missed, Thursday: rain saves it (and a reload keeps the garden)
    await page.clock.setFixedTime(monday + 3 * DAY);
    await page.reload();
    assert.match(await page.textContent('#status'), /rain day covers it/);
    await page.click('#water');
    assert.match(await page.textContent('#status'), /Rain fell/);
    assert.equal(await page.textContent('#streak'), '4 days');
    assert.equal(await page.textContent('#stage'), 'Sprout');
    assert.equal(await page.textContent('#rain'), 'Rain day: used this week');
    const marks = await page.$$eval('#week li', (lis) => lis.map((li) => li.className));
    assert.deepEqual(marks.slice(-4), ['is-water', 'is-water', 'is-rain', 'is-water']);

    // Saturday: Friday missed and the rain is used: wilted
    await page.clock.setFixedTime(monday + 5 * DAY);
    await page.reload();
    assert.equal(await page.textContent('#stage'), 'Wilted');
    await page.click('#water');
    assert.match(await page.textContent('#status'), /wilted/);
    assert.equal(await page.textContent('#streak'), '1 day');
    assert.equal(await page.textContent('#best'), 'Best: 4');

    const saved = await page.evaluate((k) => JSON.parse(localStorage.getItem(k)), KEY);
    assert.equal(saved.best, 4);
    assert.equal(saved.streak, 1);
    assert.equal(node.calls.length, 0);
    assert.deepEqual(seen.errors, []);
    assert.deepEqual(seen.dialogs, []);
    await context.close();
  });

  await t.test('broken saved data starts a fresh garden, with no error', async () => {
    const context = await browser.newContext();
    const page = await context.newPage();
    const seen = watchPage(page);
    await pretendNode(page, { site, answers: {} });
    await page.clock.install({ time: monday });
    await page.goto(base);
    await page.evaluate((k) => localStorage.setItem(k, '{"v":1,"streak":"<img src=x>"}'), KEY);
    await page.reload();
    assert.equal(await page.textContent('#stage'), 'Bare soil');
    assert.equal(await page.locator('#garden img').count(), 0);
    assert.deepEqual(seen.errors, []);
    await context.close();
  });
});
