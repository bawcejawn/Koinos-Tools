// The Sponsor spots page and the spot box on Home and a token page, in a real browser (Chromium). Nothing leaves
// this computer: every request that is not this test's own site is blocked, and no node is read.
// Not part of "npm test". Run it with:  npm run test:sponsor-spots  (needs Playwright's Chromium).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { buildSite } from '../../../scripts/build-site.js';
import { createSiteServer } from '../../../scripts/serve.js';
import { pretendNode, watchPage } from '../../kit/testing/pretend-node.js';
import { FORMAT, WEEK, bookingId } from '../src/sponsor-spots.js';

const SITE = fileURLToPath(new URL('../../../site/', import.meta.url));

test('sponsor-spots page', { timeout: 5 * 60_000 }, async (t) => {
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
  const now = Date.now();
  const file = {
    format: FORMAT, updated: now, pricePerWeekKoin: 10, payee: '199cBBMxGYyJpS7Lr5wdEQpCmoPTweD8bB',
    spots: [
      { issue: 7, project: 'Koin Kart <b>', line: 'A racing game on Koinos.', link: 'https://koinkart.example.org/', start: now - 86_400_000, end: now + WEEK },
      { issue: 9, project: 'Next One', line: 'Comes after.', link: 'https://next.example.org/', start: now + WEEK, end: now + 2 * WEEK },
    ],
    waiting: [{ issue: 12, id: bookingId(12), project: 'Waiting Co', line: 'Waits.', link: 'https://waiting.example.org/', weeks: 2, approvedAt: now, paid: '500000000', needed: '2000000000' }],
    problems: [],
  };

  async function open(path, spots) {
    const page = await browser.newPage();
    const seen = watchPage(page);
    const node = await pretendNode(page, { site, answers: {} });
    await page.route('**/sponsor-spots/spots.json', (route) => (spots ? route.fulfill({ contentType: 'application/json', body: JSON.stringify(spots) }) : route.fulfill({ status: 404, body: 'none' })));
    await page.goto(`${site}${path}`);
    return { page, seen, node };
  }

  await t.test('a paid week: Sponsored box on a token page with a sponsored link, as text; the booking page lists the queue', async () => {
    const { page, seen, node } = await open('/token-report-card/', file);
    await page.waitForSelector('[data-sponsor-spot] .sponsor-spot.paid');
    assert.equal(await page.textContent('[data-sponsor-spot] .sponsor-tag'), 'Sponsored');
    assert.equal(await page.textContent('[data-sponsor-spot] strong'), 'Koin Kart <b>', 'shown as text');
    const link = page.locator('[data-sponsor-spot] a[target="_blank"]');
    assert.equal(await link.getAttribute('rel'), 'sponsored noopener noreferrer');
    assert.equal(await link.textContent(), 'Visit koinkart.example.org ↗');
    assert.equal(node.calls.length, 0);
    assert.deepEqual(seen.errors, []);
    await page.close();

    const b = await open('/sponsor-spots/', file);
    await b.page.waitForFunction(() => document.querySelectorAll('#queue li').length === 2);
    assert.match(await b.page.textContent('#price'), /^10 KOIN a week/);
    assert.match(await b.page.textContent('#waiting'), /Waiting Co · 2 weeks · 20 KOIN · 5 KOIN arrived so far/);
    const pay = new URL(await b.page.getAttribute('#waiting a', 'href'));
    assert.match(pay.pathname, /pay-links/);
    assert.match(decodeURIComponent(pay.search + pay.hash), /amount=20(&|$)/, 'the full price: the Pay me page takes off the 5 that arrived');
    assert.equal(await b.page.getAttribute('#book', 'href'), 'https://github.com/bawcejawn/Koinos-Tools/issues/new?template=sponsor-spot.yml');
    assert.deepEqual(b.seen.errors, []);
    await b.page.close();
  });

  await t.test('no booking: our own projects on token pages, labelled as ours; nothing extra on Home', async () => {
    const { page, seen } = await open('/token-grades/', null);
    await page.waitForSelector('[data-sponsor-spot] .sponsor-spot');
    assert.equal(await page.textContent('[data-sponsor-spot] .sponsor-tag'), 'From the makers of Koinos Tools');
    assert.match(await page.textContent('[data-sponsor-spot] strong'), /^(A Few Pools|Knode Games)$/);
    assert.equal(await page.locator('.sponsor-spot.paid').count(), 0);
    assert.deepEqual(seen.errors.filter((e) => !/status of 404/.test(e)), [], 'only the missing file, nothing broken');
    await page.close();
    const home = await open('/', null);
    await home.page.waitForTimeout(500);
    assert.ok(await home.page.locator('[data-sponsor-spot="home"]').isHidden());
    await home.page.close();
    const homePaid = await open('/', file);
    await homePaid.page.waitForSelector('[data-sponsor-spot="home"] .sponsor-spot.paid');
    await homePaid.page.close();
  });

  await t.test('a damaged file shows our own projects, never the damaged spot', async () => {
    const bad = { ...file, spots: [{ ...file.spots[0], link: 'javascript:alert(1)' }] };
    const { page, seen } = await open('/token-list/', bad);
    await page.waitForSelector('[data-sponsor-spot] .sponsor-spot');
    assert.equal(await page.locator('.sponsor-spot.paid').count(), 0);
    assert.deepEqual(seen.dialogs, []);
    await page.close();
  });
});
