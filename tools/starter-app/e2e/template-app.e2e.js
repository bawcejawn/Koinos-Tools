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
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';
import { Contract, Provider, Signer, Transaction, utils } from 'koilib';
import { LocalChain, MAINNET_CHAIN_ID } from '../../local-chain/src/index.js';
import { createFaucet } from '../../local-chain/src/faucet.js';
import { MANA, buildOwnerOperation, buildSetupOperations } from '../../mana-sponsor/src/sponsor.js';
import { TimeoutProvider } from '../../koilib-fixes/src/index.js';
import { buildSite } from '../../../scripts/build-site.js';
import { createSiteServer } from '../../../scripts/serve.js';
import { createAppServer } from '../template/serve.js';
import { startPractice } from '../template/practice.js';
import { deploy } from '../template/contract/deploy.js';
import { ABI } from '../template/guestbook-abi.js';
import { readMessages } from '../template/guestbook.js';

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

  const configWith = (station) => `export const CONFIG = Object.freeze({
  name: 'Test app', node: 'https://api.koinos.io', maxManaKoin: '1', manaStation: '${station}', usualManaKoin: '0.5',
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
  async function openApp({ refuse = false, tamper = false, noPreview = false, wallet = alice, station = '', dropAnswer = false } = {}) {
    const page = await browser.newPage();
    const problems = [];
    page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
    page.on('request', (r) => {
      const u = new URL(r.url());
      if (!['127.0.0.1', 'api.koinos.io', 'koinos-tools.pages.dev'].includes(u.hostname)) problems.push(`other site: ${r.url()}`);
    });
    await page.route(`${appBase}config.js`, (route) => route.fulfill({ status: 200, contentType: 'text/javascript', body: configWith(station) }));
    await page.route(`${PAGES}**`, async (route) => {
      if (noPreview) return route.abort();
      const res = await route.fetch({ url: route.request().url().replace(PAGES, siteBase) });
      await route.fulfill({ response: res, headers: { ...res.headers(), 'access-control-allow-origin': '*' } });
    });
    await page.route(`${NODE}**`, async (route) => {
      if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
      const { method } = JSON.parse(route.request().postData() ?? '{}');
      nodeCalls.push(method);
      const res = await route.fetch({ url: chain.rpcUrl });
      if (dropAnswer && method === 'chain.submit_transaction') return route.abort(); // sent, but the answer is lost
      // The page may close while a read is on its way: nobody waits for that answer.
      await route.fulfill({ response: res, headers: { ...res.headers(), ...CORS } }).catch((e) => { if (!page.isClosed() && !/disposed|closed/.test(e.message)) throw e; });
    });
    await page.exposeFunction('walletSign', async (json) => {
      walletCalls += 1;
      if (refuse) throw new Error('User rejected the request');
      const signed = await wallet.signTransaction(JSON.parse(json));
      // A wallet that hands back another transaction than the one shown (another id).
      if (tamper) signed.id = `${signed.id.slice(0, -2)}${signed.id.endsWith('00') ? '11' : '00'}`;
      return JSON.stringify(signed);
    });
    // A stand-in Kondor. kondor-js sets window.kondor when it loads; the setter keeps this one in place.
    await page.addInitScript((address) => {
      const kondor = {
        async getAccounts() { return [{ address, name: 'Test' }]; },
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
    }, wallet.getAddress());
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
  const status = async (page, re) => {
    try {
      await page.waitForFunction((src) => new RegExp(src).test(document.querySelector('#send-status').textContent), re.source, { timeout: 45_000 });
    } catch {
      throw new Error(`waited for ${re}, the page says: ${await page.textContent('#send-status')}`);
    }
  };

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

  // ---------- a Mana Station pays ----------
  await t.test('a Mana Station pays when it agrees; when it says no, the person\'s own Mana is used', async () => {
    // The station contract as it runs on mainnet since 2026-12-19 (/3), kept as a test file by the Mana Station's own tests.
    const wasm = readFileSync(new URL('../../mana-sponsor/e2e/fixtures/mana-sponsor-v3.wasm', import.meta.url));
    const [stationKey, owner] = [await chain.newAccount({ koin: '500' }), await chain.newAccount({ koin: '50' })];
    const S = stationKey.getAddress();
    const send = async (signer, operations, rcLimit = '500000000') => {
      signer.provider = provider;
      const tx = new Transaction({ signer, provider, options: { rcLimit } });
      for (const op of operations) await tx.pushOperation(op);
      const receipt = await tx.send();
      assert.ok(!receipt.reverted, (receipt.logs ?? []).join());
      await tx.wait('byBlock', 60_000);
    };
    const rules = { max_rc: 5n * MANA, free_day_cap: 50n * MANA, keep_mana: 50n * MANA, sell_cap: 20n * MANA, big_cap: 300n * MANA, min_plan_mana: MANA, gift_day_cap: 10n * MANA };
    await send(stationKey, await buildSetupOperations({ wallet: S, bytecode: wasm, settings: { koin: info.koin.address, owner: owner.getAddress(), rules } }), '20000000000'); // not all of its Mana: the station must have some left to pay with

    const carol = await chain.newAccount({ koin: '10', token: '0' });
    const C = carol.getAddress();
    const D = new Signer({ privateKey: randomBytes(32) }).getAddress();
    const press = async (page) => {
      await page.fill('#to', D);
      await page.fill('#amount', '1');
      await page.click('#send');
      await page.waitForSelector('[data-preview=continue]:not([disabled])', { timeout: 60_000 });
      await page.click('[data-preview=continue]');
    };

    // Not on the station's list yet: carol pays herself, and is never stopped by it.
    let page = await openApp({ wallet: carol, station: S });
    await connect(page);
    await press(page);
    await status(page, /^Done: sent 1 [^,]*, transaction 0x[0-9a-f]+\)\.$/);
    assert.equal(await balance(D), '100000000');
    await page.close();

    await send(owner, [await buildOwnerOperation(S, 'set_sender', { sender: C, manaPerDay: 10n * MANA, allowTransfers: true })]);
    const sent = [];
    page = await openApp({ wallet: { getAddress: () => C, signTransaction: async (tx) => { sent.push(tx.header); return carol.signTransaction(tx); } }, station: S });
    await connect(page);
    await press(page);
    await status(page, /^Done: sent 1 .*Mana paid by a Mana Station\)\.$/);
    assert.equal(await balance(D), '200000000');
    assert.deepEqual([sent[0].payer, sent[0].payee, sent[0].rc_limit], [S, C, '200000000']);
    assert.deepEqual(page.problems, []);
    await page.close();
  });

  await t.test('the node\'s answer is lost after sending: "may have gone through", never "try again"', async () => {
    const page = await openApp({ dropAnswer: true });
    await connect(page);
    const E = new Signer({ privateKey: randomBytes(32) }).getAddress();
    await page.fill('#to', E);
    await page.fill('#amount', '1');
    await page.click('#send');
    await page.waitForSelector('[data-preview=continue]:not([disabled])', { timeout: 60_000 });
    await page.click('[data-preview=continue]');
    await status(page, /^This may have gone through \(transaction 0x[0-9a-f]+\).*Check your balance before you send again\.$/);
    for (let i = 0; i < 30 && await balance(E) === '0'; i += 1) await new Promise((r) => setTimeout(r, 1000));
    assert.equal(await balance(E), '100000000', 'it did go through');
    await page.close();
  });

  await t.test('practice mode: the same page on the test chain, with a practice wallet and test coins, no Kondor', async () => {
    const faucet = createFaucet(chain);
    await new Promise((r) => faucet.listen(0, '127.0.0.1', r));
    const place = join(runDir, 'practice.json');
    const { files, address } = await startPractice({ kit: `http://127.0.0.1:${faucet.address().port}`, root: TEMPLATE, Signer, place });
    const practice = createAppServer(TEMPLATE, ROOT, { files });
    await new Promise((r) => practice.listen(0, '127.0.0.1', r));
    try {
      const page = await browser.newPage();
      const problems = [];
      page.on('pageerror', (e) => problems.push(e.message));
      page.on('console', (m) => { if (m.type() === 'error') problems.push(m.text()); });
      page.on('request', (r) => { if (!/^(data:|blob:|http:\/\/127\.0\.0\.1:|https:\/\/koinos-tools\.pages\.dev\/)/.test(r.url())) problems.push(r.url()); });
      await page.route(`${PAGES}**`, async (route) => {
        const res = await route.fetch({ url: route.request().url().replace(PAGES, siteBase) });
        await route.fulfill({ response: res, headers: { ...res.headers(), 'access-control-allow-origin': '*' } });
      });
      await page.goto(`http://127.0.0.1:${practice.address().port}/`);
      await connect(page);
      assert.match(await page.textContent('#app-name'), /\(practice\)$/);
      assert.match(await page.textContent('#network'), /test chain/);
      assert.equal(await page.textContent('#koin-balance'), '100');
      assert.equal(await page.textContent('#extra-balance'), '100');
      const F = new Signer({ privateKey: randomBytes(32) }).getAddress();
      await page.fill('#to', F);
      await page.fill('#amount', '3');
      await page.click('#send');
      await page.waitForSelector('[data-preview=continue]:not([disabled])', { timeout: 60_000 });
      await page.click('[data-preview=continue]');
      await status(page, /^Done: sent 3 /);
      assert.equal(await balance(F), '300000000');
      assert.equal(await balance(address), '9700000000');
      assert.ok(await page.isHidden('#guestbook'), 'no contract yet');
      assert.ok(await page.isHidden('#swap-line'), 'test coins have nowhere to swap');

      // `npm run contract:deploy` while practice mode runs, then reload: the app talks to our own contract.
      const kit = `http://127.0.0.1:${faucet.address().port}`;
      const { address: G } = await deploy({ kit, koilib: { Contract, Provider, Signer }, place });
      await page.reload();
      await page.waitForSelector('#guestbook:not([hidden])');
      assert.ok(await page.isDisabled('#sign'), 'connect first');
      await connect(page);
      const say = '<b>hello</b> & hi';
      await page.fill('#message', say);
      await page.click('#sign');
      const frame = await frameOf(page);
      await frame.waitForSelector('#verdict:not([hidden])', { timeout: 60_000 });
      assert.match(await frame.textContent('#operations'), new RegExp(G));
      await page.waitForSelector('[data-preview=continue]:not([disabled])', { timeout: 60_000 });
      await page.click('[data-preview=continue]');
      await page.waitForFunction(() => /^Done: your message is in the guestbook/.test(document.querySelector('#guestbook-status').textContent), null, { timeout: 45_000 });
      await page.waitForSelector('#messages li');
      assert.ok((await page.textContent('#messages li')).startsWith(`${say} (${address.slice(0, 6)}…`), 'shown as text');
      assert.equal(await page.inputValue('#message'), '');

      // The contract's own rules, called directly.
      const book = new Contract({ id: G, abi: ABI, provider, signer: alice });
      const signAs = async (args) => {
        const { transaction, receipt } = await book.functions.sign(args, { rcLimit: '100000000' }); // not all of alice's Mana, or the next one has to wait
        await transaction.wait('byBlock', 60_000);
        return receipt;
      };
      await assert.rejects(signAs({ signer: address, message: 'not me' }), /authori/i, 'nobody signs for somebody else');
      await assert.rejects(signAs({ signer: A }), /message is empty/);
      await assert.rejects(signAs({ signer: A, message: 'x'.repeat(201) }), /too long/);
      await assert.rejects(signAs({ message: 'x' }), /signer must be/);
      const { events } = await signAs({ signer: A, message: 'é'.repeat(200) });
      assert.deepEqual([events[0].name, events[0].source, events[0].impacted], ['guestbook.entry', G, [A]]);
      assert.equal((await book.decodeEvent(events[0])).args.signer, A);
      const all = await readMessages(book, 10);
      assert.deepEqual(all.map((m) => [m.signer, m.message]), [[A, 'é'.repeat(200)], [address, say]], 'newest first');
      assert.ok(Math.abs(all[0].time - Date.now()) < 10 * 60_000);
      assert.equal((await readMessages(book, 1)).length, 1);
      for (let i = 0; i < 20; i += 1) await signAs({ signer: A, message: `m${i}` });
      assert.equal((await readMessages(book, 1000)).length, 20, 'a read never returns everything');
      assert.deepEqual(problems, []);
      await page.close();

      // README: "You don't need the KOIN card? Delete its section": the rest keeps working.
      const html = files['index.html']();
      const cut = html.replace(/<section class="card" aria-labelledby="send-title">[\s\S]*?<\/section>/, '');
      assert.notEqual(cut, html);
      const slim = createAppServer(TEMPLATE, ROOT, { files: { ...files, 'index.html': () => cut } });
      await new Promise((r) => slim.listen(0, '127.0.0.1', r));
      try {
        const p = await browser.newPage();
        const errors = [];
        p.on('pageerror', (e) => errors.push(e.message));
        await p.route(`${PAGES}**`, async (route) => {
          const res = await route.fetch({ url: route.request().url().replace(PAGES, siteBase) });
          await route.fulfill({ response: res, headers: { ...res.headers(), 'access-control-allow-origin': '*' } });
        });
        await p.goto(`http://127.0.0.1:${slim.address().port}/`);
        await connect(p);
        await p.waitForSelector('#sign:not([disabled])');
        await p.fill('#message', 'slim');
        await p.click('#sign');
        await p.waitForSelector('[data-preview=continue]:not([disabled])', { timeout: 60_000 });
        await p.click('[data-preview=continue]');
        await p.waitForFunction(() => document.querySelector('#guestbook-status').textContent.startsWith('Done'), null, { timeout: 45_000 });
        assert.deepEqual(errors, []);
        await p.close();
      } finally {
        slim.close();
      }

      // --no-koin: a person with nothing is told why, not left with a riddle.
      const none = await startPractice({ kit, root: TEMPLATE, Signer, place, koin: '0' });
      const poor = createAppServer(TEMPLATE, ROOT, { files: none.files });
      await new Promise((r) => poor.listen(0, '127.0.0.1', r));
      try {
        const p = await browser.newPage();
        await p.route(`${PAGES}**`, async (route) => {
          const res = await route.fetch({ url: route.request().url().replace(PAGES, siteBase) });
          await route.fulfill({ response: res, headers: { ...res.headers(), 'access-control-allow-origin': '*' } });
        });
        await p.goto(`http://127.0.0.1:${poor.address().port}/`);
        await connect(p);
        assert.equal(await p.textContent('#koin-balance'), '0');
        await p.fill('#message', 'hi');
        await p.click('#sign');
        await p.waitForFunction(() => /no Mana right now/.test(document.querySelector('#guestbook-status').textContent), null, { timeout: 30_000 });
        await p.close();
      } finally {
        poor.close();
      }
    } finally {
      practice.close();
      faucet.close();
    }
  });

  await t.test('the app only reads, apart from one submit per send', () => {
    const allowed = new Set(['chain.get_chain_id', 'chain.get_account_rc', 'chain.get_account_nonce', 'chain.read_contract', 'chain.get_head_info',
      'block_store.get_blocks_by_height', 'chain.submit_transaction', 'mempool.get_pending_nonce']);
    for (const m of nodeCalls) assert.ok(allowed.has(m), m);
    assert.equal(nodeCalls.filter((m) => m === 'chain.submit_transaction').length, 4); // the sends above that were confirmed
  });
});
