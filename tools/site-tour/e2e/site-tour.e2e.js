// The Guided tour page in a real browser (Chromium): no node, nothing saved.
// Not part of "npm test". Run it with:  npm run test:site-tour  (needs Playwright's Chromium).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { buildSite } from '../../../scripts/build-site.js';
import { createSiteServer } from '../../../scripts/serve.js';
import { pretendNode, watchPage } from '../../kit/testing/pretend-node.js';
import { STOPS } from '../src/site-tour.js';
import { JOURNEYS } from '../src/journeys.js';

const SITE = fileURLToPath(new URL('../../../site/', import.meta.url));
const ME = '19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK'; // a real address shape, only as text

test('site-tour page', { timeout: 5 * 60_000 }, async (t) => {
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
  const base = `${site}/site-tour/`;

  await t.test('flip through every stop with Next and Back; links open in a new tab; nothing read or saved', async () => {
    const page = await browser.newPage();
    const seen = watchPage(page);
    const node = await pretendNode(page, { site });
    await page.goto(base);
    await page.waitForSelector('.tour-stop');
    assert.ok(await page.isDisabled('#tour-back'));
    assert.equal(await page.locator('#tour-dots .tour-dot').count(), STOPS.length);
    for (const [i, stop] of STOPS.entries()) {
      assert.equal(await page.getAttribute('.tour-stop', 'data-stop'), stop.id);
      assert.match(await page.textContent('#tour-progress'), new RegExp(`Stop ${i + 1} of ${STOPS.length}`));
      assert.match(await page.textContent('.tour-stop h3'), new RegExp(stop.title));
      assert.equal(await page.locator('#tour-connect').isVisible(), stop.action === 'connect', stop.id);
      const links = await page.locator('.tour-tries a').all();
      assert.equal(links.length, stop.tries.length);
      for (const a of links) {
        assert.equal(await a.getAttribute('target'), '_blank');
        assert.equal(await a.getAttribute('rel'), 'noopener noreferrer');
      }
      assert.match(page.url(), new RegExp(`stop=${i + 1}$`));
      if (i < STOPS.length - 1) await page.click('#tour-next');
    }
    assert.equal((await page.textContent('#tour-next')).trim(), 'Start again');
    await page.click('#tour-back');
    assert.equal(await page.getAttribute('.tour-stop', 'data-stop'), STOPS.at(-2).id);
    await page.keyboard.press('ArrowRight');
    assert.equal(await page.getAttribute('.tour-stop', 'data-stop'), STOPS.at(-1).id);
    await page.click('#tour-next');
    assert.equal(await page.getAttribute('.tour-stop', 'data-stop'), STOPS[0].id);
    // every in-site link the tour offers opens a real page
    for (const stop of STOPS) {
      await page.click(`#tour-dots .tour-dot >> nth=${STOPS.indexOf(stop)}`);
      for (const href of await page.locator('.tour-tries a').evaluateAll((as) => as.map((a) => a.getAttribute('href')))) {
        if (href.startsWith('../')) assert.equal((await page.request.get(new URL(href, base).href)).status(), 200, href);
      }
    }
    assert.equal(await page.evaluate(() => Object.keys(localStorage).filter((k) => !k.startsWith('koinos-tools.wallet')).length), 0);
    assert.deepEqual(node.calls, []);
    assert.deepEqual(seen.errors, []);
    assert.deepEqual(seen.dialogs, []);
    await page.close();
  });

  await t.test('a ?stop= link opens that stop; see all stops lists every one', async () => {
    const page = await browser.newPage();
    const seen = watchPage(page);
    await pretendNode(page, { site });
    await page.goto(`${base}?stop=safe`);
    await page.waitForSelector('.tour-stop[data-stop="safe"]');
    await page.goto(`${base}?stop=99`);
    await page.waitForSelector(`.tour-stop[data-stop="${STOPS[0].id}"]`);
    await page.click('#tour-all summary');
    await page.waitForSelector('#tour-list .tour-stop');
    assert.equal(await page.locator('#tour-list .tour-stop').count(), STOPS.length);
    assert.deepEqual(seen.errors, []);
    await page.close();
  });

  await t.test('the Connect stop opens the wallet menu and shows the address once a wallet shares it', async () => {
    const page = await browser.newPage();
    const seen = watchPage(page);
    await pretendNode(page, { site });
    await page.addInitScript((address) => {
      window.kondor = { getAccounts: async () => [{ address, name: 'Test' }] };
    }, ME);
    await page.goto(`${base}?stop=connect`);
    await page.waitForSelector('#tour-connect:not([hidden])');
    assert.match(await page.textContent('#tour-connected'), /Not connected yet/);
    await page.click('#tour-open-wallet');
    await page.waitForFunction(() => document.querySelector('details.wallet-bar').open);
    await page.click('.wallet-row[data-chain="koinos"] button.connect');
    await page.waitForFunction((a) => document.querySelector('#tour-connected').textContent.includes(a), ME);
    assert.match(await page.getAttribute('#tour-connected', 'class'), /good/);
    assert.deepEqual(seen.errors, []);
    await page.close();
  });

  await t.test('journeys: Start opens step 1 with the bar; Next, Back, Leave; Done comes back; wrong pages get no bar', async () => {
    const page = await browser.newPage();
    const seen = watchPage(page);
    await pretendNode(page, { site });
    await page.goto(base);
    assert.equal(await page.locator('.journey-card').count(), JOURNEYS.length);
    await page.click('.journey-card[data-journey="safe"] a.button');
    await page.waitForSelector('.journey-bar');
    assert.match(page.url(), /\/wallet-scanner\/\?journey=safe\.1$/);
    assert.match(await page.textContent('.journey-head'), /Stay safe · Step 1 of 5/);
    assert.equal(await page.locator('.journey-bar a', { hasText: 'Back' }).count(), 0);
    await page.click('.journey-bar a.button:not(.secondary)');
    await page.waitForSelector('.journey-bar');
    assert.match(page.url(), /\/allowances\/\?journey=safe\.2$/);
    assert.match(await page.textContent('.journey-do'), /Take back any you don't use/);
    await page.click('.journey-bar a.button.secondary');
    await page.waitForURL(/wallet-scanner\/\?journey=safe\.1$/);
    await page.click('.journey-leave');
    await page.waitForURL(/wallet-scanner\/$/);
    await page.waitForSelector('body.shell-ready');
    assert.equal(await page.locator('.journey-bar').count(), 0);
    // The last step's button comes back to the tour page with a well done.
    await page.goto(`${site}/got-hacked/?journey=safe.5`);
    await page.waitForSelector('.journey-bar');
    await page.click('.journey-bar a.button:not(.secondary)');
    await page.waitForSelector('#journey-done:not([hidden])');
    assert.match(await page.textContent('#journey-done'), /You finished "Stay safe"/);
    assert.match(await page.getAttribute('.journey-card[data-journey="safe"]', 'class'), /is-picked/);
    // A step link on the wrong page, or a made-up one, shows nothing.
    for (const url of ['/wallet-scanner/?journey=safe.2', '/wallet-scanner/?journey=nope.1', '/wallet-scanner/?journey=%3Cb%3E']) {
      await page.goto(site + url);
      await page.waitForSelector('body.shell-ready');
      await page.waitForTimeout(150);
      assert.equal(await page.locator('.journey-bar').count(), 0, url);
    }
    assert.deepEqual(seen.errors, []);
    await page.close();
  });
});
