// Token logos (item 87) on the token list page in a real browser (Chromium). The logo list is served by the test;
// no node is read. Not part of "npm test". Run it with:  npm run test:token-logos  (needs Playwright's Chromium).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { buildSite } from '../../../scripts/build-site.js';
import { createSiteServer } from '../../../scripts/serve.js';
import { LOGO_FORMAT } from '../src/logo-list.js';

const SITE = fileURLToPath(new URL('../../../site/', import.meta.url));
// A real 1 x 1 PNG.
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

test('token logos on the token list page', { timeout: 5 * 60_000 }, async (t) => {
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
  const list = JSON.parse(readFileSync(new URL('../../../site/token-list/mainnet.json', import.meta.url), 'utf8'));
  const koin = list.tokens.find((x) => x.symbol === 'KOIN');
  const entry = { token: koin.address, name: 'Koinos', file: `logos/${koin.address}.png`, url: '', type: 'image/png', bytes: PNG.length, sha256: 'a'.repeat(64), signed: '2026-12-11T04:00:00Z' };

  async function open(logos) {
    const page = await browser.newPage();
    const errors = [];
    const outside = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.route('**/*', (route) => {
      const url = route.request().url();
      if (url.startsWith(`http://127.0.0.1:${port}`)) return route.continue();
      outside.push(url);
      return route.abort('internetdisconnected');
    });
    await page.route('**/token-list/logos.json', (route) => route.fulfill({ contentType: 'application/json', body: JSON.stringify(logos) }));
    await page.route(`**/token-list/logos/${koin.address}.png`, (route) => route.fulfill({ contentType: 'image/png', body: PNG }));
    await page.goto(`http://127.0.0.1:${port}/token-list/`);
    await page.waitForSelector('#tokens li:nth-child(2)');
    return { page, errors, outside };
  }

  await t.test('a signed logo shows on its own token; the rest get a letter', async () => {
    const { page, errors, outside } = await open({ format: LOGO_FORMAT, logos: [entry] });
    const row = page.locator('#tokens li.token-card', { has: page.locator(`text=${koin.address}`) });
    await page.waitForFunction(() => document.querySelector('#tokens img.token-logo')?.complete);
    assert.equal(await row.locator('img.token-logo').getAttribute('src'), `logos/${koin.address}.png`);
    assert.equal(await row.locator('img.token-logo').evaluate((img) => img.naturalWidth), 1);
    assert.equal(await page.locator('#tokens img.token-logo').count(), 1);
    assert.ok(await page.locator('#tokens .token-logo.is-blank').count() >= 1);
    assert.match(await page.textContent('#count-logos'), /1 token has a signed logo/);
    assert.deepEqual(errors, []);
    assert.deepEqual(outside, []);
    await page.close();
  });

  await t.test('a damaged logo list shows no logos and the page still works', async () => {
    const { page, errors } = await open({ format: LOGO_FORMAT, logos: [{ ...entry, file: '../../evil.png' }] });
    assert.equal(await page.locator('#tokens img').count(), 0);
    assert.ok(await page.locator('#tokens li.token-card').count() > 1);
    assert.deepEqual(errors, []);
    await page.close();
  });

  await t.test('a logo for a token not on the list is never shown', async () => {
    const { page } = await open({ format: LOGO_FORMAT, logos: [{ ...entry, token: '1BRmrUgtSQVUggoeE9weG4f7nidyydnYfQ', file: 'logos/1BRmrUgtSQVUggoeE9weG4f7nidyydnYfQ.png' }] });
    assert.equal(await page.locator('img.token-logo').count(), 0);
    await page.close();
  });
});
