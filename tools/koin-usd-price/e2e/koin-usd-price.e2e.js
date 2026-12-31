// The KOIN price page in a real browser (Chromium). Never touches mainnet: every call the page makes to a
// node is answered by a pretend node holding real mainnet answers of the four pools (test/fixtures.js).
// Not part of "npm test". Run it with:  npm run test:koin-usd-price  (needs Playwright's Chromium).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { buildSite } from '../../../scripts/build-site.js';
import { createSiteServer } from '../../../scripts/serve.js';
import { KOIN, MAINNET, VUSDT } from '../src/price.js';
import { fixtureFetch } from '../test/fixtures.js';

const SITE = fileURLToPath(new URL('../../../site/', import.meta.url));

test('KOIN price page', { timeout: 5 * 60_000 }, async (t) => {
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
  const base = `http://127.0.0.1:${port}/koin-usd-price/`;

  async function open(query, node) {
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    page.on('dialog', (d) => { errors.push(`dialog: ${d.message()}`); d.dismiss(); });
    await page.route('**/*', (route) => (route.request().url().startsWith(`http://127.0.0.1:${port}`) ? route.continue() : route.abort('internetdisconnected')));
    for (const url of ['https://api.koinos.io', 'http://127.0.0.1:8280']) {
      await page.route(`${url}/**`, async (route) => {
        const answer = await node.fetchFn(url, { body: route.request().postData() });
        return route.fulfill({ contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(await answer.json()) });
      });
    }
    await page.goto(base + query);
    return { page, errors };
  }

  await t.test('mainnet: it says there is no dollar price and why, then what the pools pay; the drained pool left out', async () => {
    const node = fixtureFetch();
    const { page, errors } = await open('', node);
    await page.waitForSelector('#results:not([hidden])');
    const said = await page.textContent('#summary');
    assert.match(said, /^No dollar price right nowIn the pools, 1 KOIN trades for about 0\.01546 vUSDT or vUSDC\./);
    assert.match(said, /can't be turned back into USDT or USDC right now.*paused since December 12\. See what happened\.$/);
    assert.doesNotMatch(await page.textContent('#results') + said.replace('worth $1.', ''), /\$\d/, 'no dollar number anywhere');
    assert.equal(await page.getAttribute('#summary a', 'href'), '../vortex-exploit/');
    assert.equal(await page.getAttribute('#summary', 'class'), 'price-now unsure');
    assert.equal(await page.textContent('label[for="usd-amount"]'), 'vUSDT or vUSDC');
    assert.match(await page.textContent('#notes'), /3 pools counted, with about 1,267 in all/);
    // the two boxes work out either side at this price; words that are not a number clear the other box
    assert.equal(await page.inputValue('#usd-amount'), '15.46');
    await page.fill('#usd-amount', '1.546');
    assert.match(await page.inputValue('#koin-amount'), /^(100|99\.9\d*|100\.0\d*)$/);
    await page.fill('#koin-amount', 'lots');
    assert.equal(await page.inputValue('#usd-amount'), '');
    assert.equal(await page.getAttribute('#where-from', 'open'), null, 'the pools wait folded');
    const cards = page.locator('#sources .card');
    assert.equal(await cards.count(), 4);
    assert.match(await cards.nth(0).textContent(), /^A Few Pools KOIN\/vUSDT.*Counted$/s);
    assert.match(await cards.nth(1).textContent(), /^A Few Pools KOIN\/vUSDC/);
    assert.match(await cards.nth(2).textContent(), /KoinDX KOIN\/vUSDT.*Left out: too little money in it.*Left out$/s);
    assert.match(await page.textContent('#results .button'), /Swap on A Few Pools/);
    assert.ok(node.calls.every((c) => ['chain.get_chain_id', 'chain.read_contract'].includes(c.method)));
    assert.deepEqual(errors, []);
    await page.close();
  });

  await t.test('mainnet: the first public node is down, so the second one gives the same price', async () => {
    const node = fixtureFetch();
    const second = await browser.newPage();
    const bad = [];
    second.on('pageerror', (e) => bad.push(e.message));
    let used = 0;
    await second.route('**/*', async (route) => {
      const url = route.request().url();
      if (url.startsWith(`http://127.0.0.1:${port}`)) return route.continue();
      if (url.startsWith('https://api.koinos.io')) return route.fulfill({ status: 502, headers: { 'access-control-allow-origin': '*' }, body: 'bad gateway' });
      if (!url.startsWith('https://api.koinosblocks.com')) return route.abort();
      used += 1;
      const answer = await node.fetchFn(url, { body: route.request().postData() });
      return route.fulfill({ contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(await answer.json()) });
    });
    await second.goto(base);
    await second.waitForSelector('#results:not([hidden])');
    assert.match(await second.textContent('#summary'), /about 0\.01546 vUSDT or vUSDC/);
    assert.ok(used > 0);
    assert.deepEqual(bad, []);
    await second.close();
  });

  await t.test('mainnet: no pool answers, so no price, and it says so', async () => {
    const node = fixtureFetch({ fail: [...new Set(MAINNET.pools.map((p) => p.contract))] });
    const { page, errors } = await open('', node);
    await page.waitForSelector('#results:not([hidden])');
    assert.match(await page.textContent('#summary'), /No price right now/);
    assert.equal(await page.locator('#sources .pill-ok').count(), 0);
    assert.doesNotMatch(await page.textContent('#notes'), /one dollar/, 'never counted as dollars while the switch is off');
    assert.deepEqual(errors, []);
    await page.close();
  });

  await t.test('local test chain: waits for pasted copies, checks them, then reads them', async () => {
    const node = fixtureFetch({ chainId: 'local-test-chain' });
    const { page, errors } = await open('?network=local', node);
    assert.equal(await page.getAttribute('details.advanced', 'open'), '');
    await page.waitForTimeout(300);
    assert.equal(node.calls.length, 0, 'nothing is read before the click');
    await page.click('#show');
    assert.match(await page.textContent('#status'), /test KOIN token/);
    await page.fill('#koin-token', KOIN);
    await page.click('#show');
    assert.match(await page.textContent('#status'), /pool contract with its stablecoins, or a pair contract/);
    await page.fill('#afp-contract', MAINNET.pools[0].contract);
    await page.fill('#stables', `${VUSDT}\nnope`);
    await page.click('#show');
    assert.match(await page.textContent('#status'), /"nope" is not a stablecoin token address/);
    await page.fill('#stables', VUSDT);
    await page.fill('#koindx-pairs', MAINNET.pools[3].contract);
    await page.click('#show');
    await page.waitForSelector('#results:not([hidden])');
    const cards = page.locator('#sources .card');
    assert.equal(await cards.count(), 2);
    assert.match(await cards.nth(0).textContent(), /A Few Pools style pool 1/);
    assert.match(await page.textContent('#summary'), /1 KOIN is worth\$0\.01/, 'play money on a test chain counts as dollars');
    assert.equal(await page.textContent('label[for="usd-amount"]'), 'US dollars');
    assert.match(await page.textContent('#notes'), /Local test chain/);
    assert.deepEqual(errors, []);
    await page.close();
  });
});
