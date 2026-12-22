// The swap links page in a real browser (Chromium). afewpools.com is never reached: the test answers the box's
// address with a stand-in page and counts every request to it.
// Not part of "npm test". Run it with:  npm run test:swap-links  (needs Playwright's Chromium).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { buildSite } from '../../../scripts/build-site.js';
import { createSiteServer } from '../../../scripts/serve.js';

const SITE = fileURLToPath(new URL('../../../site/', import.meta.url));
const KOIN = '19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK';
const UP = '17t977jJZ7DYKPQsjqtStbpvmde1DditXW';

test('swap links page', { timeout: 5 * 60_000 }, async (t) => {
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
  const base = `http://127.0.0.1:${port}/swap-links/`;

  async function open(query) {
    const page = await browser.newPage();
    const errors = [];
    const afp = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    await page.route('**/*', (route) => {
      const url = route.request().url();
      if (url.startsWith(`http://127.0.0.1:${port}`)) return route.continue();
      if (url.startsWith('https://afewpools.com/')) {
        afp.push(url);
        return route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>stand-in</title><p>box</p>' });
      }
      return route.abort('internetdisconnected');
    });
    await page.goto(base + query);
    return { page, errors, afp };
  }

  await t.test('pick tokens and an amount: link, button and both snippets follow; nothing loads from A Few Pools', async () => {
    const { page, errors, afp } = await open('');
    assert.equal(await page.inputValue('#from'), KOIN, 'KOIN first');
    await page.selectOption('#to', { label: 'UP' });
    await page.fill('#amount', '10');
    const link = `https://afewpools.com/swap.html?from=${KOIN}&to=${UP}&amount=10`;
    assert.equal(await page.textContent('#link'), link);
    assert.equal(await page.getAttribute('#open', 'href'), link);
    // The same link as a QR code to save (drawn here, nothing loaded).
    assert.match(await page.getAttribute('#swap-qr-download', 'href'), /^data:image\/png;base64,/);
    const dark = await page.$eval('#swap-qr', (c) => { const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 0; i < d.length; i += 4) if (d[i] < 50) n += 1; return n; });
    assert.ok(dark > 1000, 'the QR code is drawn');
    assert.match(await page.textContent('#embed'), /^<iframe src="https:\/\/afewpools\.com\/embed\.html\?from=19GY.*&amp;amount=10" title="Swap on A Few Pools"/);
    assert.match(await page.textContent('#link-html'), />Swap KOIN for UP on A Few Pools<\/a>$/);
    await page.click('details.advanced summary');
    await page.selectOption('#theme', 'light');
    assert.match(await page.textContent('#embed'), /theme=light/);
    assert.deepEqual(afp, [], 'nothing from afewpools.com before the click');
    await page.click('#for-site > summary');
    await page.click('#preview');
    await page.waitForSelector('#preview-box iframe');
    assert.equal(await page.getAttribute('#preview-box iframe', 'sandbox'), 'allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox');
    for (let i = 0; i < 50 && afp.length === 0; i++) await page.waitForTimeout(100);
    assert.ok(afp.some((u) => u.startsWith('https://afewpools.com/embed.html?from=19GY')), afp.join());
    assert.deepEqual(errors, []);
    await page.close();
  });

  await t.test('bad input says why and empties every output; links from other pages pre-fill it', async () => {
    const { page, errors } = await open('?from=up&to=KOIN&amount=2.5&theme=light');
    assert.equal(await page.inputValue('#from'), UP);
    assert.equal(await page.inputValue('#to'), KOIN);
    assert.equal(await page.inputValue('#amount'), '2.5');
    assert.equal(await page.inputValue('#theme'), 'light');
    await page.fill('#amount', '1e9');
    assert.match(await page.textContent('#status'), /plain number/);
    assert.equal(await page.textContent('#link'), '');
    assert.equal(await page.textContent('#embed'), '');
    assert.ok(await page.isDisabled('#preview'));
    assert.ok(await page.locator('#swap-qr').isHidden(), 'no QR code for a bad link');
    await page.fill('#amount', '');
    await page.selectOption('#to', { label: 'UP' });
    assert.match(await page.textContent('#status'), /two different tokens/);
    await page.selectOption('#to', { label: 'vUSDC' });
    assert.equal(await page.textContent('#status'), '');
    assert.doesNotMatch(await page.textContent('#link'), /amount/);
    assert.deepEqual(errors, []);
    await page.close();
  });
});
