// The Easter egg hunt page and the hidden egg spots in a real browser (Chromium), against a pretend node: never
// mainnet. (Finding and refilling on a real local chain is in egg-hunt-chain.e2e.js.) Not part of "npm test".
// Run it with:  npm run test:egg-hunt

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { buildSite } from '../../../scripts/build-site.js';
import { createSiteServer } from '../../../scripts/serve.js';
import { pretendNode, watchPage } from '../../kit/testing/pretend-node.js';

const SITE = fileURLToPath(new URL('../../../site/', import.meta.url));
const ME = '19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK'; // a real address shape, only as text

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

  await t.test('practice meadow: find all three with no wallet and no node; the real hunt stays folded unless a link asks', async () => {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    const seen = watchPage(page);
    const node = await pretendNode(page, { site });
    await page.goto(base);
    await page.waitForFunction(() => document.getElementById('egg-open').textContent); // the page's own script has run
    assert.equal(await page.locator('#real').getAttribute('open'), null);
    assert.match(await page.textContent('#egg-open'), /real hunt is not open yet/);
    assert.match(await page.textContent('.practice-tag'), /no wallet, no prize/);
    for (let i = 0; i < 12 && await page.locator('#meadow-again').isHidden(); i += 1) {
      await page.locator('#meadow button:not(:disabled)').first().click();
      assert.notEqual(await page.textContent('#meadow-say'), '');
    }
    assert.equal(await page.locator('#meadow .is-egg').count(), 3);
    assert.equal(await page.locator('#meadow button:not(:disabled)').count(), 0);
    assert.match(await page.textContent('#meadow-say'), /All 3 found in \d+ looks/);
    await page.click('#meadow-again');
    assert.equal(await page.locator('#meadow button:not(:disabled)').count(), 12);
    assert.match(await page.textContent('#meadow-say'), /Tap a plant/);
    assert.equal(node.calls.length, 0);
    assert.deepEqual(seen.errors, []);
    await page.goto(`${base}?egg=3`);
    assert.notEqual(await page.locator('#real').getAttribute('open'), null);
    await page.close();
  });

  await t.test('no mainnet basket yet: the page says so in plain words; the set-up box reads only the upload price', async () => {
    const page = await browser.newPage();
    const seen = watchPage(page);
    // mainnet's Mana prices on 2026-12-22 (the egg basket's upload then needed about 67 KOIN)
    const node = await pretendNode(page, { site, answers: {
      'chain.get_resource_limits': { resource_limit_data: { disk_storage_cost: '61006', network_bandwidth_cost: '9233', compute_bandwidth_cost: '47' } },
    } });
    await page.route('**/lib/kondor-js/kondor.min.js', (route) => route.fulfill({
      contentType: 'text/javascript',
      body: `window.kondor = { getAccounts: async () => [{ address: ${JSON.stringify(ME)} }] };`,
    }));
    await page.goto(`${base}?steps=all`);
    assert.match(await page.textContent('#where'), /No eggs on mainnet yet/);
    await page.click('#connect');
    await page.waitForSelector('#wallet-status.good');
    await page.click('#load');
    await page.waitForSelector('#eggs-status.bad');
    assert.match(await page.textContent('#eggs-status'), /No egg basket on mainnet yet/);
    // mainnet set-up is cleared since the audit of 2026-12-19, but it still checks before anything is read or sent:
    // the basket must be a NEW account, not the owner's wallet
    await page.click('summary:text("Make a new basket (once)")');
    // the upload price, read live, as on gift links and claims; and the hint says an upgrade wallet means not sealed
    await page.waitForFunction(() => /about [\d.]+ KOIN on the NEW basket account/.test(document.getElementById('deploy-cost').textContent));
    const koin = Number((await page.textContent('#deploy-cost')).match(/about ([\d.]+) KOIN/)[1]);
    assert.ok(koin > 40 && koin < 100, `upload price ${koin} KOIN`);
    assert.match(await page.textContent('#deploy-cost'), /Koinos mainnet's prices/);
    assert.match(await page.locator('summary:text("Make a new basket (once)") + p.hint').textContent(), /sealed for good, unless you fill in an upgrade wallet/);
    assert.deepEqual([...new Set(node.calls.map((c) => c.method))], ['chain.get_resource_limits']);
    const priceReads = node.calls.length;
    await page.selectOption('#deploy-account', ME);
    await page.selectOption('#deploy-owner', ME);
    await page.fill('#deploy-name', 'Mine');
    await page.click('#deploy');
    assert.match(await page.textContent('#owner-status'), /own NEW account/);
    assert.ok(await page.locator('#review-box').isHidden());
    assert.equal(node.calls.length, priceReads, 'a refused set-up reads nothing more');
    assert.deepEqual(seen.errors, []);
    assert.deepEqual(seen.dialogs, []);
    await page.close();
  });

  await t.test('upload price: a slow answer for a network no longer picked never lands last (review 2026-12-22)', async () => {
    const page = await browser.newPage();
    const seen = watchPage(page);
    await pretendNode(page, { site, answers: {
      'chain.get_resource_limits': async () => {
        await new Promise((r) => setTimeout(r, 1500));
        return { resource_limit_data: { disk_storage_cost: '61006', network_bandwidth_cost: '9233', compute_bandwidth_cost: '47' } };
      },
    } });
    await page.goto(`${base}?steps=all`);
    await page.click('summary:text("Make a new basket (once)")');
    await page.waitForFunction(() => /reading the upload price/.test(document.getElementById('deploy-cost').textContent));
    // switch to the local test chain while mainnet's slow answer is still coming (the local node is not there: it fails fast)
    await page.evaluate(() => {
      const s = document.getElementById('network');
      s.value = 'local';
      s.dispatchEvent(new Event('change'));
    });
    await page.waitForFunction(() => /could not read the price/.test(document.getElementById('deploy-cost').textContent));
    await page.waitForTimeout(2500); // mainnet's answer has come back by now
    assert.match(await page.textContent('#deploy-cost'), /could not read the price/);
    assert.doesNotMatch(await page.textContent('#deploy-cost'), /Koinos mainnet's prices/);
    // the only error is the blocked local node itself
    assert.deepEqual(seen.errors.filter((e) => !/ERR_INTERNET_DISCONNECTED/.test(e)), []);
    await page.close();
  });

  await t.test('a wallet that says no: a plain message, nothing breaks', async () => {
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
    assert.deepEqual(seen.errors, []);
    await page.close();
  });

  await t.test('hidden eggs: drawn only on their own page, from the site file, as text, linking to the egg', async () => {
    const file = {
      basket: ME, network: 'mainnet', updated: '2026-12-09T00:00:00.000Z',
      eggs: [
        { id: '3', page: '/mana-calculator/', title: '<img src=x onerror=alert(1)>' },
        { id: '4', page: '/health-board/', title: 'Elsewhere' },
        { id: 'x', page: '/mana-calculator/', title: 'bad id' },
        { id: '5', page: 'https://evil.example/', title: 'bad page' },
      ],
    };
    const open = async (path) => {
      const page = await browser.newPage();
      const seen = watchPage(page);
      await pretendNode(page, { site });
      await page.route('**/egg-hunt/eggs.json', (route) => route.fulfill({ contentType: 'application/json', body: JSON.stringify(file) }));
      await page.goto(`${site}${path}`);
      await page.waitForLoadState('networkidle');
      return { page, seen };
    };
    let { page, seen } = await open('/mana-calculator/');
    await page.waitForSelector('p.hunt-egg a');
    const eggs = await page.locator('p.hunt-egg').evaluateAll((ps) => ps.map((p) => ({ id: p.dataset.egg, href: p.querySelector('a').getAttribute('href'), label: p.querySelector('a').getAttribute('aria-label'), imgs: p.querySelectorAll('img').length })));
    assert.equal(eggs.length, 1);
    assert.equal(eggs[0].id, '3');
    assert.match(eggs[0].href, /\/egg-hunt\/\?egg=3$/);
    assert.match(eggs[0].label, /<img src=x/);
    assert.equal(eggs[0].imgs, 0);
    // (the Mana calculator's own data file is made by the Pages build, so it is missing here: not this test's error)
    assert.deepEqual(seen.errors.filter((e) => !/status of 404/.test(e)), []);
    assert.deepEqual(seen.dialogs, []);
    await page.close();
    ({ page, seen } = await open('/portfolio/'));
    assert.equal(await page.locator('p.hunt-egg').count(), 0);
    await page.close();
    // the committed file (no basket yet) draws nothing, anywhere
    const plain = await browser.newPage();
    await pretendNode(plain, { site });
    await plain.goto(`${site}/mana-calculator/`);
    await plain.waitForLoadState('networkidle');
    assert.equal(await plain.locator('p.hunt-egg').count(), 0);
    await plain.close();
  });

  await t.test('an egg link opens the hunt on that egg', async () => {
    const page = await browser.newPage();
    const seen = watchPage(page);
    await pretendNode(page, { site });
    await page.goto(`${base}?egg=3`);
    await page.waitForSelector('#eggs-status.bad');
    assert.match(await page.textContent('#eggs-status'), /No egg basket on mainnet yet/);
    assert.deepEqual(seen.errors, []);
    await page.close();
  });
});
