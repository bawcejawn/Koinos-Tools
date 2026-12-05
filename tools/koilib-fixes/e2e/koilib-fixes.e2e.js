// Checks the koilib fixes on a real local chain in Docker. Never touches mainnet.
// Not part of "npm test". Run it with:  npm run test:koilib-fixes   (needs Docker)
// Keys: test accounts come from the local chain kit, made at random when the test runs, memory only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Contract, Transaction, utils } from 'koilib';
import { LocalChain, MAINNET_CHAIN_ID } from '../../local-chain/src/index.js';
import {
  TimeoutProvider,
  SubmitUnknownError,
  explainError,
  estimateMana,
  getMana,
  sendWithManaEstimate,
  suggestRcLimit,
} from '../src/index.js';

const PROJECT = 'koinos-tools-koilib-fixes-test';
const RPC_PORT = 8300;
const RESERVE_BLOCKS = 61; // the mempool holds Mana until a block is final (60 blocks)

test('koilib fixes on a local chain', { timeout: 20 * 60_000 }, async (t) => {
  const runDir = mkdtempSync(join(tmpdir(), 'koilib-fixes-test-'));
  const chain = new LocalChain({ runDir, project: PROJECT, rpcPort: RPC_PORT, log: (m) => t.diagnostic(m) });

  // A node that accepts connections and never answers, to prove the time limit and failover.
  const sockets = new Set();
  const blackHole = createServer(() => {});
  blackHole.on('connection', (s) => sockets.add(s));
  await new Promise((r) => blackHole.listen(0, '127.0.0.1', r));
  const deadNode = `http://127.0.0.1:${blackHole.address().port}`;

  t.after(async () => {
    for (const s of sockets) s.destroy();
    blackHole.close();
    await chain.stop().catch(() => {});
    rmSync(runDir, { recursive: true, force: true });
  });

  const info = await chain.start();
  assert.notEqual(info.chainId, MAINNET_CHAIN_ID);

  // Everything below goes through TimeoutProvider, so the real node is used through the fix.
  const provider = new TimeoutProvider(chain.rpcUrl, { readMs: 5000 });
  assert.equal(await provider.getChainId(), info.chainId);

  const alice = await chain.newAccount({ koin: '100', token: '10' });
  const bob = await chain.newAccount({ koin: '1', token: '0' });
  alice.provider = provider;
  const A = alice.getAddress();
  const token = new Contract({ id: info.testToken.address, abi: utils.tokenAbi, provider, signer: alice });

  const transfer = async (value = '1000', options) => {
    const tx = new Transaction({ signer: alice, provider, options });
    await tx.pushOperation(token.functions.transfer, { from: A, to: bob.getAddress(), value });
    return tx;
  };

  await t.test('the problem: koilib\'s default limit blocks the next transaction (code 104)', async () => {
    const first = await transfer();
    await first.send(); // koilib default: the limit is all of alice's Mana
    await first.wait('byBlock', 30_000);
    const { mana, reserved } = await getMana(provider, A);
    assert.ok(reserved >= mana, `whole Mana held: reserved ${reserved}, mana ${mana}`);
    const second = await transfer();
    await assert.rejects(second.send(), (e) => {
      assert.match(e.message, /insufficient pending account resources/);
      assert.equal(explainError(e).kind, 'mana_reserved');
      return true;
    });
    // The estimate also says so, without sending anything.
    const nonceBefore = await provider.getNonce(A);
    await assert.rejects(estimateMana(await transfer()), { name: 'ManaError', kind: 'mana_reserved' });
    assert.equal(await provider.getNonce(A), nonceBefore);
    await chain.advanceBlocks(RESERVE_BLOCKS);
    assert.equal((await getMana(provider, A)).reserved, 0n);
  });

  await t.test('the fix: estimated limits let transactions go back to back', async () => {
    const results = [];
    for (let i = 0; i < 3; i++) {
      const tx = await transfer(String(1000 + i));
      const { receipt, estimate } = await sendWithManaEstimate(tx);
      await tx.wait('byBlock', 30_000);
      results.push({ receipt, estimate });
      assert.equal(receipt.reverted ?? false, false);
      // The real use is close to the dry run, and always under the limit.
      const used = BigInt(receipt.rc_used);
      assert.ok(used <= estimate.rcLimit, `used ${used} over limit ${estimate.rcLimit}`);
      assert.equal(BigInt(receipt.rc_limit), estimate.rcLimit);
      assert.equal(estimate.rcLimit, suggestRcLimit(estimate.rcUsed));
      assert.ok(estimate.rcLimit < estimate.mana / 1000n, 'the limit is a tiny part of the Mana');
    }
    const { reserved } = await getMana(provider, A);
    const limits = results.reduce((sum, r) => sum + r.estimate.rcLimit, 0n);
    assert.equal(reserved, limits, 'the mempool holds only the three small limits');
    t.diagnostic(`token transfer: dry run ${results[0].estimate.rcUsed} rc, real ${results[0].receipt.rc_used} rc, limit ${results[0].estimate.rcLimit} rc`);
  });

  await t.test('a transfer the contract refuses is caught by the dry run and never sent', async () => {
    const nonceBefore = await provider.getNonce(A);
    const tx = await transfer('999999999999999');
    await assert.rejects(estimateMana(tx), (e) => {
      assert.equal(e.explained.kind, 'reverted');
      assert.match(e.explained.reason, /insufficient balance/);
      return true;
    });
    assert.deepEqual(tx.transaction.signatures, []);
    assert.equal(await provider.getNonce(A), nonceBefore);
  });

  await t.test('an account with too little Mana gets a clear error', async () => {
    const poor = await chain.newAccount({ koin: '0.001', token: '1' }); // 100,000 rc, a transfer needs ~350,000
    poor.provider = provider;
    const tx = new Transaction({ signer: poor, provider });
    await tx.pushOperation(token.functions.transfer, { from: poor.getAddress(), to: A, value: '1' });
    await assert.rejects(estimateMana(tx), { name: 'ManaError', kind: 'out_of_mana' });
    assert.deepEqual(tx.transaction.signatures, []);
  });

  await t.test('a hanging node times out and reads fail over to the real node', async () => {
    const p = new TimeoutProvider([deadNode, chain.rpcUrl], { readMs: 500 });
    const started = Date.now();
    const head = await p.getHeadInfo();
    assert.ok(Number(head.head_topology.height) > 0);
    assert.ok(Date.now() - started < 5000);
    assert.equal(p.rpcNodes[p.currentNodeId], chain.rpcUrl);
  });

  await t.test('a submit to a hanging node is not resent to the next node', async () => {
    const p = new TimeoutProvider([deadNode, chain.rpcUrl], { readMs: 5000, submitMs: 500 });
    const tx = await transfer('7');
    await estimateMana(tx);
    await tx.sign();
    const nonceBefore = await provider.getNonce(A);
    await assert.rejects(p.sendTransaction(tx.transaction), (e) => e instanceof SubmitUnknownError && e.txId === tx.transaction.id);
    await chain.advanceBlocks(2);
    // It never reached the real node.
    assert.equal(await provider.getNonce(A), nonceBefore);
    const { transactions } = await provider.getTransactionsById([tx.transaction.id]).catch(() => ({ transactions: [] }));
    assert.equal((transactions ?? []).length, 0);
  });
});
