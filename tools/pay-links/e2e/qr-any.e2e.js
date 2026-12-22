// QR codes for anything (item 159) on the Pay me links page, in a real browser (Chromium). No chain and nothing
// outside the test's own site. Run with: npm run test:pay-links (it runs this file too).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { buildSite } from '../../../scripts/build-site.js';
import { createSiteServer } from '../../../scripts/serve.js';
import { pretendNode, watchPage } from '../../kit/testing/pretend-node.js';

const SITE = fileURLToPath(new URL('../../../site/', import.meta.url));

test('a QR code for any link or text', { timeout: 3 * 60_000 }, async (t) => {
  const { chromium } = await import('playwright');
  buildSite();
  const server = createSiteServer(SITE);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const browser = await chromium.launch();
  t.after(async () => { await browser.close(); server.close(); });
  const site = `http://127.0.0.1:${server.address().port}`;
  const page = await browser.newPage();
  const seen = watchPage(page);
  const outside = [];
  page.on('request', (r) => { if (!r.url().startsWith(site) && !r.url().startsWith('data:')) outside.push(r.url()); });
  await pretendNode(page, { site, answers: {} });
  await page.goto(`${site}/pay-links/`);

  await page.click('#qr-any-card > summary');
  await page.fill('#qr-any-text', 'https://example.com/menu');
  await page.click('#qr-any-make');
  await page.waitForSelector('#qr-any-made:not([hidden])');
  assert.match(await page.textContent('#qr-any-what'), /opens example\.com\.$/);
  const png = await page.getAttribute('#qr-any-download', 'href');
  assert.match(png, /^data:image\/png;base64,/);
  const dark = await page.$eval('#qr-any', (c) => {
    const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    let n = 0;
    for (let i = 0; i < d.length; i += 4) if (d[i] < 128) n += 1;
    return n;
  });
  assert.ok(dark > 1000, `the code is drawn (${dark} dark pixels)`);

  await page.fill('#qr-any-text', 'Brot für dich 🍞');
  await page.click('#qr-any-make');
  await page.waitForFunction(() => /shows your text/.test(document.querySelector('#qr-any-what').textContent));

  await page.fill('#qr-any-text', 'https://afewpools.com@evil.example/');
  await page.click('#qr-any-make');
  await page.waitForFunction(() => /hides a name/.test(document.querySelector('#qr-any-status').textContent));
  assert.ok(await page.locator('#qr-any-made').isHidden());

  assert.deepEqual(outside, []);
  assert.deepEqual(seen.errors, []);
  assert.deepEqual(seen.dialogs, []);
});
