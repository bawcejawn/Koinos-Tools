// The swap and quote page in a real browser (Chromium): demo mode, and live mode with the
// mainnet node answered from the recorded mainnet answers (test/fixtures), so no network is used.
// Run with:  npm run test:swap-quote   (needs: npx playwright install chromium)

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { buildSite } from '../../../scripts/build-site.js';
import { createSiteServer } from '../../../scripts/serve.js';
import { fixtureNode } from '../test/fixtures/fixture-node.js';
import { ENTRY, validateQuote } from '../src/index.js';
import { encode, uintField } from '../src/proto.js';

const SITE = fileURLToPath(new URL('../../../site/', import.meta.url));

test('swap and quote page in a browser', { timeout: 5 * 60_000 }, async (t) => {
  const { chromium } = await import('playwright');
  buildSite();
  const server = createSiteServer(SITE);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch();
  t.after(async () => {
    await browser.close();
    server.close();
  });

  const open = async ({ nodeDown = false, koindxDisagrees = false, koindxDelayMs = 0, afp = false } = {}) => {
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    const node = fixtureNode({ afp });
    const seen = [];
    // Every request leaving the page is either this site or the two mainnet nodes, nothing else.
    await page.route('**/*', async (route) => {
      const url = new URL(route.request().url());
      if (url.origin === base) return route.continue();
      seen.push(url.origin);
      if (url.origin !== 'https://api.koinos.io' && url.origin !== 'https://api.koinosblocks.com') return route.abort();
      if (nodeDown) return route.fulfill({ status: 502, body: 'bad gateway' });
      const { id, method, params } = JSON.parse(route.request().postData());
      if (koindxDisagrees && params?.entry_point === ENTRY.getAmountOut) {
        return route.fulfill({ contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ jsonrpc: '2.0', id, result: { result: encode(uintField(1, 1n)) } }) });
      }
      if (koindxDelayMs && params?.entry_point === ENTRY.getAmountOut) await new Promise((r) => setTimeout(r, koindxDelayMs));
      try {
        const result = await node(method, params);
        return route.fulfill({ contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ jsonrpc: '2.0', id, result }) });
      } catch (e) {
        return route.fulfill({ contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ jsonrpc: '2.0', id, error: { message: e.message } }) });
      }
    });
    await page.goto(`${base}/swap-quote/`);
    // app.js is a module: until it has run, a click on a mode tab does nothing (seen on a slow CI runner).
    await page.waitForFunction(() => document.querySelector('#mode-note')?.textContent.trim());
    return { page, errors, seen };
  };

  await t.test('demo: a quote with steps, other ways and a valid shared-format quote', async () => {
    const { page, errors, seen } = await open();
    await page.waitForSelector('#from option', { state: 'attached' });
    assert.match(await page.textContent('#mode-note'), /Real prices/, 'real prices come first');
    await page.click('#mode-demo');
    assert.match(await page.textContent('#mode-note'), /made-up/);
    assert.ok(await page.isVisible('#market'), 'demo pools are listed');
    await page.fill('#amount', '100000');
    await page.click('#go');
    await page.waitForSelector('#answer:not([hidden])');
    assert.match(await page.textContent('#headline'), /You get about [0-9,.]+ USDT for 100,000 KOIN/);
    assert.ok((await page.$$('#routes ol li')).length >= 2, 'a big swap is split or routed');
    assert.ok((await page.$$('#others tr')).length >= 2);
    const q = JSON.parse(await page.textContent('#json'));
    assert.deepEqual(validateQuote(q), []);
    assert.equal(q.network, 'demo');
    assert.equal(q.slippageBps, 100);
    // Upgrade pass: Swap sides flips the pair and quotes again.
    await page.click('#flip');
    await page.waitForFunction(() => /for 100,000 USDT/.test(document.querySelector('#headline').textContent));
    await page.click('#flip');
    await page.waitForFunction(() => /USDT for 100,000 KOIN/.test(document.querySelector('#headline').textContent));
    // order books only when asked, and then the quote says it is an estimate
    assert.equal(q.routes.flatMap((r) => r.legs).some((l) => l.kind === 'orderbook'), false);
    await page.click('#try summary');
    await page.check('#books');
    await page.click('#go');
    await page.waitForFunction(() => /orderbook/.test(document.querySelector('#json').textContent));
    assert.match(await page.textContent('#facts'), /Estimate/);
    // bad input is explained, not thrown
    await page.fill('#amount', 'lots');
    await page.click('#go');
    assert.match(await page.textContent('#status'), /type an amount like 25/);
    await page.fill('#amount', '0.00000001');
    await page.click('#go');
    assert.match(await page.textContent('#status'), /that amount is too small to get any USDT back/);
    await page.fill('#amount', '25.1234567');
    await page.click('#go');
    await page.waitForFunction(() => /for 25\.1234567 KOIN/.test(document.querySelector('#headline').textContent));
    assert.deepEqual(errors, []);
    assert.deepEqual(seen, [], 'demo mode makes no network calls');
    await page.close();
  });

  await t.test('live: reads the (recorded) mainnet pools and checks the first step against KoinDX', async () => {
    const { page, errors, seen } = await open();
    await page.click('#mode-live');
    assert.match(await page.textContent('#mode-note'), /Real prices on Koinos mainnet: A Few Pools and KoinDX/);
    // 1 KOIN: the recorded node holds KoinDX's own answer for exactly this step, so the check can run.
    await page.fill('#amount', '1');
    await page.selectOption('#from', { label: 'KOIN' });
    await page.selectOption('#to', { label: 'vUSDT' });
    await page.click('#go');
    await page.waitForSelector('#answer:not([hidden])');
    assert.match(await page.textContent('#headline'), /You get about [0-9.]+ vUSDT for 1 KOIN/);
    assert.match(await page.textContent('#market-note'), /block 41648619/);
    assert.equal((await page.$$('#venues tr')).length, 6, '5 KoinDX pairs and 1 Trade Koinos market');
    const q = JSON.parse(await page.textContent('#json'));
    assert.deepEqual(validateQuote(q), []);
    assert.equal(q.network, 'mainnet');
    assert.equal(q.basis.blockHeight, '41648619');
    assert.ok(q.routes.every((r) => r.legs.every((l) => l.venue === 'koindx')));
    await page.waitForFunction(() => /Checked: KoinDX's own contract gives the same amount/.test(document.querySelector('#facts').textContent));
    assert.deepEqual(errors, []);
    assert.ok(seen.every((o) => o === 'https://api.koinos.io'), seen.join());
    await page.close();
  });

  await t.test('live: A Few Pools pools are read too, listed first, and can win', async () => {
    const { page, errors } = await open({ afp: true });
    await page.fill('#amount', '100');
    await page.click('#go');
    await page.waitForSelector('#answer:not([hidden])');
    assert.equal((await page.$$('#venues tr')).length, 10, '4 A Few Pools pools, 5 KoinDX pairs, 1 market');
    assert.match(await page.textContent('#venues tr:first-child'), /^A Few Pools/);
    assert.match(await page.textContent('#others'), /on A Few Pools/);
    assert.match(await page.getAttribute('#swap-now a.button', 'href'), /^https:\/\/afewpools\.com\/swap\.html\?/);
    assert.deepEqual(validateQuote(JSON.parse(await page.textContent('#json'))), []);
    assert.deepEqual(errors, []);
    await page.close();
  });

  await t.test('live: if KoinDX\'s own contract disagrees, the page says not to rely on the quote', async () => {
    const { page, errors } = await open({ koindxDisagrees: true });
    await page.click('#mode-live');
    await page.fill('#amount', '1');
    await page.click('#go');
    await page.waitForFunction(() => /Warning: KoinDX's own contract gives a different amount/.test(document.querySelector('#facts').textContent));
    assert.deepEqual(errors, []);
    await page.close();
  });

  await t.test('live: a late KoinDX check is not added to a newer quote', async () => {
    const { page, errors } = await open({ koindxDelayMs: 1500 });
    await page.click('#mode-live');
    await page.fill('#amount', '1');
    await page.click('#go');
    await page.waitForSelector('#answer:not([hidden])');
    const q = JSON.parse(await page.textContent('#json'));
    assert.ok(Date.parse(q.basis.readAt) <= Date.now(), 'stamped with when the chain was read');
    await page.click('#mode-demo');
    await page.click('#go');
    await page.waitForFunction(() => /\(demo numbers\)/.test(document.querySelector('#status').textContent));
    await page.waitForTimeout(2500);
    assert.doesNotMatch(await page.textContent('#facts'), /KoinDX/);
    assert.deepEqual(errors, []);
    await page.close();
  });

  await t.test('live with the nodes down: a plain message, and the page keeps working', async () => {
    const { page, errors } = await open({ nodeDown: true });
    await page.click('#mode-live');
    await page.click('#go');
    await page.waitForFunction(() => /did not answer/.test(document.querySelector('#status').textContent));
    assert.match(await page.textContent('#status'), /Koinos nodes did not answer/);
    await page.click('#mode-demo');
    await page.click('#go');
    await page.waitForSelector('#answer:not([hidden])');
    assert.deepEqual(errors.filter((e) => !/502|Failed to load resource/.test(e)), []);
    await page.close();
  });
});
