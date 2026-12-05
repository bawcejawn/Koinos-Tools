// The reference price feed contract on a real local chain in Docker, then the website in a real browser.
// Never touches mainnet. Not part of "npm test". Run it with:  npm run test:twap-price  (needs Docker)
//
// Keys: the feed's key and the test accounts are made at random when the test runs, memory only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Contract, Signer } from 'koilib';
import { LocalChain, MAINNET_CHAIN_ID } from '../../local-chain/src/index.js';
import { buildSite } from '../../../scripts/build-site.js';
import { createSiteServer } from '../../../scripts/serve.js';
import {
  Q64, REFERENCE_FEED_ABI, accumulate, spotQ64, measureTwap, q64ToDecimal, readObservation, twapQ64,
} from '../src/index.js';

const PROJECT = 'koinos-tools-twap-test';
const RPC_PORT = 8320;
const SITE = fileURLToPath(new URL('../../../site/', import.meta.url));
const WASM = new URL('../contract/build/price-feed.wasm', import.meta.url);
const vectors = JSON.parse(readFileSync(new URL('../../../standards/twap-price/vectors.json', import.meta.url), 'utf8'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const E8 = 10n ** 8n;
const NUMBERS = ['price_a_hi', 'price_a_lo', 'price_b_hi', 'price_b_lo', 'time_s', 'reserve_a', 'reserve_b'];
const numbersOf = (o) => Object.fromEntries(NUMBERS.map((k) => [k, String(o[k] ?? '0')]));

test('reference price feed on a local chain', { timeout: 25 * 60_000 }, async (t) => {
  assert.ok(existsSync(WASM), 'build the contract first: npm run build:twap-contract');
  const bytecode = readFileSync(WASM);

  await t.test('the contract build is reproducible', () => {
    const want = readFileSync(new URL('../contract/wasm.sha256', import.meta.url), 'utf8').trim();
    assert.equal(createHash('sha256').update(bytecode).digest('hex'), want);
  });

  const runDir = mkdtempSync(join(tmpdir(), 'twap-test-'));
  const chain = new LocalChain({ runDir, project: PROJECT, rpcPort: RPC_PORT, log: (m) => t.diagnostic(m) });
  t.after(async () => {
    await chain.stop().catch(() => {});
    rmSync(runDir, { recursive: true, force: true });
  });
  const info = await chain.start();
  assert.notEqual(info.chainId, MAINNET_CHAIN_ID);
  const { provider } = chain;
  const KOIN = info.koin.address, TKN = info.testToken.address;

  // Deploy the feed under a fresh random address; that key is the only one that may change it.
  const owner = new Signer({ privateKey: randomBytes(32), provider });
  const FEED = owner.getAddress();
  const feedAs = (signer) => new Contract({ id: FEED, abi: REFERENCE_FEED_ABI, provider, signer, bytecode });
  const { operation: deploy } = await feedAs(owner).deploy({ onlyOperation: true });
  await chain.send([deploy], [owner, chain.genesis]);
  const call = async (signer, method, args) => {
    const { operation } = await feedAs(signer).functions[method](args, { onlyOperation: true });
    return chain.send([operation], [signer, chain.genesis]);
  };
  const blockTimeS = async (height) => {
    const [b] = await provider.getBlocks(height, 1);
    return Math.floor(Number(b.block.header.timestamp) / 1000);
  };

  await t.test('before configure, reading fails', async () => {
    await assert.rejects(readObservation(provider, FEED, KOIN, TKN), /not configured/);
  });

  const stranger = await chain.newAccount({ koin: '10', token: '0' });

  await t.test('only the contract key can configure it, once', async () => {
    await assert.rejects(call(stranger, 'configure', { token_a: KOIN, token_b: TKN }), /reverted|authority/i);
    await assert.rejects(call(owner, 'configure', { token_a: KOIN, token_b: KOIN }), /must differ/);
    await call(owner, 'configure', { token_a: KOIN, token_b: TKN });
    await assert.rejects(call(owner, 'configure', { token_a: TKN, token_b: KOIN }), /already configured/);
    const o = await readObservation(provider, FEED, TKN, KOIN); // either order
    assert.equal(o.token_a, KOIN);
    assert.equal(o.token_b, TKN);
    assert.equal(o.time_s, '0');
    const other = new Signer({ privateKey: randomBytes(32) }).getAddress();
    await assert.rejects(readObservation(provider, FEED, KOIN, other), /unknown pair/);
  });

  await t.test('every published test vector gives the same result in the WebAssembly', async () => {
    const feed = feedAs();
    for (const v of vectors.accumulate) {
      const { result } = await feed.functions.preview_accumulate({ observation: v.observation, now_s: v.now_s });
      assert.deepEqual(numbersOf(result ?? {}), numbersOf(v.expected), v.name);
    }
  });

  // Price history: 1 KOIN = 0.25 TKN, then 0.5 TKN, then 0.25 again.
  const steps = [[100n * E8, 25n * E8], [100n * E8, 50n * E8], [100n * E8, 25n * E8]];
  let expected = { price_a_hi: '0', price_a_lo: '0', price_b_hi: '0', price_b_lo: '0', time_s: '0', reserve_a: '0', reserve_b: '0' };

  await t.test('only the contract key can set reserves', async () => {
    await assert.rejects(call(stranger, 'set_reserves', { reserve_a: '1', reserve_b: '1' }), /reverted|authority/i);
  });

  await t.test('the totals on chain match the standard to the last digit', async () => {
    const start = await readObservation(provider, FEED, KOIN, TKN);
    let afterFirst = null, jsAfterFirst = null;
    for (const [ra, rb] of steps) {
      const { blockNumber } = await call(owner, 'set_reserves', { reserve_a: ra.toString(), reserve_b: rb.toString() });
      expected = { ...accumulate(expected, await blockTimeS(blockNumber)), reserve_a: ra.toString(), reserve_b: rb.toString() };
      if (!afterFirst) {
        afterFirst = await readObservation(provider, FEED, KOIN, TKN);
        jsAfterFirst = accumulate(expected, afterFirst.time_s);
        assert.deepEqual(numbersOf(afterFirst), numbersOf(jsAfterFirst));
      }
      await sleep(2500); // the next change lands a few seconds later
    }
    assert.equal(start.time_s, '0');
    // three different prices, each held for some seconds, so the totals are really tested
    assert.ok(BigInt(expected.price_a_lo) + BigInt(expected.price_a_hi) > 0n);
    const now = await readObservation(provider, FEED, KOIN, TKN);
    assert.deepEqual(numbersOf(now), numbersOf(accumulate(expected, now.time_s)));
    assert.equal(now.reserve_b, (25n * E8).toString());
    // The average across the three prices, from two on-chain readings, lies strictly between them and matches the
    // average the standard's math gives for the same times.
    const across = twapQ64(afterFirst, now, { minWindowS: 1 });
    assert.ok(across.a > spotQ64(100n * E8, 25n * E8) && across.a < spotQ64(100n * E8, 50n * E8), q64ToDecimal(across.a));
    const js = twapQ64({ ...jsAfterFirst, token_a: KOIN, token_b: TKN }, { ...accumulate(expected, now.time_s), token_a: KOIN, token_b: TKN }, { minWindowS: 1 });
    assert.equal(across.a, js.a);
    assert.equal(across.b, js.b);
  });

  await t.test('measureTwap reads a real average', async () => {
    const r = await measureTwap(provider, FEED, KOIN, TKN, { windowS: 5, pollMs: 500 });
    assert.ok(r.seconds >= 5);
    assert.equal(r.a, (25n * E8 << 64n) / (100n * E8)); // reserves did not change during the window
    assert.equal(q64ToDecimal(r.a), '0.25000000');
    assert.equal(q64ToDecimal(r.b), '4.00000000');
    // a reading from before the feed started can't be used
    const first = { ...expected, time_s: '0' };
    assert.throws(() => twapQ64(first, r.end), /not started/);
    assert.ok(r.a > 0n && r.a < Q64);
  });

  await t.test('the web page: demo mode and a live check against this chain', async (tt) => {
    let chromium;
    try {
      ({ chromium } = await import('playwright'));
    } catch {
      tt.skip('playwright is not installed');
      return;
    }
    buildSite();
    const server = createSiteServer(SITE);
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    const browser = await chromium.launch();
    tt.after(async () => {
      await browser.close();
      server.close();
    });
    const base = `http://127.0.0.1:${server.address().port}`;
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(`${base}/twap-price/`);

    await page.click('#demo-calm');
    await page.click('#demo-dump');
    assert.match(await page.textContent('#demo-gap'), /spot is -5\d\.\d% from the average/);
    await page.click('#demo-buyback');
    assert.match(await page.textContent('#demo-note'), /Bought back/);
    assert.equal(await page.locator('#demo-chart polyline').count(), 2);
    await page.click('#demo-story');
    assert.match(await page.textContent('#demo-note'), /moved spot -5\d\.\d% but the average only -0\.\d%/);

    await page.selectOption('#network', 'custom');
    await page.fill('#custom-url', chain.rpcUrl);
    await page.fill('#feed', FEED);
    await page.fill('#token-a', TKN); // reversed on purpose: the page uses the feed's own order
    await page.fill('#token-b', KOIN);
    await page.selectOption('#window', '60');
    await page.click('#measure');
    await page.waitForSelector('#live:not([hidden])', { timeout: 150_000 });
    assert.equal(await page.textContent('#live-spot'), '0.25000000');
    assert.equal(await page.textContent('#live-twap'), '0.25000000');
    assert.match(await page.textContent('#live-head'), new RegExp(`${KOIN} in ${TKN}`));
    assert.match(await page.textContent('#live-reserves'), new RegExp(`^100\\.00000000 of ${KOIN}, 25\\.00000000 of ${TKN}$`));
    assert.match(await page.textContent('#status'), /^Done\./);

    // A typed address that is not one is refused before any call.
    await page.fill('#feed', '<img src=x onerror=alert(1)>');
    await page.click('#measure');
    await page.waitForSelector('#status .bad');
    assert.match(await page.textContent('#status'), /not a Koinos address\. Nothing was sent\./);
    assert.equal(await page.locator('#status img').count(), 0);
    assert.deepEqual(errors, []);
  });
});
