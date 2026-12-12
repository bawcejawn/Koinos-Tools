// The glossary page in a real browser (Chromium). Every request outside the test's own site is blocked.
// Not part of "npm test". Run it with:  npm run test:glossary  (needs Playwright's Chromium).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { buildSite } from '../../../scripts/build-site.js';
import { createSiteServer } from '../../../scripts/serve.js';
import { pretendNode, watchPage } from '../../kit/testing/pretend-node.js';
import { WORDS } from '../src/glossary.js';

const SITE = fileURLToPath(new URL('../../../site/', import.meta.url));

test('glossary page', { timeout: 5 * 60_000 }, async (t) => {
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
  const base = `${site}/glossary/`;

  await t.test('every word shows; search and topics narrow it; nothing is read from a node', async () => {
    const page = await browser.newPage();
    const seen = watchPage(page);
    const node = await pretendNode(page, { site });
    await page.goto(base);
    await page.waitForFunction((n) => document.querySelectorAll('#words article').length === n, WORDS.length);
    // The A-Z bar: 26 letters; M jumps to the first M word and lights it up.
    assert.equal(await page.locator('#az a, #az span').count(), 26);
    await page.click('#az a:text-is("M")');
    await page.waitForSelector('.glossary-here');
    assert.match(await page.textContent('.glossary-here h3'), /^M/);
    await page.fill('#q', 'mana');
    assert.equal(await page.textContent('#words article:first-child h3'), 'Mana');
    assert.match(await page.textContent('#words article:first-child'), /refills by itself/);
    assert.equal(await page.getAttribute('#words article:first-child a.glossary-see', 'href'), '../mana-calculator/');
    await page.fill('#q', 'no such word here');
    assert.match(await page.textContent('#status'), /No word like that/);
    await page.fill('#q', '');
    await page.click('#topics button[data-topic="safety"]');
    const n = WORDS.filter((w) => w.topic === 'safety').length;
    assert.equal(await page.locator('#words article').count(), n);
    assert.equal(await page.getAttribute('#topics button[data-topic="safety"]', 'aria-pressed'), 'true');
    await page.click('#topics button[data-topic=""]');
    assert.equal(await page.locator('#words article').count(), WORDS.length);
    // "See it" opens a real tool page on this site.
    await page.fill('#q', 'allowance');
    await page.click('#words article:first-child a.glossary-see');
    await page.waitForURL(/\/allowances\/$/);
    assert.equal(node.calls.length, 0);
    assert.deepEqual(seen.errors, []);
    await page.close();
  });

  await t.test('a link to one word opens on it', async () => {
    const page = await browser.newPage();
    const seen = watchPage(page);
    await pretendNode(page, { site });
    await page.goto(`${base}?q=burn#vhp`);
    await page.waitForSelector('#vhp.glossary-here');
    assert.equal(await page.inputValue('#q'), '', 'the search is cleared so the word can show');
    // Upgrade pass: words inside a sentence link to their own card.
    await page.click('#koin p a[href="#mana"]');
    await page.waitForSelector('#mana.glossary-here');
    assert.equal(await page.locator('.glossary-here').count(), 1, 'only the newest word is lit');
    assert.deepEqual(seen.errors, []);
    await page.close();
  });
});
