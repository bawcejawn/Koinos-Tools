// Pay me links on a real local chain in Docker: real payments with a memo, found again in the payee's
// history, a wallet that swaps details caught, double payments refused; then the page in a real browser.
// Test keys are made at run time and stay in memory. Never touches mainnet.
// Run it with:  npm run test:pay-links  (needs Docker; the page part needs Playwright's Chromium).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Contract, utils } from 'koilib';
import { LocalChain, MAINNET_CHAIN_ID } from '../../local-chain/src/index.js';
import { TimeoutProvider } from '../../koilib-fixes/src/index.js';
import { checkRequest, findPayment, memoFor, newRequestId, readRequestToken } from '../src/request.js';
import { buildPayOperation, payRequest } from '../src/pay.js';
import { pageTests } from './page.js';

const PROJECT = 'koinos-tools-pay-links-test';
const RPC_PORT = 8560;
const E8 = 100000000n;

test('pay me links on a local chain', { timeout: 25 * 60_000 }, async (t) => {
  const runDir = mkdtempSync(join(tmpdir(), 'pay-links-test-'));
  const chain = new LocalChain({ runDir, project: PROJECT, rpcPort: RPC_PORT, log: (m) => t.diagnostic(m) });
  t.after(async () => {
    await chain.stop().catch(() => {});
    rmSync(runDir, { recursive: true, force: true });
  });
  const info = await chain.start();
  assert.notEqual(info.chainId, MAINNET_CHAIN_ID);
  const url = chain.rpcUrl;
  const KOIN = chain.koin.getId();
  const sam = await chain.newAccount({ koin: '1', token: '0' }); // the bakery: gets paid
  const jo = await chain.newAccount({ koin: '100', token: '0' }); // pays
  const mia = await chain.newAccount({ koin: '100', token: '0' });
  const provider = () => new TimeoutProvider([url]);
  const balance = async (who) => BigInt((await chain.koin.functions.balanceOf({ owner: who.getAddress() })).result?.value ?? 0);
  const ask = async (amount, extra = {}) => checkRequest({ to: sam.getAddress(), token: KOIN, amount, note: 'Bread for Friday', id: newRequestId(), ...extra });
  const pay = (req, raw, signer = jo, extra = {}) => payRequest({ provider: provider(), nodeUrl: url, signer, payer: signer.getAddress(), request: req, raw, network: 'test', ...extra });

  await t.test('the token and amount are read from the chain', async () => {
    const req = await ask('12.5');
    const tok = await readRequestToken(url, req);
    assert.equal(tok.decimals, 8);
    assert.equal(tok.raw, 1_250_000_000n);
  });

  await t.test('Jo pays 12.5 KOIN: one transfer with the memo, found in Sam\'s history', async () => {
    const req = await ask('12.5');
    assert.equal((await findPayment(url, req, 1_250_000_000n)).status, 'unpaid');
    const before = await balance(sam);
    const steps = [];
    const r = await pay(req, 1_250_000_000n, jo, { onStep: (s) => steps.push(s) });
    assert.deepEqual(steps, ['check', 'estimate', 'sign', 'send', 'wait', 'confirm']);
    assert.equal(r.status, 'paid');
    assert.equal(r.paid, 1_250_000_000n);
    assert.equal(await balance(sam) - before, 1_250_000_000n);
    const found = await findPayment(url, req, 1_250_000_000n);
    assert.equal(found.payments[0].from, jo.getAddress());
    assert.equal(found.payments[0].txId, r.transactionId);
    await assert.rejects(pay(req, 1_250_000_000n, mia), /already paid\. Nothing was sent/, 'a second payer is stopped');
  });

  await t.test('a part payment by hand shows as part paid; the rest completes it', async () => {
    const req = await ask('10');
    const k = new Contract({ id: KOIN, abi: utils.tokenAbi, signer: mia, provider: provider() });
    const { transaction } = await k.functions.transfer({ from: mia.getAddress(), to: sam.getAddress(), value: (4n * E8).toString(), memo: memoFor(req.id) }, { rcLimit: '100000000' });
    await transaction.wait('byBlock', 60_000);
    let found;
    for (let i = 0; i < 5 && found?.status !== 'part'; i += 1) {
      found = await findPayment(url, req, 10n * E8);
      if (found.status !== 'part') await chain.advanceBlocks(1);
    }
    assert.deepEqual([found.status, found.paid], ['part', 4n * E8]);
    // A payment with another memo does not count.
    const other = await ask('10');
    assert.equal((await findPayment(url, other, 10n * E8)).status, 'unpaid');
  });

  await t.test('a wallet that changes the payment is caught before sending', async () => {
    const req = await ask('3');
    let calls = 0;
    const sneaky = {
      getAddress: () => jo.getAddress(),
      async signTransaction(tx) {
        calls += 1;
        const copy = JSON.parse(JSON.stringify(tx));
        if (calls === 2) copy.operations[0] = await buildPayOperation({ token: KOIN, from: jo.getAddress(), to: mia.getAddress(), raw: 3n * E8, id: req.id });
        return jo.signTransaction(copy);
      },
    };
    const before = await balance(sam);
    await assert.rejects(pay(req, 3n * E8, sneaky), /not the payment that was built \(it goes to another address\)/);
    assert.equal(calls, 2);
    await chain.advanceBlocks(2);
    assert.equal(await balance(sam), before);
    assert.equal((await findPayment(url, req, 3n * E8)).status, 'unpaid');
  });

  await t.test('refused: paying yourself, the wrong wallet, mainnet picked on a test node', async () => {
    const req = await ask('1');
    await assert.rejects(pay(req, E8, sam), /pay yourself/);
    await assert.rejects(payRequest({ provider: provider(), nodeUrl: url, signer: jo, payer: mia.getAddress(), request: req, raw: E8, network: 'test' }), /not the wallet that pays/);
    await assert.rejects(pay(req, E8, jo, { network: 'mainnet' }), /not Koinos mainnet/);
  });

  await t.test('not enough KOIN: the dry run stops it, nothing is sent', async () => {
    const poor = await chain.newAccount({ koin: '1', token: '0' });
    const req = await ask('50');
    await assert.rejects(pay(req, 50n * E8, poor));
    assert.equal((await findPayment(url, req, 50n * E8)).status, 'unpaid');
  });

  await t.test('the web page, in a real browser', async (tt) => {
    await chain.advanceBlocks(61); // frees Mana the mempool held for earlier transactions
    await pageTests(tt, { chain, url, KOIN, sam, jo });
  });
});
