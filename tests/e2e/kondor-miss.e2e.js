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

  async function open() {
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
    await page.goto(`${site}allowances/`);
    return { page, errors };
  }

  await t.test('Cancel stops the wait and leaves Check usable', async () => {
    const { page, errors } = await open();
    await page.click('#connect');
    await page.waitForSelector('#kondor-cancel');
    assert.equal(await page.isDisabled('#check'), false, 'Check stays usable while Kondor is asked');
    await page.click('#kondor-cancel');
    await page.waitForFunction(() => /Cancelled/.test(document.querySelector('#status')?.textContent ?? ''));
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
    await page.screenshot({ path: '/opt/cursor/artifacts/kondor-phone.png' }).catch(() => {});
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.screenshot({ path: '/opt/cursor/artifacts/kondor-desktop.png' }).catch(() => {});
    await page.close();
  });
});
