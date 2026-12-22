// Connect Kondor with no extension: the button used to wait forever and grey out the rest of the
// page. It now stops after 10 seconds, shows Install Kondor, and Cancel stops it sooner. The stand-in
// Kondor never answers. No key, nothing signed, no network.
// Not part of "npm test". Run it with: npm run test:wallet-connect

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { buildSite } from '../../scripts/build-site.js';
import { createSiteServer } from '../../scripts/serve.js';

const SITE = fileURLToPath(new URL('../../site/', import.meta.url));

test('Kondor that never answers can be cancelled and times out', { timeout: 60_000 }, async (t) => {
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
  const site = `http://127.0.0.1:${port}/`;

  async function open(path = 'allowances/') {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.route('**/*', (route) => {
      const url = route.request().url();
      if (url.endsWith('/lib/kondor-js/kondor.min.js')) {
        return route.fulfill({
          contentType: 'text/javascript',
          body: 'window.kondor = { getAccounts: () => new Promise(() => {}), getSigner: () => ({}) };',
        });
      }
      return url.startsWith(site) ? route.continue() : route.abort('internetdisconnected');
    });
    await page.goto(`${site}${path}`);
    return { page, errors };
  }

  await t.test('Cancel stops the wait at once and gives the page back', async () => {
    const { page, errors } = await open();
    await page.click('#connect');
    await page.waitForSelector('#kondor-cancel');
    await page.click('#kondor-cancel');
    await page.waitForFunction(() => /Cancelled/.test(document.querySelector('#status')?.textContent ?? ''));
    // Our own Cancel, not a "no" in a wallet: never blamed on Pocket Signer (it once said "You said no in Pocket Signer").
    assert.doesNotMatch(await page.textContent('#status'), /Pocket Signer|said no/);
    assert.equal(await page.locator('#kondor-wait').count(), 0);
    assert.equal(await page.isDisabled('#check'), false);
    assert.equal(await page.isDisabled('#connect'), false);
    assert.deepEqual(errors, []);
    await page.close();
  });

  await t.test('after 10 seconds it says Kondor was not found and links to the install page', async () => {
    const { page, errors } = await open();
    await page.clock.install();
    await page.click('#connect');
    await page.waitForSelector('#kondor-cancel');
    await page.clock.fastForward(10_000);
    await page.waitForSelector('#kondor-install');
    assert.match(await page.textContent('#kondor-wait'), /Kondor not found/);
    assert.match(await page.getAttribute('#kondor-install', 'href'), /kondor\/ghipkefkpgkladckmlmdnadmcchefhjl/);
    assert.match(await page.textContent('#status'), /did not answer/);
    assert.equal(await page.isDisabled('#check'), false);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1), true);
    assert.deepEqual(errors, []);
    await page.close();
  });

  // Kondor never runs on a phone: Pocket Signer is right there, while waiting and after Kondor was given up on.
  for (const when of ['while waiting', 'after 10 seconds']) {
    await t.test(`"Use Pocket Signer" next to the page's own button, ${when}: its tab opens from that click, once`, async () => {
      const { page, errors } = await open();
      if (when !== 'while waiting') await page.clock.install();
      await page.click('#connect');
      await page.waitForSelector('#kondor-pocket');
      if (when !== 'while waiting') {
        await page.clock.fastForward(10_000);
        await page.waitForSelector('#kondor-install');
      }
      const [popup] = await Promise.all([page.waitForEvent('popup'), page.click('#kondor-pocket')]);
      assert.equal(await page.locator('#kondor-wait').count(), 0, 'no more waiting for Kondor');
      assert.equal(await page.evaluate(() => localStorage.getItem('koinos-tools.wallet.koinos-via')), null, 'not the wallet until an address is shared');
      assert.equal(page.context().pages().length, 2);
      assert.deepEqual(errors, []);
      await popup.close();
      await page.close();
    });
  }

  for (const [path, button] of [['wallet-proof/?steps=all', '#connect'], ['cross-chain-swap/?steps=all', '#connect-kondor']]) {
    await t.test(`${path.split('/')[0]}: only Kondor can sign there, so Pocket Signer is not offered in its waiting box`, async () => {
      const { page, errors } = await open(path);
      await page.clock.install();
      await page.evaluate((id) => document.querySelector(id).click(), button);
      await page.waitForSelector('#kondor-wait', { state: 'attached' });
      assert.equal(await page.locator('#kondor-pocket').count(), 0);
      await page.clock.fastForward(10_000);
      await page.waitForFunction(() => /Kondor did not answer/.test(document.querySelector('main').textContent));
      assert.doesNotMatch(await page.textContent('main'), /press Use Pocket Signer/);
      assert.deepEqual(errors, []);
      await page.close();
    });
  }

  await t.test('the big "see your own" button: the wait shows right there, with Cancel and Use Pocket Signer (it looked dead)', async () => {
    const { page, errors } = await open('portfolio/');
    await page.clock.install();
    await page.click('.connect-button');
    assert.ok(await page.locator('.connect-cta #kondor-wait').isVisible());
    await page.click('#kondor-cancel');
    await page.waitForFunction(() => /Cancelled/.test(document.querySelector('.connect-cta .hint[aria-live]').textContent));
    await page.click('.connect-button');
    await page.waitForSelector('.connect-cta #kondor-pocket');
    await page.clock.fastForward(10_000);
    await page.waitForSelector('.connect-cta #kondor-install');
    const [popup] = await Promise.all([page.waitForEvent('popup'), page.click('.connect-cta #kondor-pocket')]);
    assert.equal(page.context().pages().length, 2, 'one tab');
    assert.deepEqual(errors, []);
    await popup.close();
    await page.close();
  });
});
