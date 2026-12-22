// The reference price feed contract on a real local chain in Docker, then the website in a real browser.
// Never touches mainnet. Not part of "npm test". Run it with:  npm run test:twap-price  (needs Docker)
//
// Keys: the feed's key and the test accounts are made at random when the test runs, memory only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Contract, Signer, Transaction, utils } from 'koilib';
import { LocalChain, MAINNET_CHAIN_ID } from '../../local-chain/src/index.js';
import { TOKEN_WASM, TOKEN_WASM_SHA256 } from '../../local-chain/src/assets.js';
import { buildSite } from '../../../scripts/build-site.js';
import { createSiteServer } from '../../../scripts/serve.js';
import { OFFLINE } from '../../../site/assets/errors.js';
import {
  Q64, REFERENCE_FEED_ABI, accumulate, spotQ64, measureTwap, priceOf, q64ToDecimal, readAfpObservation, readObservation, twapQ64,
} from '../src/index.js';

const PROJECT = 'koinos-tools-twap-test';
const RPC_PORT = 8340;
const SITE = fileURLToPath(new URL('../../../site/', import.meta.url));
const WASM = new URL('../contract/build/price-feed.wasm', import.meta.url);
const vectors = JSON.parse(readFileSync(new URL('../../../standards/twap-price/vectors.json', import.meta.url), 'utf8'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const E8 = 10n ** 8n;
const NUMBERS = ['price_a_hi', 'price_a_lo', 'price_b_hi', 'price_b_lo', 'time_s', 'reserve_a', 'reserve_b'];
// A Few Pools' pool contract, used with its owner's permission (2026-12-05) as a test fixture only, the same way
// tools/swap-quote/e2e does: DOWNLOADED while the test runs, at a pinned commit, checked against a SHA-256
// fingerprint, kept in a git-ignored cache, never copied into this repo (it stays all rights reserved).
const AFP_COMMIT = '2b9d1c6e88803aaf8133d4fa6c0a4e91c883412e';
const AFP_FILES = {
  wasm: { path: 'contracts/pool/build/release/pool.wasm', sha256: '5ed4148ee5969bc1c0ecf4b1d7c2a99c09329a248e8798182e94ee815f7a0460' },
  abi: { path: 'contracts/pool/build/pool-abi.json', sha256: '2c0a24c1ad6c26ba278900611ede842c675e614c38c4952e04cebbd113e726f7' },
};
const CACHE = fileURLToPath(new URL('../e2e-cache/', import.meta.url));
async function pinnedDownload({ path, sha256 }) {
  mkdirSync(CACHE, { recursive: true });
  const file = join(CACHE, `${sha256}-${path.split('/').pop()}`);
  if (!existsSync(file)) {
    const res = await fetch(`https://raw.githubusercontent.com/bawcejawn/A-Few-Pools/${AFP_COMMIT}/${path}`);
    if (!res.ok) throw new Error(`could not download ${path}: HTTP ${res.status}`);
    writeFileSync(file, Buffer.from(await res.arrayBuffer()));
  }
  const bytes = readFileSync(file);
  const got = createHash('sha256').update(bytes).digest('hex');
  if (got !== sha256) {
    rmSync(file, { force: true });
    throw new Error(`${path} does not match its pinned fingerprint (got ${got})`);
  }
  return bytes;
}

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

  // A real A Few Pools pool contract on this chain: TKN against a second Koinos Box token, T3.
  const afpWasm = await pinnedDownload(AFP_FILES.wasm);
  const afpAbi = JSON.parse((await pinnedDownload(AFP_FILES.abi)).toString('utf8'));
  const tokenWasm = readFileSync(TOKEN_WASM);
  assert.equal(createHash('sha256').update(tokenWasm).digest('hex'), TOKEN_WASM_SHA256);
  const t3 = await chain.deployToken(tokenWasm);
  const T3 = t3.getId();
  const poolKey = new Signer({ privateKey: randomBytes(32), provider });
  const POOL = poolKey.getAddress();
  const poolOwner = await chain.newAccount({ koin: '1000', token: '0' });
  const lp = await chain.newAccount({ koin: '1000', token: '1000' });
  const { operation: mintT3 } = await t3.functions.mint({ to: lp.getAddress(), value: (1000n * E8).toString() }, { onlyOperation: true });
  await chain.send([mintT3], [t3.signer, chain.genesis]);
  const afp = new Contract({ id: POOL, abi: afpAbi, provider, signer: poolKey, bytecode: afpWasm });
  const { operation: upload } = await afp.deploy({ abi: JSON.stringify(afpAbi), onlyOperation: true });
  await chain.send([upload], [poolKey, chain.genesis]);
  const { operation: init } = await afp.functions.initialize({ owner: poolOwner.getAddress() }, { onlyOperation: true });
  await chain.send([init], [poolKey, chain.genesis]);
  const poolAs = (signer) => new Contract({ id: POOL, abi: afpAbi, provider, signer }).functions;
  const tokenAs = (token, signer) => new Contract({ id: token, abi: utils.tokenAbi, provider, signer }).functions;
  const send = async (who, ops) => {
    who.provider = provider;
    const tx = new Transaction({ signer: who, provider, options: { rcLimit: '2000000000' } });
    for (const [fn, args] of ops) await tx.pushOperation(fn, args);
    const receipt = await tx.send();
    if (receipt?.reverted) throw new Error(`reverted: ${(receipt.logs || []).join('; ')}`);
    await tx.wait('byBlock', 60_000);
  };
  await send(poolOwner, [[poolAs(poolOwner).create_pool, { token_a: TKN, token_b: T3, fee_bps: 30 }]]);
  await send(lp, [
    [tokenAs(TKN, lp).approve, { owner: lp.getAddress(), spender: POOL, value: (200n * E8).toString() }],
    [tokenAs(T3, lp).approve, { owner: lp.getAddress(), spender: POOL, value: (800n * E8).toString() }],
    [poolAs(lp).add_liquidity, { from: lp.getAddress(), token_a: TKN, token_b: T3, amount_a: (200n * E8).toString(), amount_b: (800n * E8).toString(), min_shares: '1' }],
  ]);

  await t.test('a real A Few Pools pool reads as the standard (get_oracle + get_pool)', async () => {
    await sleep(2500);
    // a small trade, so the totals have moved since the deposit
    await send(lp, [
      [tokenAs(TKN, lp).approve, { owner: lp.getAddress(), spender: POOL, value: E8.toString() }],
      [poolAs(lp).swap, { from: lp.getAddress(), token_in: TKN, token_out: T3, amount_in: E8.toString(), min_out: '1', receiver: lp.getAddress() }],
    ]);
    const o = await readAfpObservation(provider, POOL, T3, TKN);
    const { result: pool } = await poolAs().get_pool({ token_a: TKN, token_b: T3 });
    const { result: oracle } = await poolAs().get_oracle({ token_a: TKN, token_b: T3 });
    assert.deepEqual([o.token_a, o.token_b], [pool.token_a, pool.token_b]);
    assert.ok(BigInt(o.time_s) > 0n);
    assert.ok(BigInt(o.price_a_hi) * Q64 + BigInt(o.price_a_lo) > 0n, 'the totals moved');
    assert.ok(BigInt(oracle.time_s) >= BigInt(o.time_s));
    // reserves did not change during the window, so the average is exactly today's pool price
    const r = await measureTwap(provider, POOL, TKN, T3, { windowS: 5, kind: 'a-few-pools' });
    const p = priceOf(r, TKN);
    assert.equal(p.average, p.spot);
    const want = Number(p.quoteReserve) / Number(p.baseReserve);
    assert.ok(Math.abs(Number(q64ToDecimal(p.average, 8, 8, 8)) - want) < 1e-7);
    assert.ok(want > 3.9 && want < 4, `about 4 T3 per TKN after a small sell, got ${want}`);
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
    await page.waitForFunction(() => document.querySelectorAll('#token-a-tokens option').length > 3 && document.querySelectorAll('#token-b-tokens option').length > 3);

    assert.match(await page.textContent('#demo-note'), /^In the story, a 12-second push moved the price/, 'the whole attack is already on the chart');
    await page.click('#demo-steps > summary');
    await page.click('#demo-reset');
    assert.equal(await page.textContent('#demo-clock'), '0 min 0 s');
    await page.click('#demo-dump');
    for (let i = 0; i < 10; i++) await page.click('#demo-wait');
    await page.click('#demo-buyback');
    assert.match(await page.textContent('#demo-note'), /for 10 minutes moved the average -1\d\.\d%/);
    await page.click('#demo-reset');
    await page.click('#demo-calm');
    await page.click('#demo-dump');
    assert.match(await page.textContent('#demo-gap'), /right now is -5\d\.\d% from the average/);
    await page.click('#demo-wait');
    await page.click('#demo-buyback');
    assert.match(await page.textContent('#demo-note'), /Bought back\..*the average only moved -[123]\.\d%/);
    assert.equal(await page.locator('#demo-chart polyline').count(), 2);
    await page.click('#demo-story');
    assert.match(await page.textContent('#demo-note'), /moved the price right now -5\d\.\d%, but the average only -0\.\d%/);

    // The pool list is filled in, with A Few Pools' KOIN/vUSDT first; typing is only under "advanced".
    const options = await page.locator('#source option').allTextContents();
    assert.equal(options[0], 'KOIN priced in vUSDT (A Few Pools)');
    assert.equal(options.at(-1), 'Another price feed (advanced)…');
    assert.equal(await page.inputValue('#source'), 'afp-koin-vusdt');
    assert.equal(await page.locator('#advanced').evaluate((d) => d.open), false);
    await page.selectOption('#source', 'other');
    assert.equal(await page.locator('#advanced').evaluate((d) => d.open), true);
    // typing under "advanced" also switches the list away from a known pool
    await page.selectOption('#source', 'afp-koin-vusdt');
    // No node answers: the same plain sentence as every page, not the browser's own words.
    await page.route(/api\.koinos/, (route) => route.abort('internetdisconnected'));
    await page.click('#measure');
    await page.waitForFunction((words) => document.querySelector('#status').textContent === words, OFFLINE, { timeout: 150_000 });
    assert.equal(await page.isEnabled('#measure'), true);
    await page.unroute(/api\.koinos/);
    await page.fill('#feed', FEED);
    assert.equal(await page.inputValue('#source'), 'other');

    // The reference feed (standard), asked the other way round: TKN priced in KOIN = 4.
    await page.selectOption('#network', 'custom');
    await page.fill('#custom-url', chain.rpcUrl);
    await page.selectOption('#kind', 'standard');
    await page.fill('#feed', FEED);
    await page.fill('#token-a', TKN);
    await page.fill('#token-b', KOIN);
    await page.selectOption('#window', '60');
    await page.click('#measure');
    await page.waitForSelector('#live:not([hidden])', { timeout: 150_000 });
    const short = (a) => `${a.slice(0, 5)}…${a.slice(-4)}`;
    assert.match(await page.textContent('#live-head'), new RegExp(`^Price of 1 TKN \\(${short(TKN)}\\)$`));
    assert.match(await page.textContent('#live-spot'), new RegExp(`^4\\.00000 \\w+ \\(${short(KOIN)}\\)$`));
    assert.equal(await page.textContent('#live-twap'), await page.textContent('#live-spot'));
    assert.match(await page.textContent('#live-reserves'), /^25\.0000 TKN \(.+\) and 100\.0000 \w+ \(.+\)$/);
    assert.match(await page.textContent('#status'), /^Done\./);

    // The A Few Pools pool on this chain, through the same form.
    await page.selectOption('#kind', 'a-few-pools');
    await page.fill('#feed', POOL);
    await page.fill('#token-a', TKN);
    await page.fill('#token-b', T3);
    await page.click('#measure');
    assert.equal(await page.locator('#live').isHidden(), true); // cleared at once, filled again when done
    await page.waitForSelector('#live:not([hidden])', { timeout: 150_000 });
    assert.match(await page.textContent('#live-twap'), /^3\.9\d{4} /);
    assert.equal(await page.textContent('#live-twap'), await page.textContent('#live-spot'));

    // A typed address that is not one is refused before any call.
    await page.fill('#feed', '<img src=x onerror=alert(1)>');
    await page.click('#measure');
    await page.waitForSelector('#status .bad');
    assert.match(await page.textContent('#status'), /contract address is not a Koinos address\. Nothing was sent\./);
    assert.equal(await page.locator('#status img').count(), 0);
    assert.deepEqual(errors, []);
  });
});
