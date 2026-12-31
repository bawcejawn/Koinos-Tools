// The contract finder page in a real browser (Chromium). The page reads only this site's own files, so
// every request to another host is refused: it never touches a node or mainnet.
// Not part of "npm test". Run it with:  npm run test:contract-finder  (needs Playwright's Chromium).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { buildSite } from '../../../scripts/build-site.js';
import { createSiteServer } from '../../../scripts/serve.js';

const SITE = fileURLToPath(new URL('../../../site/', import.meta.url));
const LIVE_KOIN = '19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK';

test('contract finder page', { timeout: 5 * 60_000 }, async (t) => {
  const { chromium } = await import('playwright');
  buildSite();
  const server = createSiteServer(SITE);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const browser = await chromium.launch();
  t.after(async () => {
    await browser.close();
    server.close();
  });
  const port = server.address().port;

  async function open(query = '') {
    const page = await browser.newPage();
    const errors = [];
    const outside = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    await page.route('**/*', (route) => {
      const url = route.request().url();
      if (url.startsWith(`http://127.0.0.1:${port}`)) return route.continue();
      outside.push(url);
      return route.abort('internetdisconnected');
    });
    await page.goto(`http://127.0.0.1:${port}/contract-finder/${query}`);
    await page.waitForSelector('#results li');
    return { page, errors, outside };
  }

  await t.test('lists all of Koinos, then narrows as you type; the live KOIN comes first and is marked', async () => {
    const { page, errors, outside } = await open();
    assert.match(await page.textContent('#count'), /1,739 contracts match \(all of Koinos\)/);
    assert.equal(await page.locator('#results li').count(), 30);
    await page.fill('#q', 'koin');
    await page.waitForFunction(() => !document.querySelector('#count').textContent.includes('all of Koinos'));
    const first = page.locator('#results li').first();
    assert.match(await first.textContent(), new RegExp(LIVE_KOIN));
    assert.match(await first.textContent(), /✓ Verified token/);
    assert.match(await first.textContent(), /⚠ 1 other named KOIN/);
    assert.ok(page.url().includes('?q=koin'), 'the search is in the link, to share');
    assert.deepEqual(outside, []);
    assert.deepEqual(errors, []);
    await page.close();
  });

  await t.test('the "BTC" button shows the 4 look-alikes; filters and Show more work', async () => {
    const { page, errors } = await open();
    await page.click('[data-try="BTC"]');
    await page.click('[data-filter="tokens"]');
    const btc = page.locator('#results li', { hasText: '(BTC)' });
    assert.equal(await btc.count(), 4);
    const texts = await btc.allTextContents();
    for (const text of texts) assert.match(text, /⚠ 3 others named BTC/);
    // The token list's BTC is "unreviewed": listed, never called verified (live check 2026-12-16).
    assert.equal(texts.filter((x) => x.includes('✓ Verified token')).length, 0, 'no BTC is verified');
    assert.match(texts[0], /On our token list, not verified/, 'the listed one comes first, marked not verified');
    await page.fill('#q', '');
    await page.click('[data-filter="pairs"]');
    assert.match(await page.textContent('#count'), /664 contracts match/);
    await page.click('#more');
    assert.equal(await page.locator('#results li').count(), 60);
    assert.ok(page.url().includes('filter=pairs'));
    assert.deepEqual(errors, []);
    await page.close();
  });

  await t.test('a link opens with its search; a result opens Chain memory; typed HTML stays text', async () => {
    const { page, errors } = await open(`?q=${LIVE_KOIN}`);
    assert.match(await page.textContent('#count'), /1 contract matches/);
    assert.equal(await page.getAttribute('#results li a:text("Try it in the playground")', 'href'), `../contract-playground/?address=${LIVE_KOIN}`);
    await page.click('#results li h3 a');
    await page.waitForURL(/chain-memory\/\?address=/);
    await page.waitForSelector('#result .card');
    assert.match(await page.textContent('#result'), /verified token/);
    await page.goto(`http://127.0.0.1:${port}/contract-finder/`);
    await page.waitForSelector('#results li');
    await page.fill('#q', '<img src=x onerror=alert(1)>');
    assert.match(await page.textContent('#count'), /Nothing matches/);
    assert.equal(await page.locator('img[src="x"]').count(), 0);
    assert.deepEqual(errors, []);
    await page.close();
  });

  await t.test('items 58, 59: the get_pool button finds code by function, with a badge on each result', async () => {
    const { page, errors } = await open();
    await page.click('[data-try="get_pool"]');
    await page.waitForFunction(() => /contracts? match/.test(document.getElementById('count').textContent) && document.getElementById('q').value === 'get_pool');
    const first = await page.textContent('#results li:first-child');
    assert.match(first, /Answers get_pool/);
    assert.ok((await page.locator('#results li').count()) > 1);
    assert.deepEqual(errors, []);
    await page.close();
  });
});
