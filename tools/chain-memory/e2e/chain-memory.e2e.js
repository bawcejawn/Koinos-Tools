// The chain memory page in a real browser (Chromium). The page reads only this site's own files, so every
// request to another host is refused: it never touches a node or mainnet.
// Not part of "npm test". Run it with:  npm run test:chain-memory  (needs Playwright's Chromium).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { buildSite } from '../../../scripts/build-site.js';
import { createSiteServer } from '../../../scripts/serve.js';
import { loadMemory, summarize } from '../src/memory.js';

const SITE = fileURLToPath(new URL('../../../site/', import.meta.url));
const facts = summarize(loadMemory());
const n = (x) => x.toLocaleString('en-US');
const LIVE_KOIN = '19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK';
const OLD_KOIN = '15DJN4a8SgrbGhhGksSBASiSYjGnMU8dGL';

test('chain memory page', { timeout: 5 * 60_000 }, async (t) => {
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
    await page.goto(`http://127.0.0.1:${port}/chain-memory/${query}`);
    await page.waitForSelector('#families li');
    return { page, errors, outside };
  }

  await t.test('shows the whole chain at a glance from the open files, reading nothing outside the site', async () => {
    const { page, errors, outside } = await open();
    const overview = await page.textContent('#overview');
    for (const value of [facts.contracts, facts.upgraded, facts.codeFamilies, facts.otherTokens, facts.koindxPairs, facts.scannedTo]) {
      assert.ok(overview.includes(n(value)), `overview shows ${n(value)}`);
    }
    assert.equal(await page.locator('#families li').count(), 10);
    assert.match(await page.textContent('#families li:first-child'), /653 contracts · KoinDX pool shares/);
    assert.match(await page.textContent('#upgraded li:first-child'), /135 uploads/);
    assert.equal(await page.locator('#latest li').count(), 10);
    for (const file of ['contract-index.json', 'uploads.jsonl', 'scan-progress.json']) {
      const res = await page.request.get(`http://127.0.0.1:${port}/lib/chain-memory/mainnet/${file}`);
      assert.equal(res.status(), 200, file);
    }
    assert.deepEqual(outside, []);
    assert.deepEqual(errors, []);
    await page.close();
  });

  await t.test('looks up the live KOIN: verified name, history, and the old genesis KOIN that shares its name', async () => {
    const { page, errors } = await open();
    await page.fill('#address', LIVE_KOIN);
    await page.click('#lookup');
    const result = await page.textContent('#result');
    assert.match(result, /Koin \(KOIN\), verified token/);
    assert.match(result, /other contract calls itself KOIN too/);
    assert.match(result, /Upload history/);
    assert.ok(await page.locator(`#result a[href="?address=${OLD_KOIN}"]`).count() >= 1, 'links to the other KOIN');
    assert.ok(page.url().endsWith(`?address=${LIVE_KOIN}`), 'the address is in the link, to share');
    // Tapping the other KOIN looks it up on the page.
    await page.click(`#result a[href="?address=${OLD_KOIN}"]`);
    await page.waitForFunction((a) => document.querySelector('#result .addr')?.textContent === a, OLD_KOIN);
    assert.deepEqual(errors, []);
    await page.close();
  });

  await t.test('a link with ?address= opens straight to it; a wallet or a typo gets a plain answer', async () => {
    const lp = loadMemory().index.contracts.find((c) => c.token?.symbol === 'KOINDX-LP');
    const { page, errors } = await open(`?address=${lp.address}`);
    await page.waitForSelector('#result .card');
    assert.match(await page.textContent('#result'), /KoinDX pool share token/);
    assert.match(await page.textContent('#result'), /Some contracts with the same code/);
    await page.fill('#address', '1BoatSLRHtKNngkdXEeobR76b53LETtpyT');
    await page.press('#address', 'Enter');
    assert.match(await page.textContent('#result'), /Not a contract in the memory/);
    await page.fill('#address', '<img src=x onerror=alert(1)>');
    await page.click('#lookup');
    assert.match(await page.textContent('#result'), /not a Koinos address/);
    assert.equal(await page.locator('#result img').count(), 0);
    assert.deepEqual(errors, []);
    await page.close();
  });
});
