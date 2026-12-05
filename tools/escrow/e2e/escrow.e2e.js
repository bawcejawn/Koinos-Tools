// The escrow on a real local chain in Docker: deployed and used through the same code the web page uses
// (deploy, make, take, cancel), every refusal the contract promises, and proof that the deploy key can't
// touch the escrow's tokens or code. Never touches mainnet. Not part of "npm test". Run it with:
//   npm run test:escrow   (needs Docker; builds the contract first)
//
// Keys: every account is made at random when the test runs, memory only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Contract, Transaction, utils } from 'koilib';
import { LocalChain, MAINNET_CHAIN_ID } from '../../local-chain/src/index.js';
import { buildSite } from '../../../scripts/build-site.js';
import { createSiteServer } from '../../../scripts/serve.js';
import { ESCROW_ABI } from '../src/abi.js';
import {
  TEMPLATE_SHA256, TOKEN_APPROVE_ABI, buildDeployOperations, deployEscrow, describeDeal, listAccountDeals, listDeals, readDeal, readEscrow,
  readTokenMeta, sendEscrowAction,
} from '../src/escrow.js';

const PROJECT = 'koinos-tools-escrow-test';
const RPC_PORT = 8480;
const WASM = new URL('../contract/build/escrow.wasm', import.meta.url);
const E8 = 10n ** 8n;
const SITE = fileURLToPath(new URL('../../../site/', import.meta.url));

test('escrow on a local chain', { timeout: 30 * 60_000 }, async (t) => {
  assert.ok(existsSync(WASM), 'build the contract first: npm run build:escrow-contract');
  const bytecode = readFileSync(WASM);

  await t.test('the contract build is reproducible and is the one the page offers', () => {
    const want = readFileSync(new URL('../contract/wasm.sha256', import.meta.url), 'utf8').trim();
    const got = createHash('sha256').update(bytecode).digest('hex');
    assert.equal(got, want);
    assert.equal(got, TEMPLATE_SHA256);
  });

  const runDir = mkdtempSync(join(tmpdir(), 'escrow-test-'));
  const chain = new LocalChain({ runDir, project: PROJECT, rpcPort: RPC_PORT, log: (m) => t.diagnostic(m) });
  t.after(async () => {
    await chain.stop().catch(() => {});
    rmSync(runDir, { recursive: true, force: true });
  });
  const info = await chain.start();
  assert.notEqual(info.chainId, MAINNET_CHAIN_ID);
  const { provider } = chain;
  const nodeUrl = chain.rpcUrl;
  const KOIN = info.koin.address;
  const TKN = info.testToken.address;

  const deployer = await chain.newAccount({ koin: '500', token: '0' });
  const ESC = deployer.getAddress();
  const alice = await chain.newAccount({ koin: '1000', token: '1000' });
  const bob = await chain.newAccount({ koin: '1000', token: '1000' });
  const carol = await chain.newAccount({ koin: '1000', token: '1000' });
  const A = alice.getAddress();
  const B = bob.getAddress();
  const C = carol.getAddress();
  for (const s of [deployer, alice, bob, carol]) s.provider = provider;

  const balance = async (token, who) => BigInt((await new Contract({ id: token, abi: utils.tokenAbi, provider }).functions.balanceOf({ owner: who })).result?.value ?? '0');
  const esc = (signer) => new Contract({ id: ESC, abi: ESCROW_ABI, provider, signer });
  const op = async (fn, args) => (await esc().functions[fn](args, { onlyOperation: true })).operation;
  // Sends raw operations (for the refusals the page itself would never build). Resolves with the revert text.
  const raw = async (signer, ops) => {
    const tx = new Transaction({ signer, provider, options: { rcLimit: '300000000' } });
    for (const o of ops) await tx.pushOperation(o);
    try {
      const r = await tx.send();
      if (r?.reverted) return `reverted: ${(r.logs ?? []).join('; ')}`;
      await tx.wait('byBlock', 60_000);
      return 'ok';
    } catch (e) {
      return String(e.message);
    }
  };
  const now = async () => Number((await provider.getHeadInfo()).head_block_time);
  const action = (signer, args) => sendEscrowAction({ provider, nodeUrl, signer, escrow: ESC, network: 'test', ...args });

  await t.test('deploy: refused for mainnet, for changed code, then done from a new account', async () => {
    await assert.rejects(deployEscrow({ provider, nodeUrl, signer: deployer, bytecode, network: 'mainnet' }), /not Koinos mainnet/);
    const changed = Buffer.from(bytecode);
    changed[changed.length - 1] ^= 1;
    await assert.rejects(deployEscrow({ provider, nodeUrl, signer: deployer, bytecode: changed, network: 'test' }), /not a build published/);
    const steps = [];
    const d = await deployEscrow({ provider, nodeUrl, signer: deployer, bytecode, network: 'test', onStep: (s) => steps.push(s) });
    assert.deepEqual(steps, ['check', 'estimate', 'sign', 'send', 'wait', 'confirm']);
    assert.equal(d.escrow, ESC);
    t.diagnostic(`deploy used ${d.rcUsed} rc`);
    const e = await readEscrow({ nodeUrl, provider, address: ESC });
    assert.equal(e.ok, true, e.reason);
    assert.equal(e.info.template, 'koinos-tools-escrow/1');
    assert.equal(e.info.dealCount, 0n);
    await assert.rejects(deployEscrow({ provider, nodeUrl, signer: deployer, bytecode, network: 'test' }), /already has a contract/);
  });

  await t.test('an escrow uploaded the unsafe way (key keeps its powers) is refused by the page code', async () => {
    const other = await chain.newAccount({ koin: '500', token: '0' });
    other.provider = provider;
    const [upload] = buildDeployOperations(other.getAddress(), bytecode);
    upload.upload_contract.authorizes_call_contract = false;
    assert.equal(await raw(other, [upload]), 'ok');
    const e = await readEscrow({ nodeUrl, provider, address: other.getAddress() });
    assert.equal(e.ok, false);
    assert.match(e.reason, /not deployed the safe way/);
  });

  await t.test('token info: KCS-4 approve is found on the test token, not on test KOIN', async () => {
    assert.equal((await readTokenMeta(nodeUrl, provider, TKN)).approve, true);
    const koin = await readTokenMeta(nodeUrl, provider, KOIN);
    assert.equal(koin.decimals, 8);
    t.diagnostic(`test KOIN approve: ${koin.approve}`);
  });

  let deal1;
  await t.test('make a deal (approve + create): the maker\'s tokens move into the escrow', async () => {
    const before = await balance(TKN, A);
    const r = await action(alice, { action: 'create', form: { giveToken: TKN, giveAmount: '100', getToken: KOIN, getAmount: '25.5', days: '2', taker: B, note: 'OTC #1' } });
    deal1 = r.deal;
    assert.equal(deal1.id, 1n);
    assert.equal(deal1.maker, A);
    assert.equal(deal1.taker, B);
    assert.equal(deal1.giveAmount, 100n * E8);
    assert.equal(deal1.getAmount, 2550000000n);
    assert.equal(deal1.state, 'open');
    assert.equal(deal1.note, 'OTC #1');
    assert.equal(await balance(TKN, A), before - 100n * E8);
    assert.equal(await balance(TKN, ESC), 100n * E8);
    t.diagnostic(`create used ${r.rcUsed} rc`);
  });

  await t.test('only the named taker can take it, and the maker can\'t take their own deal', async () => {
    await assert.rejects(action(carol, { action: 'take', id: 1n }), /for another wallet/);
    assert.match(await raw(carol, [await op('take', { id: '1', taker: C })]), /only for one wallet/);
    assert.match(await raw(alice, [await op('take', { id: '1', taker: A })]), /can't take their own deal/);
    // someone else's name without their signature
    assert.match(await raw(carol, [await op('take', { id: '1', taker: B })]), /not signed by the taker|authorized/);
  });

  await t.test('nobody but the maker can cancel before the deadline', async () => {
    await assert.rejects(action(bob, { action: 'cancel', id: 1n }), /Only the maker/);
    assert.match(await raw(bob, [await op('cancel', { id: '1' })]), /only the maker can cancel/);
  });

  await t.test('take: both sides get their tokens in one step', async () => {
    const aKoin = await balance(KOIN, A);
    const bKoin = await balance(KOIN, B);
    const bTkn = await balance(TKN, B);
    const r = await action(bob, { action: 'take', id: 1n });
    assert.equal(r.deal.state, 'done');
    assert.equal(r.deal.takenBy, B);
    assert.equal(await balance(KOIN, A), aKoin + 2550000000n);
    assert.ok(await balance(KOIN, B) <= bKoin - 2550000000n); // KOIN also pays nothing extra here: Mana is not KOIN
    assert.equal(await balance(TKN, B), bTkn + 100n * E8);
    assert.equal(await balance(TKN, ESC), 0n);
    t.diagnostic(`take used ${r.rcUsed} rc`);
  });

  await t.test('a done deal can\'t be taken or cancelled again', async () => {
    assert.match(await raw(bob, [await op('take', { id: '1', taker: B })]), /already closed/);
    assert.match(await raw(alice, [await op('cancel', { id: '1' })]), /already closed/);
  });

  await t.test('an open deal for anyone (KOIN for TKN): the maker cancels and gets it all back', async () => {
    const before = await balance(KOIN, A);
    const held = await balance(KOIN, ESC); // the deploy account's own KOIN, for Mana
    const r = await action(alice, { action: 'create', form: { giveToken: KOIN, giveAmount: '10', getToken: TKN, getAmount: '40', days: '1', taker: '' } });
    assert.equal(r.deal.id, 2n);
    assert.equal(r.deal.taker, '');
    assert.equal(await balance(KOIN, ESC), held + 10n * E8);
    const words = describeDeal(r.deal, {}, await now(), C);
    assert.equal(words.canTake, true);
    const c = await action(alice, { action: 'cancel', id: 2n });
    assert.equal(c.deal.state, 'cancelled');
    assert.equal(await balance(KOIN, ESC), held);
    assert.equal(await balance(KOIN, A), before);
  });

  await t.test('an open deal for anyone can be taken by anyone, and indexes the taker', async () => {
    await action(alice, { action: 'create', form: { giveToken: KOIN, giveAmount: '3', getToken: TKN, getAmount: '7', days: '1', taker: '' } });
    const r = await action(carol, { action: 'take', id: 3n });
    assert.equal(r.deal.takenBy, C);
    const mine = await listAccountDeals({ provider, address: ESC, account: C });
    assert.deepEqual(mine.map((d) => d.id), [3n]);
  });

  await t.test('after the deadline: it can no longer be taken, and anyone can send the tokens back to the maker', async () => {
    const t0 = await now();
    const args = { maker: A, taker: '', give_token: TKN, give_amount: String(5n * E8), get_token: KOIN, get_amount: String(E8), deadline: String(t0 + 15_000), note: '' };
    const ap = (await new Contract({ id: TKN, abi: TOKEN_APPROVE_ABI }).functions.approve({ owner: A, spender: ESC, value: args.give_amount }, { onlyOperation: true })).operation;
    assert.equal(await raw(alice, [ap, await op('create', args)]), 'ok');
    const id = 4n;
    while (await now() < t0 + 16_000) await new Promise((r) => setTimeout(r, 1000));
    assert.match(await raw(bob, [await op('take', { id: String(id), taker: B })]), /deadline has passed/);
    await assert.rejects(action(bob, { action: 'take', id }), /can't be taken/);
    const before = await balance(TKN, A);
    const r = await action(carol, { action: 'cancel', id });
    assert.equal(r.deal.state, 'cancelled');
    assert.equal(await balance(TKN, A), before + 5n * E8);
  });

  await t.test('the contract refuses bad deals', async () => {
    const t0 = await now();
    const base = { maker: A, taker: '', give_token: KOIN, give_amount: '100', get_token: TKN, get_amount: '100', deadline: String(t0 + 3_600_000), note: '' };
    const cases = [
      [{ give_amount: '0' }, /more than 0/],
      [{ get_token: KOIN }, /must be different/],
      [{ deadline: String(t0 - 1) }, /in the future/],
      [{ deadline: String(t0 + 367 * 24 * 3_600_000) }, /366 days/],
      [{ taker: A }, /someone else/],
      [{ taker: ESC }, /escrow itself/],
      [{ give_token: ESC }, /not a token/],
      [{ note: 'x'.repeat(101) }, /100 plain/],
    ];
    for (const [change, re] of cases) assert.match(await raw(alice, [await op('create', { ...base, ...change })]), re, JSON.stringify(change));
    // maker's name without the maker's signature
    assert.match(await raw(bob, [await op('create', base)]), /not signed by the maker|authorized/);
    // a "token" that is a plain wallet
    assert.match(await raw(alice, [await op('create', { ...base, give_token: C })]), /reverted|failed|token/);
  });

  await t.test('the deploy key can\'t move the escrow\'s tokens or replace its code', async () => {
    const held = await balance(KOIN, ESC);
    await action(alice, { action: 'create', form: { giveToken: KOIN, giveAmount: '2', getToken: TKN, getAmount: '2', days: '1' } });
    assert.equal(await balance(KOIN, ESC), held + 2n * E8);
    const { operation: steal } = await new Contract({ id: KOIN, abi: utils.tokenAbi }).functions.transfer({ from: ESC, to: deployer.getAddress(), value: String(E8) }, { onlyOperation: true });
    assert.notEqual(await raw(deployer, [steal]), 'ok');
    const [upload] = buildDeployOperations(ESC, bytecode);
    assert.notEqual(await raw(deployer, [upload]), 'ok');
    assert.equal(await balance(KOIN, ESC), held + 2n * E8);
    const e = await readEscrow({ nodeUrl, provider, address: ESC });
    assert.equal(e.codeSha256, TEMPLATE_SHA256);
  });

  await t.test('lists: all deals newest first, paged, and per account', async () => {
    const all = await listDeals({ provider, address: ESC });
    assert.deepEqual(all.map((d) => d.id), [5n, 4n, 3n, 2n, 1n]);
    const page = await listDeals({ provider, address: ESC, start: 3n, limit: 2 });
    assert.deepEqual(page.map((d) => d.id), [3n, 2n]);
    const oldest = await listDeals({ provider, address: ESC, descending: false, limit: 2 });
    assert.deepEqual(oldest.map((d) => d.id), [1n, 2n]);
    assert.deepEqual((await listAccountDeals({ provider, address: ESC, account: A })).map((d) => d.id), [5n, 4n, 3n, 2n, 1n]);
    assert.deepEqual((await listAccountDeals({ provider, address: ESC, account: B })).map((d) => d.id), [1n]);
    assert.deepEqual((await listAccountDeals({ provider, address: ESC, account: A, start: 3n, limit: 2 })).map((d) => d.id), [3n, 2n]);
    assert.deepEqual((await listAccountDeals({ provider, address: ESC, account: A, start: 2n, descending: false, limit: 2 })).map((d) => d.id), [2n, 3n]);
    assert.equal((await readDeal({ provider, address: ESC, id: 5n })).state, 'open');
    await assert.rejects(readDeal({ provider, address: ESC, id: 99n }), /no deal/);
  });
  await t.test('the web page: put an escrow on the chain, make a deal, take it from the shared link', async (tt) => {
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
    const newKey = await chain.newAccount({ koin: '500', token: '0' });
    const NEW = newKey.getAddress();
    const keys = { [NEW]: newKey, [A]: alice, [B]: bob };

    // A stand-in for the Kondor extension: the page talks to window.kondor; this one signs in Node.js
    // with the test keys (memory only) and hands back plain JSON, like the real extension.
    const openPage = async (accounts) => {
      const page = await browser.newPage();
      const errors = [];
      page.on('pageerror', (e) => errors.push(e.message));
      await page.exposeFunction('__testSign', async (address, txJson) => {
        const signer = keys[address];
        if (!signer) throw new Error(`no test key for ${address}`);
        signer.provider = provider;
        return JSON.parse(JSON.stringify(await signer.signTransaction(JSON.parse(txJson))));
      });
      await page.route('**/lib/kondor-js/kondor.min.js', (route) => route.fulfill({
        contentType: 'text/javascript',
        body: `window.kondor = {
          getAccounts: async () => ${JSON.stringify(accounts)},
          getSigner: (address) => ({
            getAddress: () => address,
            signTransaction: async (tx) => window.__testSign(address, JSON.stringify(tx)),
          }),
        };`,
      }));
      return { page, errors };
    };
    const waitFor = (page, id, re) => page.waitForFunction(([i, r]) => new RegExp(r).test(document.getElementById(i)?.textContent ?? ''), [id, re.source], { timeout: 120_000 });

    // 1. the maker's page: deploy, then make a deal
    const { page, errors } = await openPage([{ name: 'Main', address: A }, { name: 'New', address: NEW }]);
    await page.goto(`${base}/escrow/?rpc=${encodeURIComponent(nodeUrl)}`);
    assert.equal(await page.locator('h2').first().textContent(), 'What it is');
    await page.click('#connect');
    await page.waitForFunction(() => document.querySelectorAll('#deploy-account option').length >= 3);
    await page.selectOption('#wallet', A);
    await page.click('summary:has-text("Put the escrow on a network")');
    await page.selectOption('#deploy-account', NEW);
    await page.click('#deploy');
    await waitFor(page, 'deploy-status', /Tick/);
    await page.check('#deploy-confirm');
    await page.click('#deploy');
    await waitFor(page, 'deploy-status', /Done: the escrow is at/);
    assert.equal(await page.inputValue('#escrow'), NEW);

    await page.fill('#give-token', TKN);
    await page.fill('#give-amount', '12.5');
    await page.fill('#get-token', KOIN);
    await page.fill('#get-amount', '3');
    await page.fill('#taker', B);
    await page.fill('#days', '2');
    await page.fill('#note', '<b>hi</b>');
    await page.click('#create');
    await waitFor(page, 'create-status', /Read the summary/);
    assert.match(await page.textContent('#create-review'), /You put 12\.5 TKN into the escrow now/);
    await page.click('#create');
    await waitFor(page, 'create-status', /Done: deal 1 is open/);
    const link = await page.textContent('#share-link');
    assert.match(link, /escrow=/);
    assert.match(link, /deal=1/);
    // the note is shown as text, never as HTML
    assert.equal(await page.locator('#deals b').count(), 0);
    assert.match(await page.textContent('#deals'), /<b>hi<\/b>/);
    assert.equal(await balance(TKN, NEW), 1250000000n);
    assert.deepEqual(errors, []);

    // 2. the taker opens the shared link and takes it
    const taker = await openPage([{ name: 'Bob', address: B }]);
    await taker.page.goto(link);
    await waitFor(taker.page, 'deals', /Open for/);
    await taker.page.click('#connect');
    await taker.page.waitForFunction(() => document.querySelector('#wallet').value !== '');
    await taker.page.click('#read-deal');
    await taker.page.waitForFunction(() => [...document.querySelectorAll('#deals button')].some((b) => b.textContent === 'Take'));
    const before = await balance(TKN, B);
    await taker.page.click('#deals button:text-is("Take")');
    await waitFor(taker.page, 'deal-status', /press again|Press "Take" again/);
    await taker.page.click('#deals button:has-text("Take")');
    await waitFor(taker.page, 'deal-status', /Done: you took deal 1/);
    assert.equal(await balance(TKN, B), before + 1250000000n);
    assert.match(await taker.page.textContent('#deals'), /Done:/);
    assert.deepEqual(taker.errors, []);
  });
});
