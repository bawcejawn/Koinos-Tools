// The starter app (the template a builder copies), end to end on a local Koinos test chain in Docker.
// The app's files are served exactly as `npm start` serves them. Its node (api.koinos.io) is pointed at the
// local chain and the preview box (koinos-tools.pages.dev) at this repo's site, both inside the browser; its
// config.js is swapped for one with the local chain's KOIN and test token. Never touches mainnet.
// Run it with:  npm run test:starter-app-chain  (needs Docker and Playwright's Chromium)
//
// Keys: the test account comes from the local chain kit, made at random when the test runs, memory only,
// and stays in Node: the page's stand-in Kondor hands each transaction to Node to sign.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';
import { Contract, Signer, utils } from 'koilib';
import { LocalChain, MAINNET_CHAIN_ID } from '../../local-chain/src/index.js';
import { TimeoutProvider } from '../../koilib-fixes/src/index.js';
import { buildSite } from '../../../scripts/build-site.js';
import { createSiteServer } from '../../../scripts/serve.js';
import { createAppServer } from '../template/serve.js';

const PROJECT = 'koinos-tools-starter-app-test';
const RPC_PORT = 8660;
const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const TEMPLATE = fileURLToPath(new URL('../template/', import.meta.url));
const PAGES = 'https://koinos-tools.pages.dev/';
const NODE = 'https://api.koinos.io/';
const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': 'POST, GET, OPTIONS' };

test('starter app on a local chain: connect, balances, send with the preview, cancel, refusals', { timeout: 25 * 60_000 }, async (t) => {
  let chromium;
  try {
    ({ chromium } = await import('playwright'));
  } catch {
    t.skip('playwright is not installed');
    return;
  }
  const runDir = mkdtempSync(join(tmpdir(), 'starter-app-test-'));
  const chain = new LocalChain({ runDir, project: PROJECT, rpcPort: RPC_PORT, log: (m) => t.diagnostic(m) });
  t.after(async () => {
    await chain.stop().catch(() => {});
    rmSync(runDir, { recursive: true, force: true });
  });
  const info = await chain.start();
  assert.notEqual(info.chainId, MAINNET_CHAIN_ID);
  const provider = new TimeoutProvider(chain.rpcUrl, { readMs: 5000 });
  const alice = await chain.newAccount({ koin: '100', token: '50' });
  alice.provider = provider;
  const A = alice.getAddress();
  const B = new Signer({ privateKey: randomBytes(32) }).getAddress();
  const koin = new Contract({ id: info.koin.address, abi: utils.tokenAbi, provider });
  const balance = async (owner) => (await koin.functions.balanceOf({ owner })).result?.value ?? '0';

  const config = `export const CONFIG = Object.freeze({
  name: 'Test app', node: 'https://api.koinos.io', maxManaKoin: '1',
  koin: Object.freeze(${JSON.stringify({ symbol: info.koin.symbol, address: info.koin.address, decimals: info.koin.decimals })}),
  extra: Object.freeze(${JSON.stringify({ symbol: info.testToken.symbol, address: info.testToken.address, decimals: info.testToken.decimals })}),
});`;

  buildSite();
  const site = createSiteServer(join(ROOT, 'site'));
  await new Promise((r) => site.listen(0, '127.0.0.1', r));
  const siteBase = `http://127.0.0.1:${site.address().port}/`;
  const app = createAppServer(TEMPLATE, ROOT);
  await new Promise((r) => app.listen(0, '127.0.0.1', r));
  const appBase = `http://127.0.0.1:${app.address().port}/`;
  const browser = await chromium.launch();
  t.after(async () => {
    await browser.close();
    site.close();
    app.close();
  });

  let walletCalls = 0;
  const nodeCalls = [];
  async function openApp({ refuse = false, tamper = false, noPreview = false } = {}) {
    const page = await browser.newPage();
    const problems = [];
    page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
    page.on('request', (r) => {
      const u = new URL(r.url());
      if (!['127.0.0.1', 'api.koinos.io', 'koinos-tools.pages.dev'].includes(u.hostname)) problems.push(`other site: ${r.url()}`);
    });
    await page.route(`${appBase}config.js`, (route) => route.fulfill({ status: 200, contentType: 'text/javascript', body: config }));
    await page.route(`${PAGES}**`, async (route) => {
      if (noPreview) return route.abort();
      const res = await route.fetch({ url: route.request().url().replace(PAGES, siteBase) });
      await route.fulfill({ response: res, headers: { ...res.headers(), 'access-control-allow-origin': '*' } });
    });
    await page.route(`${NODE}**`, async (route) => {
      if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
      nodeCalls.push(JSON.parse(route.request().postData() ?? '{}').method);
      const res = await route.fetch({ url: chain.rpcUrl });
      await route.fulfill({ response: res, headers: { ...res.headers(), ...CORS } });
    });
    await page.exposeFunction('walletSign', async (json) => {
      walletCalls += 1;
      if (refuse) throw new Error('User rejected the request');
      const signed = await alice.signTransaction(JSON.parse(json));
      // A wallet that hands back another transaction than the one shown (another id).
      if (tamper) signed.id = `${signed.id.slice(0, -2)}${signed.id.endsWith('00') ? '11' : '00'}`;
      return JSON.stringify(signed);
    });
    // A stand-in Kondor. kondor-js sets window.kondor when it loads; the setter keeps this one in place.
    await page.addInitScript((address) => {
      const kondor = {
        async getAccounts() { return [{ address, name: 'Alice' }]; },
        getSigner(a) {
          return {
            getAddress: () => a,
            async signTransaction(tx, abis) {
              if (!abis || !Object.keys(abis).length) throw new Error('no ABI for the wallet');
              return JSON.parse(await window.walletSign(JSON.stringify(tx)));
            },
          };
        },
      };
      Object.defineProperty(window, 'kondor', { get: () => kondor, set: () => {}, configurable: false });
    }, A);
    await page.goto(appBase);
    page.problems = problems;
    return page;
  }
  const frameOf = async (page) => {
    for (let i = 0; i < 150; i += 1) {
      const f = page.frames().find((fr) => fr.url().includes('/sign-preview/v2/frame.html'));
      if (f) return f;
      await page.waitForTimeout(100);
    }
    throw new Error('no preview frame');
  };
  const connect = async (page) => {
    await page.click('#wallet button.kit-connect');
    await page.waitForSelector('#balances:not([hidden])');
  };
  const status = (page, re) => page.waitForFunction((src) => new RegExp(src).test(document.querySelector('#send-status').textContent), re.source, { timeout: 90_000 });

  await t.test('connect: balances and Mana from the chain; the network is named', async () => {
    const page = await openApp();
    await page.waitForFunction(() => document.querySelector('#network').textContent.length > 0);
    assert.match(await page.textContent('#network'), /test chain \(not real coins\)/);
    assert.ok(await page.isDisabled('#send'));
    await connect(page);
    assert.equal(await page.textContent('#koin-balance'), '100');
    assert.equal(await page.textContent('#extra-balance'), '50');
    assert.equal(await page.textContent('#extra-symbol'), info.testToken.symbol);
    assert.ok(Number(await page.textContent('#mana')) > 0);
    assert.equal(await page.textContent('#app-name'), 'Test app');
    assert.deepEqual(page.problems, []);
    await page.close();
  });

  await t.test('send: the preview explains it, Continue, Kondor signs, the coins arrive', async () => {
    const page = await openApp();
    await connect(page);
    await page.fill('#to', B);
    await page.fill('#amount', '2.5');
    await page.click('#send');
    const frame = await frameOf(page);
    await frame.waitForSelector('#verdict:not([hidden])', { timeout: 60_000 });
    // The template reads no node for the box (data-node unset), so on a test chain the box names the contract it cannot
    // read; on mainnet it says "Send 2.5 KOIN ..." (the sign preview's own tests check that).
    assert.match(await frame.textContent('#operations'), new RegExp(info.koin.address));
    assert.equal(walletCalls, 0, 'the wallet waits for the box');
    await page.waitForSelector('[data-preview=continue]:not([disabled])', { timeout: 60_000 });
    await page.click('[data-preview=continue]');
    await status(page, /^Done: sent 2\.5 /);
    assert.equal(walletCalls, 1);
    assert.equal(await balance(B), '250000000');
    assert.equal(await page.inputValue('#amount'), '');
    await page.waitForFunction(() => document.querySelector('#koin-balance').textContent.startsWith('97.5'));
    assert.deepEqual(page.problems, []);
    await page.close();
  });

  await t.test('Cancel in the preview: nothing is signed or sent', async () => {
    const page = await openApp();
    await connect(page);
    const before = walletCalls;
    await page.fill('#to', B);
    await page.fill('#amount', '1');
    await page.click('#send');
    const frame = await frameOf(page);
    await frame.waitForSelector('#verdict:not([hidden])', { timeout: 60_000 });
    await page.click('[data-preview=cancel]');
    await status(page, /^Cancelled\. Nothing was signed or sent\.$/);
    assert.equal(walletCalls, before);
    assert.equal(await balance(B), '250000000');
    assert.ok(await page.isEnabled('#send'), 'Send works again');
    await page.close();
  });

  await t.test('the wallet says no: a plain line, nothing sent', async () => {
    const page = await openApp({ refuse: true });
    await connect(page);
    await page.fill('#to', B);
    await page.fill('#amount', '1');
    await page.click('#send');
    const frame = await frameOf(page);
    await page.waitForSelector('[data-preview=continue]:not([disabled])', { timeout: 60_000 });
    await page.click('[data-preview=continue]');
    await status(page, /wallet said no/);
    assert.equal(await balance(B), '250000000');
    await page.close();
  });

  await t.test('a wallet that signs something else: caught, nothing sent', async () => {
    const page = await openApp({ tamper: true });
    await connect(page);
    const sends = nodeCalls.filter((m) => m === 'chain.submit_transaction').length;
    await page.fill('#to', B);
    await page.fill('#amount', '1');
    await page.click('#send');
    const frame = await frameOf(page);
    await page.waitForSelector('[data-preview=continue]:not([disabled])', { timeout: 60_000 });
    await page.click('[data-preview=continue]');
    await status(page, /^The wallet changed the transaction or did not sign it\. Nothing was sent\.$/);
    assert.equal(nodeCalls.filter((m) => m === 'chain.submit_transaction').length, sends);
    assert.equal(await balance(B), '250000000');
    await page.close();
  });

  await t.test('the preview box cannot load: the app does not send', async () => {
    const page = await openApp({ noPreview: true });
    await connect(page);
    const before = walletCalls;
    await page.fill('#to', B);
    await page.fill('#amount', '1');
    await page.click('#send');
    await status(page, /preview box did not load, so nothing was sent/);
    assert.equal(walletCalls, before);
    await page.close();
  });

  await t.test('typos and too-big amounts are stopped before any box or wallet', async () => {
    const page = await openApp();
    await connect(page);
    const before = walletCalls;
    const sends = nodeCalls.filter((m) => m === 'chain.submit_transaction').length;
    await page.fill('#to', `${B.slice(0, -1)}${B.endsWith('J') ? 'K' : 'J'}`);
    await page.fill('#amount', '1');
    await page.click('#send');
    await status(page, /typo/);
    await page.fill('#to', B);
    await page.fill('#amount', '1000');
    await page.click('#send');
    await status(page, /^You have 97\.5 /);
    await page.fill('#amount', '1,5');
    await page.click('#send');
    await status(page, /no commas/);
    assert.equal(await page.$('[data-koinos-tx-preview]'), null, 'no box opened');
    assert.equal(walletCalls, before);
    assert.equal(nodeCalls.filter((m) => m === 'chain.submit_transaction').length, sends);
    await page.close();
  });

  await t.test('the app only reads, apart from one submit per send', () => {
    const allowed = new Set(['chain.get_chain_id', 'chain.get_account_rc', 'chain.get_account_nonce', 'chain.read_contract', 'chain.get_head_info',
      'block_store.get_blocks_by_height', 'chain.submit_transaction', 'mempool.get_pending_nonce']);
    for (const m of nodeCalls) assert.ok(allowed.has(m), m);
    assert.equal(nodeCalls.filter((m) => m === 'chain.submit_transaction').length, 1);
  });
});
