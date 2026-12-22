// The Found in search, nice when shared page in a real browser (Chromium). Nothing outside the test's own site is
// reachable. Not part of "npm test". Run it with:  npm run test:search-previews  (needs Playwright's Chromium).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { buildSite } from '../../../scripts/build-site.js';
import { createSiteServer } from '../../../scripts/serve.js';
import { pretendNode, watchPage } from '../../kit/testing/pretend-node.js';

const SITE = fileURLToPath(new URL('../../../site/', import.meta.url));

test('search-previews page', { timeout: 5 * 60_000 }, async (t) => {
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
  const base = `${site}/search-previews/`;

  async function open(url) {
    const page = await browser.newPage();
    const seen = watchPage(page);
    const outside = [];
    page.on('request', (r) => { if (!r.url().startsWith(site)) outside.push(r.url()); });
    await pretendNode(page, { site });
    await page.goto(url);
    return { page, seen, outside };
  }

  await t.test('the home page preview shows first, read from its own tags, with the picture', async () => {
    const { page, seen, outside } = await open(base);
    await page.waitForSelector('#preview:not([hidden])');
    assert.equal(await page.textContent('#preview-title'), 'Koinos Tools');
    assert.equal(await page.textContent('#preview-url'), 'https://koinos-tools.pages.dev/');
    assert.ok(await page.$eval('#preview-image', (img) => img.complete && img.naturalWidth === 1200));
    assert.ok((await page.$$('#page option')).length > 50, 'every page is in the list');
    assert.deepEqual(outside, []);
    assert.deepEqual(seen.errors, []);
    await page.close();
  });

  await t.test('pick a tool: its title, its own description, its address; the link to it opens it again', async () => {
    const { page, seen } = await open(base);
    await page.waitForSelector('#preview:not([hidden])');
    await page.selectOption('#page', 'token-report-card');
    await page.waitForFunction(() => /report card/i.test(document.querySelector('#preview-title').textContent));
    const own = await page.evaluate(async () => {
      const doc = new DOMParser().parseFromString(await (await fetch('../token-report-card/')).text(), 'text/html');
      return doc.querySelector('meta[name="description"]').content;
    });
    assert.equal(await page.textContent('#preview-description'), own);
    assert.equal(await page.textContent('#preview-url'), 'https://koinos-tools.pages.dev/token-report-card/');
    assert.match(page.url(), /\?page=token-report-card$/);
    assert.equal(await page.textContent('#bare-url'), 'https://koinos-tools.pages.dev/token-report-card/');
    await page.close();
    const again = await open(`${base}?page=token-report-card`);
    await again.page.waitForSelector('#preview:not([hidden])');
    assert.equal(await again.page.inputValue('#page'), 'token-report-card');
    assert.deepEqual([...seen.errors, ...again.seen.errors], []);
    await again.page.close();
  });

  await t.test('a page that does not load: one plain message, no preview', async () => {
    const page = await browser.newPage();
    const seen = watchPage(page);
    await pretendNode(page, { site });
    await page.route(`${site}/glossary/`, (route) => route.fulfill({ status: 500, body: 'down' }));
    await page.goto(`${base}?page=glossary`);
    await page.waitForFunction(() => /Could not read that page/.test(document.querySelector('#status').textContent));
    assert.ok(await page.locator('#preview').isHidden());
    assert.deepEqual(seen.dialogs, []);
    await page.close();
  });
});
