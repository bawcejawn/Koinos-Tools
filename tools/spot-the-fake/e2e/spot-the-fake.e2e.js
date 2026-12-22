// The Spot the fake page in a real browser (Chromium). It must never read a node: every request that is not
// this test's own site is blocked. Run it with:  npm run test:spot-the-fake  (needs Playwright's Chromium).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { buildSite } from '../../../scripts/build-site.js';
import { createSiteServer } from '../../../scripts/serve.js';
import { pretendNode, watchPage } from '../../kit/testing/pretend-node.js';

const SITE = fileURLToPath(new URL('../../../site/', import.meta.url));

test('spot-the-fake page', { timeout: 5 * 60_000 }, async (t) => {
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
  const base = `${site}/spot-the-fake/`;

  async function playAll(page, pickReal) {
    for (let i = 0; i < 10; i += 1) {
      await page.waitForSelector('#options button:not([disabled])');
      const n = await page.evaluate(() => document.querySelectorAll('#options button').length);
      assert.equal(n, 2);
      // Find the real one the way a careful player would: the option the clue names (token, address),
      // else plain letters / the known site. The page marks them only after the pick, so ask the game state.
      const choice = pickReal ? await page.evaluate(() => [...document.querySelectorAll('#options button')]
        .findIndex((b) => document.querySelector('#clue').textContent.includes(b.querySelector('.fake-option-sub')?.textContent ?? '\u0000'))) : -1;
      const index = choice >= 0 ? choice : 0;
      await page.click(`#options button[data-index="${index}"]`);
      await page.waitForSelector('#answer:not([hidden])');
      const tags = await page.$$eval('#options .fake-tag', (els) => els.map((e) => e.textContent).sort());
      assert.deepEqual(tags, ['Fake', 'Real']);
      assert.ok((await page.textContent('#why')).length > 20);
      await page.click('#next');
    }
  }

  await t.test('today\'s ten: play every round, see the score and the share text; nothing outside the site', async () => {
    const page = await browser.newPage();
    const seen = watchPage(page);
    const node = await pretendNode(page, { site, answers: {} });
    await page.goto(base);
    await page.click('#start');
    await playAll(page, true);
    await page.waitForSelector('#end:not([hidden])');
    assert.match(await page.textContent('#final'), /^\d+ of 10$/);
    const share = await page.textContent('#share');
    assert.match(share, /^Spot the fake \(\d{4}-\d{2}-\d{2}\): \d+\/10\n[🟩🟥]{10}/u);
    assert.equal(node.calls.length, 0);
    assert.deepEqual(seen.errors, []);
    assert.deepEqual(seen.dialogs, []);
    await page.close();
  });

  await t.test('?seed= replays the same rounds; a random ten starts from the end screen', async () => {
    const page = await browser.newPage();
    const seen = watchPage(page);
    await pretendNode(page, { site, answers: {} });
    await page.goto(`${base}?seed=123`);
    await page.waitForSelector('#options button');
    const first = await page.textContent('#clue');
    await page.goto(`${base}?seed=123`);
    await page.waitForSelector('#options button');
    assert.equal(await page.textContent('#clue'), first);
    await playAll(page, false);
    await page.click('#again');
    await page.waitForSelector('#play:not([hidden])');
    assert.match(await page.textContent('#round-no'), /Round 1 of 10/);
    assert.deepEqual(seen.errors, []);
    await page.close();
  });

  await t.test('scam text quiz: ?mode=everyday, a message each round, scam or real, its own share line; no list read', async () => {
    const page = await browser.newPage();
    const seen = watchPage(page);
    const node = await pretendNode(page, { site, answers: {} });
    const fetched = [];
    page.on('request', (r) => fetched.push(new URL(r.url()).pathname));
    await page.goto(`${base}?mode=everyday`);
    assert.ok(await page.locator('#everyday-box.picked').isVisible());
    await page.click('#everyday');
    for (let i = 0; i < 10; i += 1) {
      await page.waitForSelector('#options button:not([disabled])');
      assert.ok(await page.locator('#message').isVisible());
      assert.ok((await page.textContent('#message-body')).length > 20);
      assert.match(await page.textContent('#clue'), /^Scam or real\?$/);
      assert.deepEqual(await page.$$eval('#options button', (bs) => bs.map((b) => b.textContent)), ['🚩 Scam', '✅ Real']);
      await page.click('#options button[data-index="0"]');
      await page.waitForSelector('#answer:not([hidden])');
      assert.match(await page.textContent('#verdict'), /^(✓ Right! That was a scam\.|✗ That one was real\.)$/);
      assert.equal(await page.locator('#options .fake-tag').count(), 0);
      await page.click('#next');
    }
    await page.waitForSelector('#end:not([hidden])');
    const share = await page.textContent('#share');
    assert.match(share, /^Scam text quiz \(\d{4}-\d{2}-\d{2}\): \d+\/10\n[🟩🟥]{10}\nhttps:\/\/koinos-tools\.pages\.dev\/spot-the-fake\/\?mode=everyday(&beat=\d+)?$/u);
    // "Always say scam" can never get all ten: every ten has real messages in it.
    assert.doesNotMatch(share, /: 10\/10/);
    // the other edition is offered next, and today's result shows on its start card after a reload
    assert.match(await page.textContent('#other'), /Koinos fakes/);
    await page.reload();
    assert.match(await page.textContent('#everyday-done'), /^✓ Today: \d+ of 10$/);
    await page.click('#everyday');
    for (let i = 0; i < 10; i += 1) {
      await page.click('#options button:not([disabled])');
      await page.click('#next');
    }
    // Play again stays in the everyday edition.
    await page.click('#again');
    await page.waitForSelector('#message:not([hidden])');
    assert.ok(!fetched.some((p) => p.includes('/token-list/')), 'the quiz reads no token list');
    assert.equal(node.calls.length, 0);
    assert.deepEqual(seen.errors, []);
    assert.deepEqual(seen.dialogs, []);
    await page.close();
  });

  await t.test('both editions finished after midnight UTC count for their own day', async () => {
    for (const [mode, key] of [['start', 'spot-the-fake-koinos'], ['everyday', 'spot-the-fake-everyday']]) {
      const context = await browser.newContext();
      const page = await context.newPage();
      await pretendNode(page, { site, answers: {} });
      await page.clock.install({ time: new Date('2026-12-08T23:58:00Z') });
      await page.goto(base);
      await page.click(`#${mode}`);
      await page.waitForSelector('#play:not([hidden])');
      await page.clock.setFixedTime(new Date('2026-12-09T00:02:00Z'));
      for (let i = 0; i < 10; i += 1) {
        await page.click('#options button:not([disabled])');
        await page.click('#next');
      }
      const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('koinos-tools.play-results.v1')));
      assert.deepEqual(Object.keys(saved[key]), ['2026-12-08']);
      assert.deepEqual(Object.keys(saved['spot-the-fake']), ['2026-12-08']);
      await context.close();
    }
  });

  await t.test('a scam text quiz link opens with its button on the screen, on a phone', async () => {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true });
    const page = await context.newPage();
    await pretendNode(page, { site, answers: {} });
    await page.goto(`${base}?mode=everyday`);
    await page.waitForFunction(() => {
      const b = document.querySelector('#everyday').getBoundingClientRect();
      return document.body.classList.contains('shell-ready') && b.top > 50 && b.bottom < innerHeight;
    }, null, { timeout: 10_000 });
    await context.close();
  });

  await t.test('the token list does not load: one plain line, no game', async () => {
    const page = await browser.newPage();
    await pretendNode(page, { site, answers: {} });
    await page.route('**/token-list/mainnet.json', (route) => route.fulfill({ status: 503, body: 'down' }));
    await page.goto(base);
    await page.click('#start');
    await page.waitForFunction(() => /did not load/.test(document.querySelector('#status').textContent));
    assert.ok(await page.locator('#play').isHidden());
    await page.close();
  });
});
