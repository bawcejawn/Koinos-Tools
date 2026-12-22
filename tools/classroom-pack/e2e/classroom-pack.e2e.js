// The Classroom pack page in a real browser (Chromium). It must never read a node: every request that is not this
// test's own site is blocked. Run it with:  npm run test:classroom-pack  (needs Playwright's Chromium).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { buildSite } from '../../../scripts/build-site.js';
import { createSiteServer } from '../../../scripts/serve.js';
import { pretendNode, watchPage } from '../../kit/testing/pretend-node.js';

const SITE = fileURLToPath(new URL('../../../site/', import.meta.url));

test('classroom-pack page', { timeout: 5 * 60_000 }, async (t) => {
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
  const base = `${site}/classroom-pack/`;

  await t.test('three lessons with plans, words, worksheet and answers; every link works; no node read', async () => {
    const page = await browser.newPage();
    const seen = watchPage(page);
    const node = await pretendNode(page, { site, answers: {} });
    await page.goto(base);
    await page.waitForSelector('#lesson-tiles button:nth-child(3)');
    const titles = await page.$$eval('.lesson h2', (hs) => hs.map((h) => h.textContent));
    assert.deepEqual(titles, ['Lesson 1: Money on the internet', 'Lesson 2: Spot the scam', 'Lesson 3: Fair and checkable']);
    assert.match(await page.textContent('#money-online'), /Private key/, 'glossary words by their real names');
    assert.match(await page.textContent('#spot-the-scam'), /Open Spot the fake →/);
    assert.ok(await page.locator('#spot-the-scam').isHidden(), 'three tiles first, no wall of text');
    await page.click('#lesson-tiles [data-lesson="spot-the-scam"]');
    assert.ok(await page.locator('#spot-the-scam .lesson-answers').isVisible());
    assert.ok(await page.locator('#money-online').isHidden(), 'one lesson at a time');
    assert.equal(await page.locator('#spot-the-scam .lesson-answers[open]').count(), 0, 'answers folded on screen');
    // Every site link answers 200.
    const hrefs = await page.$$eval('#lessons a', (as) => as.map((a) => [a.getAttribute('href'), a.target, a.rel]));
    for (const [href, target, rel] of hrefs) {
      if (href.startsWith('https://')) {
        assert.equal(href, 'https://sams-koinos-book.pages.dev/');
        assert.equal(target, '_blank');
        assert.equal(rel, 'noopener noreferrer');
        continue;
      }
      const res = await page.request.get(new URL(href.split('#')[0], base).href);
      assert.equal(res.status(), 200, href);
    }
    // Copy as text holds the lesson, not the answers.
    const copy = await page.getAttribute('#spot-the-scam button[data-copy-text]', 'data-copy-text');
    assert.match(copy, /^Lesson 2: Spot the scam/);
    assert.equal(node.calls.length, 0);
    assert.deepEqual(seen.errors, []);
    assert.deepEqual(seen.dialogs, []);
    await page.close();
  });

  await t.test('printing one lesson hides the others and the website around it, then shows them again', async () => {
    const page = await browser.newPage();
    const seen = watchPage(page);
    await pretendNode(page, { site, answers: {} });
    await page.addInitScript(() => {
      window.print = () => {
        window.__printed = [...document.querySelectorAll('.lesson')].filter((l) => !l.classList.contains('print-skip')).map((l) => l.id);
        window.__answersOpen = [...document.querySelectorAll('.lesson-answers')].every((d) => d.open);
      };
    });
    await page.goto(`${base}#fair-and-checkable`);
    await page.waitForSelector('#lesson-tiles button:nth-child(3)');
    await page.click('#fair-and-checkable .actions button:not([data-copy-text])');
    assert.deepEqual(await page.evaluate(() => window.__printed), ['fair-and-checkable']);
    assert.equal(await page.evaluate(() => window.__answersOpen), true);
    await page.emulateMedia({ media: 'print' });
    assert.ok(await page.locator('.site-bar').isHidden(), 'no menu bar on paper');
    assert.ok(await page.locator('#money-online').isHidden(), 'only the chosen lesson on paper');
    assert.ok(await page.locator('#fair-and-checkable').isVisible());
    await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
    assert.ok(await page.locator('#money-online').isVisible());
    await page.emulateMedia({ media: 'screen' });
    await page.click('#print-all');
    assert.deepEqual(await page.evaluate(() => window.__printed), ['money-online', 'spot-the-scam', 'fair-and-checkable']);
    assert.deepEqual(seen.errors, []);
    await page.close();
  });
});
