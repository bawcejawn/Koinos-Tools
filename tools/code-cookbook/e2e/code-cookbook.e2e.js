// Code cookbook end to end: EVERY recipe that touches the chain runs on a real local Koinos test chain in Docker,
// exactly as the page shows it, then the page in a real browser (it reads only its own recipes.json).
// Never mainnet. Run it with:  npm run test:code-cookbook  (needs Docker and Playwright's Chromium)
//
// Keys: test accounts come from the local chain kit, made at random when the test runs, memory only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';
import { Signer, Transaction, utils } from 'koilib';
import { MANA, buildOwnerOperation, buildSetupOperations } from '../../mana-sponsor/src/sponsor.js';
import { LocalChain, MAINNET_CHAIN_ID } from '../../local-chain/src/index.js';
import { buildSite } from '../../../scripts/build-site.js';
import { createSiteServer } from '../../../scripts/serve.js';
import { watchPage } from '../../kit/testing/pretend-node.js';
import { parseRecipes } from '../src/code-cookbook.js';
import * as R from '../recipes/recipes.js';

const PROJECT = 'koinos-tools-code-cookbook-test';
const RPC_PORT = 8680;
const SITE = fileURLToPath(new URL('../../../site/', import.meta.url));
const RECIPES = parseRecipes(readFileSync(new URL('../recipes/recipes.js', import.meta.url), 'utf8'));

test('every chain recipe on a local chain, then the page', { timeout: 25 * 60_000 }, async (t) => {
  const runDir = mkdtempSync(join(tmpdir(), 'code-cookbook-test-'));
  const chain = new LocalChain({ runDir, project: PROJECT, rpcPort: RPC_PORT, log: (m) => t.diagnostic(m) });
  t.after(async () => {
    await chain.stop().catch(() => {});
    rmSync(runDir, { recursive: true, force: true });
  });
  const info = await chain.start();
  assert.notEqual(info.chainId, MAINNET_CHAIN_ID);
  const ran = new Set();
  const run = (id) => ran.add(id);

  const provider = R.connectToNode([chain.rpcUrl]);
  run('connect');
  const alice = await chain.newAccount({ koin: '100', token: '50' });
  const bob = await chain.newAccount({ koin: '10', token: '0' });
  const noKoin = new Signer({ privateKey: randomBytes(32), provider });
  for (const s of [alice, bob]) s.provider = provider;
  const A = alice.getAddress();
  const B = bob.getAddress();
  const C = new Signer({ privateKey: randomBytes(32) }).getAddress();
  const TKN = info.testToken.address;
  const dec = info.testToken.decimals;

  await t.test('read', async () => {
    const head = await R.latestBlock(provider); run('head');
    assert.ok(head.height > 0 && head.time instanceof Date && head.irreversible <= head.height);
    assert.equal(await R.isMainnet(provider), false); run('is-mainnet');
    assert.ok(Number(await R.manaOf(provider, A)) > 0); run('mana');
    assert.equal(typeof await R.nonceOf(provider, A), 'number'); run('nonce');
    const block = await R.readBlock(provider, 1); run('block');
    assert.equal(block.height, 1);
    assert.ok(block.id);
  });

  const koinRead = R.openToken(provider, info.koin.address); run('token');
  const tknAlice = R.openToken(provider, TKN, alice);
  const tknBob = R.openToken(provider, TKN, bob);
  const koinAlice = R.openToken(provider, info.koin.address, alice);

  await t.test('tokens', async () => {
    const i = await R.tokenInfo(tknAlice); run('token-info');
    assert.equal(i.symbol, info.testToken.symbol);
    assert.equal(i.decimals, dec);
    assert.equal(await R.balanceOf(koinRead, A, 8), '100'); run('balance');
    await assert.rejects(R.balanceOf(koinRead, A), /decimals/);
    assert.equal(await R.allowanceOf(tknAlice, A, B, dec), '0'); run('allowance');
    run('parse-amount'); run('format-amount'); run('check-address'); // also in the fast tests
    assert.equal(R.isGoodAddress(A), true);
  });

  let sent;
  await t.test('send, cap, approve, spend, revoke', async () => {
    sent = await R.sendToken(koinAlice, C, R.toUnits('2.5')); run('send'); run('confirmed'); run('submit');
    assert.ok(sent.block > 0 && Number(sent.manaUsed) > 0);
    assert.equal(await R.balanceOf(koinRead, C, 8), '2.5');
    const limit = await R.manaLimit(provider, A, '1'); run('mana-limit');
    assert.ok(BigInt(limit) > 0n && BigInt(limit) <= 100000000n);
    await assert.rejects(R.manaLimit(provider, noKoin.getAddress()), /No Mana/);
    await R.sendWithLimit(koinAlice, C, R.toUnits('0.5'), limit); run('send-capped');
    assert.equal(await R.balanceOf(koinRead, C, 8), '3');
    await assert.rejects(R.sendWithLimit(koinAlice, C, '1', '1'), (e) => { t.diagnostic(`tiny limit: ${e.message}`); return true; });
    // A send of more than the balance: refused, never reported as sent; the plain line names the cause.
    await assert.rejects(R.sendToken(koinAlice, C, R.toUnits('1000')), (e) => {
      t.diagnostic(`too much: ${e.message}`);
      assert.match(R.plainError(e), /Not enough coins|failed|did not go through/);
      return true;
    });
    run('reverted'); run('why-failed');
    assert.throws(() => R.checkReceipt({ reverted: true, logs: ['account has insufficient balance'] }), /failed: account has insufficient balance/);
    assert.throws(() => R.checkReceipt(undefined), /No receipt/);
    await R.approve(tknAlice, B, R.toUnits('5', dec)); run('approve');
    assert.equal(await R.allowanceOf(tknAlice, A, B, dec), '5');
    // Koinos: an approval is for contracts. A plain wallet (bob) still cannot move alice's tokens with it.
    await assert.rejects(tknBob.functions.transfer({ from: A, to: C, value: '1' }, { rcLimit: await R.manaLimit(provider, B) }), /not authorized/);
    await R.revoke(tknAlice, B); run('revoke');
    assert.equal(await R.allowanceOf(tknAlice, A, B, dec), '0');
  });

  await t.test('batch, sign then send, another payer', async () => {
    const r = await R.sendMany(provider, koinAlice, alice, [{ to: C, value: R.toUnits('1') }, { to: B, value: R.toUnits('1') }]); run('batch');
    assert.equal(r.operations, 2);
    assert.equal(await R.balanceOf(koinRead, C, 8), '4');
    await R.signThenSend(provider, koinAlice, alice, C, R.toUnits('1')); run('sign-then-send'); run('sign-exactly');
    assert.equal(await R.balanceOf(koinRead, C, 8), '5');
    // noKoin holds a token but no KOIN (so no Mana): bob pays.
    await R.sendToken(tknAlice, noKoin.getAddress(), R.toUnits('3', dec));
    const tknNoKoin = R.openToken(provider, TKN, noKoin);
    await R.sendPaidBy(provider, tknNoKoin, noKoin, bob, C, R.toUnits('1', dec)); run('another-payer');
    assert.equal(await R.balanceOf(tknAlice, C, dec), '1');
    assert.equal(await R.manaOf(provider, noKoin.getAddress()), '0');
  });

  await t.test('your own contract, and a Mana Station that pays', async () => {
    // Any contract with its ABI file: the test token, opened as a builder would open their own.
    const mine = R.openContract(provider, TKN, utils.tokenAbi, alice); run('open-contract');
    assert.equal((await R.callContract(mine, 'balanceOf', { owner: C })).value, R.toUnits('1', dec)); run('call-contract');
    assert.match(await R.callContract(mine, 'transfer', { from: A, to: C, value: R.toUnits('1', dec) }), /^0x1220/);
    assert.equal(await R.balanceOf(tknAlice, C, dec), '2');
    await assert.rejects(R.callContract(mine, 'transfer', { from: B, to: C, value: '1' }), /not authorized|failed/);

    // A station (the contract live on mainnet since 2026-12-19, kept as a test file by the Mana Station's own tests).
    const wasm = readFileSync(new URL('../../mana-sponsor/e2e/fixtures/mana-sponsor-v3.wasm', import.meta.url));
    const [key, owner] = [await chain.newAccount({ koin: '500' }), await chain.newAccount({ koin: '50' })];
    const S = key.getAddress();
    const send = async (signer, operations, rcLimit = '500000000') => {
      signer.provider = provider;
      const tx = new Transaction({ signer, provider, options: { rcLimit } });
      for (const op of operations) await tx.pushOperation(op);
      R.checkReceipt(await tx.send());
      await tx.wait('byBlock', 60_000);
    };
    const rules = { max_rc: 5n * MANA, free_day_cap: 50n * MANA, keep_mana: 50n * MANA, sell_cap: 20n * MANA, big_cap: 300n * MANA, min_plan_mana: MANA, gift_day_cap: 10n * MANA };
    await send(key, await buildSetupOperations({ wallet: S, bytecode: wasm, settings: { koin: info.koin.address, owner: owner.getAddress(), rules } }), '20000000000'); // not all of its Mana: the station must have some left to pay with
    const tkn = R.openToken(provider, TKN, noKoin);
    const { operation } = await tkn.functions.transfer({ from: noKoin.getAddress(), to: C, value: R.toUnits('1', dec) }, { onlyOperation: true });
    const abis = { [TKN]: utils.tokenAbi };
    const no = await R.stationPays(provider, S, noKoin.getAddress(), [operation], '200000000'); run('station-pays');
    assert.equal(no.ok, false);
    await assert.rejects(R.sendPaidByStation(provider, noKoin, S, [operation], { abis }), /does not pay for this/);
    await send(owner, [await buildOwnerOperation(S, 'set_sender', { sender: noKoin.getAddress(), manaPerDay: 10n * MANA, allowTransfers: true })]);
    assert.deepEqual(await R.stationPays(provider, S, noKoin.getAddress(), [operation], '200000000'), { ok: true });
    await R.sendPaidByStation(provider, noKoin, S, [operation], { abis }); run('send-by-station');
    assert.equal(await R.balanceOf(tknAlice, C, dec), '3');
    assert.equal(await R.manaOf(provider, noKoin.getAddress()), '0', 'the sender had no Mana at all');
  });

  await t.test('events, receipts, history, signatures', async () => {
    const rcLimit = await R.manaLimit(provider, A);
    const { transaction, receipt } = await koinAlice.functions.transfer({ from: A, to: C, value: R.toUnits('0.25') }, { rcLimit });
    const events = await R.eventsOf(koinAlice, receipt); run('receipt-events');
    assert.deepEqual(events.map((e) => [e.from, e.to, e.value]), [[A, C, '25000000']]);
    const block = await R.waitFor(transaction); run('wait-tx');
    const transfers = await R.transfersInBlock(provider, koinRead, block); run('block-transfers');
    assert.ok(transfers.some((x) => x.transaction === transaction.id && x.to === C && x.value === '25000000'));
    const calls = await R.callsIn(koinRead, transaction); run('decode-operation');
    assert.deepEqual(calls, [{ method: 'transfer', args: { from: A, to: C, value: '25000000' } }]);
    const found = await R.findTransaction(provider, transaction.id); run('tx-by-id');
    assert.equal(found.id, transaction.id);
    assert.equal(await R.findTransaction(provider, `0x1220${'00'.repeat(32)}`), null);
    assert.deepEqual(await R.signersOf(transaction), [A]); run('who-signed');
    const history = await R.recentHistory(provider, A, 5); run('history');
    assert.ok(history.length > 0);
    run('sign-message'); run('verify-message'); run('kondor-signer'); run('retry'); // fast tests
    const many = await R.balancesOf(koinRead, [A, B, C], 8); run('many-balances');
    assert.equal(many[C], '5.25');
    run('short-address');
  });

  await t.test('every recipe ran here or in the fast tests', () => {
    assert.deepEqual(RECIPES.map((r) => r.id).filter((id) => !ran.has(id)), []);
  });

  await t.test('the page: groups, search, copy buttons, nothing read from a node', async () => {
    const { chromium } = await import('playwright');
    buildSite();
    const server = createSiteServer(SITE);
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage();
      const seen = watchPage(page);
      const posts = [];
      page.on('request', (r) => { if (r.method() === 'POST') posts.push(r.url()); });
      await page.goto(`http://127.0.0.1:${server.address().port}/code-cookbook/`);
      await page.waitForSelector('#recipes article');
      assert.equal(await page.locator('#recipes article').count(), RECIPES.length);
      for (const a of await page.locator('#recipes article').all()) assert.equal(await a.locator('button.copy').count(), 1);
      // The group links are apart from each other, and a recipe that uses others can be copied whole.
      const chips = await page.locator('#groups a').evaluateAll((all) => all.map((a) => a.getBoundingClientRect()).map(({ left, right, top }) => ({ left, right, top })));
      for (let i = 1; i < chips.length; i += 1) assert.ok(chips[i].top > chips[i - 1].top || chips[i].left >= chips[i - 1].right + 3, 'space between group links');
      const all = page.locator('#recipe-revoke .uses button');
      assert.match(await all.getAttribute('data-copy-text'), /function revoke[\s\S]*function approve[\s\S]*function manaLimit/);
      await page.fill('#find', 'cancel approval');
      await page.waitForFunction(() => document.querySelectorAll('#recipes article:not([hidden])').length === 1);
      assert.match(await page.textContent('#recipes article:not([hidden]) h3'), /Cancel an approval/);
      assert.match(await page.textContent('#recipes article:not([hidden]) pre'), /function revoke\(token, spender\)/);
      assert.match(await page.textContent('#recipes article:not([hidden])'), /Uses: Approve a spender/);
      await page.fill('#find', 'zzzz');
      await page.waitForFunction(() => !document.querySelector('#none').hidden);
      const linked = await browser.newPage();
      await linked.goto(`http://127.0.0.1:${server.address().port}/code-cookbook/#recipe-batch`);
      await linked.waitForSelector('#recipe-batch');
      await linked.close();
      assert.deepEqual(posts, []);
      assert.deepEqual(seen.errors, []);
    } finally {
      await browser.close();
      server.close();
    }
  });
});
