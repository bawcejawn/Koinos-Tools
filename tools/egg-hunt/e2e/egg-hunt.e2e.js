// The Easter egg hunt page in a real browser (Chromium), against a pretend node: never mainnet.
// Not part of "npm test". Run it with:  npm run test:egg-hunt  (needs Playwright's Chromium).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { buildSite } from '../../../scripts/build-site.js';
import { createSiteServer } from '../../../scripts/serve.js';
import { pretendNode, watchPage } from '../../kit/testing/pretend-node.js';

const SITE = fileURLToPath(new URL('../../../site/', import.meta.url));
const ME = '19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK'; // a real address shape, only as text
const READS = ['chain.get_head_info', 'chain.get_account_rc'];

test('egg-hunt page', { timeout: 5 * 60_000 }, async (t) => {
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
  const base = `${site}/egg-hunt/`;
  void READS;

  await t.test('connect, fill in, and the check box says what will be signed', async () => {
    const page = await browser.newPage();
    const seen = watchPage(page);
    await pretendNode(page, { site });
    // A stand-in Kondor that only shares an address (no key anywhere in this test).
    await page.route('**/lib/kondor-js/kondor.min.js', (route) => route.fulfill({
      contentType: 'text/javascript',
      body: `window.kondor = { getAccounts: async () => [{ address: ${JSON.stringify(ME)} }] };`,
    }));
    await page.goto(`${base}?steps=all`);
    assert.match(await page.textContent('#where'), /Koinos mainnet/);
    await page.click('#connect');
    await page.waitForSelector('#wallet-status.good');
    await page.fill('#amount', '1.5');
    await page.click('#review');
    await page.waitForSelector('#review-box:not([hidden])');
    const lines = await page.locator('#review-lines li').allTextContents();
    assert.ok(lines.some((l) => l.includes(ME)) && lines.some((l) => l.includes('1.5')), lines.join(' | '));
    assert.deepEqual(seen.errors, []);
    assert.deepEqual(seen.dialogs, []);
    await page.close();
  });

  await t.test('Kondor says no: a plain message, nothing breaks', async () => {
    const page = await browser.newPage();
    const seen = watchPage(page);
    await pretendNode(page, { site });
    await page.route('**/lib/kondor-js/kondor.min.js', (route) => route.fulfill({
      contentType: 'text/javascript',
      body: 'window.kondor = { getAccounts: async () => { throw new Error("Request rejected by the user"); } };',
    }));
    await page.goto(`${base}?steps=all`);
    await page.click('#connect');
    await page.waitForSelector('#wallet-status.bad');
    assert.ok((await page.textContent('#wallet-status')).length > 10);
    await page.click('#review');
    assert.match(await page.textContent('#status'), /Connect your wallet first/);
    assert.ok(await page.locator('#review-box').isHidden());
    assert.deepEqual(seen.errors, []);
    await page.close();
  });

  // TODO(new-tool): sign and send on the local test chain (tools/local-chain/src/index.js, own project name and
  // ports), never mainnet; then change the CI job to start Docker. See tools/escrow/e2e for the pattern.
});
