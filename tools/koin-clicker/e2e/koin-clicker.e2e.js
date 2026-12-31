// The Koin clicker daily page in a real browser (Chromium), with a fake clock. It must never read a node: every
// request that is not this test's own site is blocked. Run it with:  npm run test:koin-clicker  (needs Playwright's Chromium).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { buildSite } from '../../../scripts/build-site.js';
import { createSiteServer } from '../../../scripts/serve.js';
import { pretendNode, watchPage } from '../../kit/testing/pretend-node.js';
import { goldWindows } from '../src/koin-clicker.js';

const SITE = fileURLToPath(new URL('../../../site/', import.meta.url));

test('koin-clicker page', { timeout: 5 * 60_000 }, async (t) => {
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
  const base = `${site}/koin-clicker/`;

  await t.test('play 30 seconds: taps score, an empty bar says so, gold is worth 5, the best is kept today', async () => {
    const page = await browser.newPage();
    const seen = watchPage(page);
    const node = await pretendNode(page, { site, answers: {} });
    await page.clock.install({ time: new Date('2026-12-08T12:00:00Z') });
    await page.goto(`${base}?seed=77`);
    assert.ok(await page.locator('#coin').isDisabled());
    await page.click('#start');
    assert.ok(await page.locator('#coin').isDisabled(), 'no taps during 3, 2, 1');
    await page.clock.runFor(2200);
    // 25 quick taps at the start: 20 score, then the bar is empty. All in one go: the page's clock runs on between
    // separate calls, so on a busy computer the bar would refill before the last tap.
    await page.locator('#coin').evaluate((coin) => { for (let i = 0; i < 25; i += 1) coin.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true })); });
    assert.match(await page.textContent('#status'), /Out of Mana/);
    assert.match(await page.textContent('#points'), /^\d+$/);
    // wait for the first gold moment and tap it
    const gold = goldWindows(77)[0];
    await page.clock.runFor(gold.start + 100);
    assert.equal(await page.textContent('#coin'), 'GOLD ×5');
    const before = Number(await page.textContent('#points'));
    await page.locator('#coin').dispatchEvent('pointerdown');
    const after = Number(await page.textContent('#points'));
    assert.equal(after - before, 5);
    // keyboard: Space taps too
    await page.clock.runFor(2000);
    await page.locator('#coin').press('Space');
    // run out the clock
    await page.clock.runFor(30_000);
    await page.waitForSelector('#end:not([hidden])');
    assert.ok(await page.locator('#coin').isDisabled());
    assert.match(await page.textContent('#final'), /\d+ points$/);
    assert.match(await page.textContent('#goal'), /^New best today! /);
    assert.match(await page.textContent('#lesson'), /Mana/);
    assert.match(await page.textContent('#share'), /^Koin clicker \(set 77\): (\d+) points, \d+ gold taps[^]*\/koin-clicker\/\?beat=\1$/);
    assert.ok(await page.locator('#beat').isHidden());
    assert.match(await page.textContent('#best'), /Today's best: \d+/);
    const saved = () => page.evaluate(() => JSON.parse(localStorage.getItem('koinos-tools.play-results.v1'))['koin-clicker']['2026-12-08']);
    const best = await saved();
    assert.ok(best > 25, String(best));
    assert.equal(await page.locator('.play-today a.is-done').count(), 1, 'ticked in the bar of daily games');
    assert.match(await page.textContent('#after'), /New gold moments in \d+ h/);
    await page.clock.runFor(1000); // Play again wakes up after a moment
    // play again with no taps: no new best, the record stays
    await page.click('#again');
    await page.clock.runFor(33_500);
    await page.waitForSelector('#end:not([hidden])');
    assert.doesNotMatch(await page.textContent('#goal'), /New best/);
    assert.equal(await saved(), best);
    assert.equal(node.calls.length, 0);
    assert.deepEqual(seen.errors, []);
    assert.deepEqual(seen.dialogs, []);
    await page.close();
  });

  await t.test('real taps and clicks reach the coin, on a phone and with a mouse', async () => {
    for (const phone of [true, false]) {
      const context = await browser.newContext(phone ? { viewport: { width: 390, height: 844 }, hasTouch: true } : {});
      const page = await context.newPage();
      await pretendNode(page, { site, answers: {} });
      await page.goto(base);
      await page.click('#start');
      await page.waitForSelector('#coin:enabled');
      await page.waitForTimeout(600); // the smooth scroll to the coin is over
      const b = await page.locator('#coin').boundingBox();
      const [x, y] = [b.x + b.width / 2, b.y + b.height / 2];
      for (let i = 0; i < 5; i += 1) await (phone ? page.touchscreen.tap(x, y) : page.mouse.click(x, y));
      assert.ok(Number(await page.textContent('#points')) >= 5, `${phone ? 'phone' : 'mouse'}: ${await page.textContent('#points')} points`);
      await context.close();
    }
  });

  await t.test('a game that ends after midnight UTC counts for the day it started', async () => {
    const page = await browser.newPage();
    await pretendNode(page, { site, answers: {} });
    await page.clock.install({ time: new Date('2026-12-08T23:59:40Z') });
    await page.goto(base);
    await page.click('#start');
    await page.clock.runFor(2200);
    await page.locator('#coin').dispatchEvent('pointerdown');
    await page.clock.runFor(31_000);
    await page.waitForSelector('#end:not([hidden])');
    const days = await page.evaluate(() => Object.keys(JSON.parse(localStorage.getItem('koinos-tools.play-results.v1'))['koin-clicker']));
    assert.deepEqual(days, ['2026-12-08']);
    await page.close();
  });

  await t.test('a broken saved record shows no best and the game still plays', async () => {
    const page = await browser.newPage();
    const seen = watchPage(page);
    await pretendNode(page, { site, answers: {} });
    await page.addInitScript(() => {
      localStorage.setItem('koinos-tools.koin-clicker.best.v1', '{oops');
      localStorage.setItem('koinos-tools.play-results.v1', '{oops');
    });
    await page.goto(base);
    assert.equal(await page.textContent('#best'), '');
    await page.click('#start');
    await page.waitForSelector('#coin:enabled');
    await page.locator('#coin').dispatchEvent('pointerdown');
    assert.match(await page.textContent('#points'), /^[15]$/);
    assert.deepEqual(seen.errors, []);
    await page.close();
  });

  await t.test('a friend\'s link shows the score to beat, then who leads', async () => {
    const page = await browser.newPage();
    await pretendNode(page, { site, answers: {} });
    await page.clock.install({ time: new Date('2026-12-08T12:00:00Z') });
    await page.goto(`${base}?seed=77&beat=3`);
    assert.match(await page.textContent('#beat'), /A friend scored 3\./);
    await page.click('#start');
    await page.clock.runFor(2200);
    for (let i = 0; i < 5; i += 1) await page.locator('#coin').dispatchEvent('pointerdown');
    await page.clock.runFor(32_000);
    await page.waitForSelector('#end:not([hidden])');
    assert.match(await page.textContent('#goal'), /You beat your friend's 3!/);
    await page.close();
  });
});
