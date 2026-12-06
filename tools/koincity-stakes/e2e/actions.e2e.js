// KoinCity actions on a real local chain in Docker: claim, unstake and unlock sent through the same code the page
// uses, to a TEST ONLY stand-in that has KoinCity's write methods and argument layout and reports what it got.
// Never touches mainnet. Run it with: npm run test:koincity-stakes (needs Docker).
//
// Keys: every account is made at random when the test runs, memory only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LocalChain, MAINNET_CHAIN_ID } from '../../local-chain/src/index.js';
import { addressBytes, base64ToBytes, decodeFields } from '../../upgrade-transparency/src/upgrades.js';
import { fileURLToPath } from 'node:url';
import { runAction } from '../src/actions.js';
import { ENTRY } from '../src/stakes.js';
import { makeAnswer } from '../test/fake-node.js';
import { buildSite } from '../../../scripts/build-site.js';
import { createSiteServer } from '../../../scripts/serve.js';
import { buildKoinCityDouble } from './build-double.js';

const SITE = fileURLToPath(new URL('../../../site/', import.meta.url));
const E8 = 100000000n;
const KOIN = { address: '19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK', name: 'Koin', symbol: 'KOIN', decimals: 8 };
const VHP = { address: '12Y5vW6gk8GceH53YfRkRre2Rrcsgw7Naq', name: 'Virtual Hash Power', symbol: 'VHP', decimals: 8 };
const READS = new Set(Object.values(ENTRY));

const PROJECT = 'koinos-tools-koincity-actions-test';
const RPC_PORT = 8550;

test('KoinCity actions on a local chain', { timeout: 15 * 60_000 }, async (t) => {
  const bytecode = buildKoinCityDouble();
  const runDir = mkdtempSync(join(tmpdir(), 'koincity-actions-test-'));
  const chain = new LocalChain({ runDir, project: PROJECT, rpcPort: RPC_PORT, log: (m) => t.diagnostic(m) });
  t.after(async () => {
    await chain.stop().catch(() => {});
    rmSync(runDir, { recursive: true, force: true });
  });
  const info = await chain.start();
  assert.notEqual(info.chainId, MAINNET_CHAIN_ID);
  const { provider } = chain;
  const staking = (await chain.deployContract(bytecode)).getId();
  const locks = (await chain.deployContract(bytecode)).getId();
  const contracts = { staking, locks };
  const alice = await chain.newAccount({ koin: '100', token: '0' });
  const bob = await chain.newAccount({ koin: '100', token: '0' });
  alice.provider = provider;
  bob.provider = provider;
  const A = alice.getAddress();

  const called = (result, contract) => {
    const ev = result.events.find((e) => e.name === 'koincity_double.called' && e.source === contract);
    assert.ok(ev, 'the contract reported the call');
    const f = decodeFields(base64ToBytes(ev.data));
    return { kind: Number(f[1]?.[0] ?? 0n), id: Number(f[2]?.[0] ?? 0n), user: f[3]?.[0], amount: f[4]?.[0] ?? 0n };
  };

  await t.test('claim: pool and wallet exactly as KoinCity reads them, signed by the wallet', async () => {
    const steps = [];
    const r = await runAction({ provider, signer: alice, action: 'claim', params: { pool: 7, user: A }, contracts, network: 'test', onStep: (s) => steps.push(s) });
    assert.deepEqual(steps, ['estimate', 'sign', 'send', 'wait']);
    assert.ok(r.blockNumber > 0);
    const c = called(r, staking);
    assert.equal(c.kind, 1);
    assert.equal(c.id, 7);
    assert.deepEqual([...c.user], [...(await addressBytes(A))]);
  });

  await t.test('unstake: the exact raw amount', async () => {
    const r = await runAction({ provider, signer: alice, action: 'unstake', params: { pool: 3, user: A, amount: 123456789012n }, contracts, network: 'test' });
    const c = called(r, staking);
    assert.equal(c.kind, 2);
    assert.equal(c.id, 3);
    assert.equal(c.amount, 123456789012n);
  });

  await t.test('unlock: the lock number, on the lock contract', async () => {
    const r = await runAction({ provider, signer: alice, action: 'unlock', params: { lock: 42, user: A }, contracts, network: 'test' });
    const c = called(r, locks);
    assert.equal(c.kind, 3);
    assert.equal(c.id, 42);
  });

  await t.test('refused before anything is sent: another wallet, wrong network, bad numbers', async () => {
    await assert.rejects(runAction({ provider, signer: bob, action: 'claim', params: { pool: 7, user: A }, contracts, network: 'test' }), /not the wallet these stakes belong to/);
    await assert.rejects(runAction({ provider, signer: alice, action: 'claim', params: { pool: 7, user: A }, contracts, network: 'mainnet' }), /mainnet/i);
    await assert.rejects(runAction({ provider, signer: alice, action: 'unstake', params: { pool: 7, user: A, amount: 0n }, contracts, network: 'test' }), /more than 0/);
  });

  await t.test('a call the contract refuses fails in the dry run, and nothing is sent', async () => {
    // The stand-in refuses a claim signed by someone other than the user; the page never builds one, so build it by hand.
    const before = (await provider.call('chain.get_account_nonce', { account: bob.getAddress() })).nonce ?? '';
    const tamperedSigner = { ...bob, getAddress: () => A, signTransaction: (tx) => bob.signTransaction(tx), provider };
    await assert.rejects(runAction({ provider, signer: tamperedSigner, action: 'claim', params: { pool: 7, user: A }, contracts, network: 'test' }));
    assert.equal((await provider.call('chain.get_account_nonce', { account: bob.getAddress() })).nonce ?? '', before, 'nothing was sent');
  });

  await t.test('the page: connect, see the leftovers, check before you sign, claim / take out / unlock in Kondor', async () => {
    const { chromium } = await import('playwright');
    buildSite();
    const server = createSiteServer(SITE);
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    const browser = await chromium.launch();
    t.after(async () => { await browser.close(); server.close(); });
    const port = server.address().port;
    const now = Date.now();
    const pool = { id: 1, title: 'Old VHP pool', creator: A, staking: VHP, rewards: KOIN, start: now - 9e9, end: now - 9e6, total: 1000n * E8, status: 'ended', users: { [A]: { staked: 5n * E8, rewards: 2n * E8 } } };
    const state = {
      pools: [pool],
      locks: { [A]: [{ id: 4, token: KOIN, owner: bob.getAddress(), receiver: A, start: now - 9e6, end: now - 1000, amount: 3n * E8, description: 'Team', claimed: false }] },
    };
    // Reads of KoinCity's own lists come from the pretend node (the stand-in has none); everything else (chain id,
    // Mana, nonce, the dry run, sending, blocks) goes to the real local chain.
    const answer = makeAnswer(state, contracts);
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    await page.route('**/*', (route) => (route.request().url().startsWith(`http://127.0.0.1:${port}`) ? route.continue() : route.abort('internetdisconnected')));
    await page.route('http://127.0.0.1:8280/**', async (route) => {
      const call = JSON.parse(route.request().postData());
      let body;
      if (call.method === 'chain.read_contract' && READS.has(call.params.entry_point)) {
        body = { jsonrpc: '2.0', id: call.id, result: await answer(call.method, call.params) };
      } else {
        const res = await fetch(chain.rpcUrl, { method: 'POST', headers: { 'content-type': 'application/json' }, body: route.request().postData() });
        body = await res.json();
      }
      return route.fulfill({ contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(body) });
    });
    // A pretend Kondor: the test key stays in this test process; the page only gets signed transactions back.
    const asked = [];
    await page.exposeFunction('testKondorSign', async (tx) => { asked.push(tx); return alice.signTransaction(tx); });
    await page.addInitScript((address) => {
      const fake = {
        getAccounts: async () => [{ address }],
        getSigner: () => ({ signTransaction: (tx) => window.testKondorSign(tx) }),
      };
      // kondor-js on the page would replace it with the real extension bridge: keep the pretend one.
      Object.defineProperty(window, 'kondor', { get: () => fake, set: () => {}, configurable: false });
      localStorage.setItem('koinos-tools.wallet.koinos', JSON.stringify([address])); // remembered like a connected wallet (assets/wallet.js)
    }, A);
    await page.goto(`http://127.0.0.1:${port}/koincity-stakes/?network=local`);
    await page.fill('#staking', staking);
    await page.fill('#locks', locks);
    await page.click('#show');
    await page.waitForSelector('#results:not([hidden])');
    const card = page.locator('#stakes .card').first();
    assert.match(await card.textContent(), /Claim 2 KOIN.*Take out 5 VHP/s);

    // Cancel: nothing goes to Kondor.
    await card.locator('button[data-action="claim"]').click();
    await page.waitForSelector('#confirm:not([hidden])');
    assert.match(await page.textContent('#confirm'), /Check before you sign.*Claim the rewards waiting in "Old VHP pool".*Kondor opens twice/s);
    await page.click('#confirm-cancel');
    assert.equal(asked.length, 0);
    assert.match(await page.textContent('#status'), /Nothing was sent/);
    // An open box never survives a new Show stakes (it would point at the old view).
    await card.locator('button[data-action="claim"]').click();
    await page.waitForSelector('#confirm:not([hidden])');
    await page.click('#show');
    await page.waitForSelector('#confirm', { state: 'hidden' });
    await page.waitForFunction(() => /^Done:/.test(document.getElementById('status').textContent));
    assert.equal(asked.length, 0);

    const doIt = async (selector, kind, id, amount = 0n) => {
      const before = asked.length;
      const old = await page.textContent('#status');
      await page.click(selector);
      await page.waitForSelector('#confirm:not([hidden])');
      await page.click('#confirm-go');
      await page.waitForFunction((was) => { const s = document.getElementById('status'); return s.textContent !== was && /Done in block|class="bad"/.test(s.innerHTML); }, old, { timeout: 120_000 })
        .catch(async (e) => { throw new Error(`${e.message}; status: ${await page.textContent('#status')}; errors: ${errors.join(' | ')}`); });
      assert.match(await page.textContent('#status'), /Done in block/);
      assert.equal(asked.length - before, 2, `Kondor was asked twice: the dry run, then the real one (${await page.textContent('#status')})`);
      const tx = asked[asked.length - 1];
      assert.equal(tx.header.payer, A);
      assert.equal(tx.operations.length, 1);
      // What the stand-in got, read from the block's receipt (the block number the page showed).
      const height = Number((await page.textContent('#status')).match(/block (\d+)/)[1]);
      const head = (await provider.call('chain.get_head_info', {})).head_topology;
      const blocks = await provider.call('block_store.get_blocks_by_height', {
        head_block_id: head.id, ancestor_start_height: String(height), num_blocks: 1, return_block: true, return_receipt: true,
      });
      const receipt = blocks.block_items[0].receipt.transaction_receipts.find((x) => x.id === tx.id);
      assert.ok(receipt, 'the signed transaction is in that block');
      assert.ok(!receipt.reverted);
      const c = called({ events: receipt.events }, kind === 3 ? locks : staking);
      assert.equal(c.kind, kind);
      assert.equal(c.id, id);
      assert.equal(c.amount, amount);
    };
    await doIt('#stakes .card button[data-action="claim"]', 1, 1);
    await doIt('#stakes .card button[data-action="unstake"]', 2, 1, 5n * E8);
    await doIt('#locks-out .card button[data-action="unlock"]', 3, 4);
    assert.deepEqual(errors, []);
  });
});
