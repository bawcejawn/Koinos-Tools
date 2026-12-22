// The Koinos trivia daily page in a real browser (Chromium). It must never read a node: every request that is not
// this test's own site is blocked. Run it with:  npm run test:trivia-daily  (needs Playwright's Chromium).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { buildSite } from '../../../scripts/build-site.js';
import { createSiteServer } from '../../../scripts/serve.js';
import { pretendNode, watchPage } from '../../kit/testing/pretend-node.js';
import { dayQuestions, todaysQuestions } from '../src/trivia-daily.js';

const SITE = fileURLToPath(new URL('../../../site/', import.meta.url));

test('trivia-daily page', { timeout: 5 * 60_000 }, async (t) => {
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
  const base = `${site}/trivia-daily/`;

  // Answers every question: right ones from the known set, or always the first option.
  async function playAll(page, set) {
    for (let i = 0; i < 5; i += 1) {
      await page.waitForSelector('#options button:not([disabled])');
      assert.equal(await page.textContent('#clue'), set ? set[i].question : await page.textContent('#clue'));
      const index = set ? set[i].options.findIndex((o) => o.right) : 0;
      await page.click(`#options button[data-index="${index}"]`);
      await page.waitForSelector('#answer:not([hidden])');
      assert.ok((await page.textContent('#why')).length > 20);
      assert.match(await page.getAttribute('#source', 'href'), /^https:\/\//);
      assert.equal(await page.locator('#options .is-real').count(), 1);
      await page.click('#next');
    }
  }

  await t.test('?seed= set: every answer right gives 5 of 5 and the share text; nothing outside the site', async () => {
    const page = await browser.newPage();
    const seen = watchPage(page);
    const node = await pretendNode(page, { site, answers: {} });
    await page.goto(`${base}?seed=4242`);
    // The play bar (upgrade pass): a streak for this browser and a Next game link round the games.
    await page.waitForSelector('nav.play-bar');
    assert.match(await page.textContent('.play-streak'), /Day 1 of your play streak/);
    assert.match(await page.getAttribute('a.play-next', 'href'), /^\.\.\/[a-z-]+\/$/);
    await playAll(page, dayQuestions(4242));
    await page.waitForSelector('#end:not([hidden])');
    assert.equal(await page.textContent('#final'), '5 of 5');
    assert.match(await page.textContent('#final-words'), /Perfect/);
    assert.match(await page.textContent('#share'), /^Koinos trivia \(set 4242\): 5\/5\n🟩{5}/u);
    assert.equal(node.calls.length, 0);
    assert.deepEqual(seen.errors, []);
    assert.deepEqual(seen.dialogs, []);
    await page.close();
  });

  await t.test('a set finished after midnight UTC counts for its own day; the new day is still open', async () => {
    const page = await browser.newPage();
    await pretendNode(page, { site, answers: {} });
    await page.clock.install({ time: new Date('2026-12-08T23:58:00Z') });
    await page.goto(base);
    await page.click('#start');
    await page.clock.setFixedTime(new Date('2026-12-09T00:02:00Z'));
    await playAll(page, todaysQuestions(Date.parse('2026-12-08T23:58:00Z')));
    await page.waitForSelector('#end:not([hidden])');
    const days = await page.evaluate(() => Object.keys(JSON.parse(localStorage.getItem('koinos-tools.play-results.v1'))['trivia-daily']));
    assert.deepEqual(days, ['2026-12-08']);
    await page.reload();
    assert.ok(await page.locator('#start').isVisible(), 'today\'s five wait to be played');
    await page.close();
  });

  await t.test('a wrong pick shows the right one and the pick; today\'s five and a random five start', async () => {
    const page = await browser.newPage();
    const seen = watchPage(page);
    await pretendNode(page, { site, answers: {} });
    await page.goto(`${base}?seed=7`);
    const set = dayQuestions(7);
    await page.waitForSelector('#options button');
    const wrong = set[0].options.findIndex((o) => !o.right);
    await page.click(`#options button[data-index="${wrong}"]`);
    await page.waitForSelector('#answer:not([hidden])');
    assert.match(await page.textContent('#verdict'), /Not quite/);
    assert.equal(await page.locator('#options .is-fake').count(), 1);
    assert.equal(await page.locator('#options .is-real').count(), 1);
    assert.match(await page.textContent('#score'), /0 right/);

    await page.goto(`${base}?beat=4`);
    assert.match(await page.textContent('#beat'), /A friend got 4 of 5/);
    await page.click('#start');
    await page.waitForSelector('#play:not([hidden])');
    assert.match(await page.textContent('#round-no'), /Question 1 of 5/);
    await playAll(page, todaysQuestions(Date.now()));
    await page.waitForSelector('#end:not([hidden])');
    assert.match(await page.textContent('#share'), /^Koinos trivia \(\d{4}-\d{2}-\d{2}\): \d\/5[^]*\?beat=5$/);
    assert.match(await page.textContent('#final-words'), /You beat your friend's 4!/);
    assert.match(await page.textContent('#after'), /Five new questions in/);
    // today's five count once: coming back shows the same result, not a second try
    await page.reload();
    await page.waitForSelector('#end:not([hidden])');
    assert.equal(await page.textContent('#final'), '5 of 5');
    assert.match(await page.textContent('#final-words'), /You played today/);
    assert.match(await page.textContent('#end-streak'), /1 day in a row/);
    await page.click('#again');
    await page.waitForSelector('#play:not([hidden])');
    assert.match(await page.textContent('#round-no'), /Question 1 of 5/);
    assert.deepEqual(seen.errors, []);
    await page.close();
  });
});
