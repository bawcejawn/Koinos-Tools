// Research item 18 on a real local chain in Docker: how fast can one account send transactions
// back to back today, what stops it, and the proposed client-side approach. Never touches mainnet.
// Not part of "npm test". Run it with:  npm run test:fast-tx   (needs Docker)
// Keys: test accounts come from the local chain kit, made at random when the test runs, memory only.
//
// Blocks are paused while a test fills the mempool (chain.pauseBlocks), so "before the next block"
// is exact, then one block is made with chain.advanceBlocks(1).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Contract, Transaction, utils } from 'koilib';
import { LocalChain, MAINNET_CHAIN_ID } from '../../local-chain/src/index.js';
import { getMana } from '../../koilib-fixes/src/index.js';
import { BackToBackSender, CODES, PENDING_LIMIT, encodeNonce, errorCode, getNonces } from '../src/index.js';

const PROJECT = 'koinos-tools-fast-tx-test';
const RPC_PORT = 8380;
const FINAL_BLOCKS = 60; // the mempool keeps pending Mana held until a block is this deep

test('back-to-back transactions on a local chain', { timeout: 25 * 60_000 }, async (t) => {
  const runDir = mkdtempSync(join(tmpdir(), 'fast-tx-test-'));
  const chain = new LocalChain({ runDir, project: PROJECT, rpcPort: RPC_PORT, log: (m) => t.diagnostic(m) });
  t.after(async () => {
    await chain.stop().catch(() => {});
    rmSync(runDir, { recursive: true, force: true });
  });

  const info = await chain.start();
  assert.notEqual(info.chainId, MAINNET_CHAIN_ID);
  const provider = chain.provider;
  const account = async (grant) => {
    const signer = await chain.newAccount(grant);
    signer.provider = provider;
    return signer;
  };
  const token = (signer) => new Contract({ id: info.testToken.address, abi: utils.tokenAbi, provider, signer });
  const balance = async (address) => BigInt((await token(null).functions.balanceOf({ owner: address })).result?.value ?? '0');
  const transferOp = (from, to, value) => async (tx) => {
    await tx.pushOperation(token(from).functions.transfer, { from: from.getAddress(), to, value });
  };
  // A plain koilib transaction, the way most apps send today (nonce from chain state).
  const koilibSend = async (signer, build, options = {}) => {
    const tx = new Transaction({ signer, provider, options });
    await build(tx);
    await tx.sign();
    return { tx, receipt: await tx.send() };
  };
  const pendingCount = async () => (await provider.call('mempool.get_pending_transactions', { limit: '500' })).pending_transactions?.length ?? 0;
  // The receipts of the block at the head, by payer.
  const headReceipts = async () => {
    const head = await provider.getHeadInfo();
    const { block_items: [item] } = await provider.call('block_store.get_blocks_by_height', {
      head_block_id: head.head_topology.id, ancestor_start_height: head.head_topology.height, num_blocks: 1, return_block: true, return_receipt: true,
    });
    return { height: Number(item.block_height), receipts: item.receipt.transaction_receipts ?? [] };
  };

  const carol = await account({ koin: '1', token: '0' });
  const C = carol.getAddress();

  await t.test('today: koilib\'s second transaction before a block reuses the nonce (code -201)', async () => {
    const alice = await account({ koin: '100', token: '100' });
    await chain.pauseBlocks();
    try {
      await koilibSend(alice, transferOp(alice, C, '1'), { rcLimit: '3000000' });
      const nonces = await getNonces(provider, alice.getAddress());
      assert.equal(nonces.pending, nonces.chain + 1n, 'the mempool knows the pending nonce');
      await assert.rejects(koilibSend(alice, transferOp(alice, C, '1'), { rcLimit: '3000000' }), (e) => errorCode(e) === CODES.invalid_nonce);
      // The node accepts it with the pending nonce + 1 (shipped in koinos chain v1.4 and mempool v1.5).
      await koilibSend(alice, transferOp(alice, C, '1'), { rcLimit: '3000000', nonce: encodeNonce(nonces.next) });
      // A gap in the nonces is refused.
      await assert.rejects(
        koilibSend(alice, transferOp(alice, C, '1'), { rcLimit: '3000000', nonce: encodeNonce(nonces.next + 2n) }),
        (e) => errorCode(e) === CODES.invalid_nonce,
      );
      // A dry run is checked against the chain nonce, not the pending one.
      const dryRun = async (nonce) => {
        const tx = new Transaction({ signer: alice, provider, options: { rcLimit: '3000000', nonce: encodeNonce(nonce) } });
        await transferOp(alice, C, '1')(tx);
        await tx.sign();
        return tx.send({ broadcast: false });
      };
      await assert.rejects(dryRun(nonces.next + 1n), (e) => errorCode(e) === CODES.invalid_nonce);
      assert.ok((await dryRun(nonces.chain + 1n)).rc_used);
      assert.equal(await pendingCount(), 2);
    } finally {
      await chain.advanceBlocks(1);
      chain.resumeBlocks();
    }
    const { receipts } = await headReceipts();
    assert.equal(receipts.length, 2);
    assert.ok(receipts.every((r) => !r.reverted));
  });

  await t.test('today: at most 10 transactions per account wait for a block (code -206)', async () => {
    const alice = await account({ koin: '100', token: '100' });
    await chain.pauseBlocks();
    try {
      const { next } = await getNonces(provider, alice.getAddress());
      for (let i = 0n; i < BigInt(PENDING_LIMIT); i++) {
        await koilibSend(alice, transferOp(alice, C, '1'), { rcLimit: '3000000', nonce: encodeNonce(next + i) });
      }
      await assert.rejects(
        koilibSend(alice, transferOp(alice, C, '1'), { rcLimit: '3000000', nonce: encodeNonce(next + BigInt(PENDING_LIMIT)) }),
        (e) => errorCode(e) === CODES.pending_limit,
      );
    } finally {
      await chain.advanceBlocks(1);
      chain.resumeBlocks();
    }
    const { receipts } = await headReceipts();
    assert.equal(receipts.length, PENDING_LIMIT, 'all ten went into one block');
  });

  await t.test('today: Mana stays held for 60 blocks after the block, on top of the Mana really used', async () => {
    const alice = await account({ koin: '100', token: '100' });
    const A = alice.getAddress();
    await chain.pauseBlocks();
    try {
      const { next } = await getNonces(provider, A);
      for (let i = 0n; i < 3n; i++) await koilibSend(alice, transferOp(alice, C, '1'), { rcLimit: '5000000', nonce: encodeNonce(next + i) });
      assert.equal((await getMana(provider, A)).reserved, 15_000_000n);
    } finally {
      await chain.advanceBlocks(1);
      chain.resumeBlocks();
    }
    const included = (await headReceipts()).height;
    const after = await getMana(provider, A);
    assert.ok(after.mana < 10_000_000_000n, 'the Mana really used is already taken from the account');
    assert.equal(after.reserved, 15_000_000n, 'and the whole limits are still held');
    // Measured: held until the block is 60 deep, then released.
    await chain.pauseBlocks();
    try {
      const height = async () => Number((await provider.getHeadInfo()).head_topology.height);
      await chain.advanceBlocks(included + FINAL_BLOCKS - 1 - (await height()));
      assert.equal(await height(), included + FINAL_BLOCKS - 1);
      assert.equal((await getMana(provider, A)).reserved, 15_000_000n, 'still held 59 blocks later');
      await chain.advanceBlocks(2);
      assert.equal((await getMana(provider, A)).reserved, 0n, 'released once the block is final');
    } finally {
      chain.resumeBlocks();
    }
  });

  await t.test('today: transactions are checked against the last block, not against pending ones', async () => {
    const alice = await account({ koin: '100', token: '100' });
    const bob = await account({ koin: '100', token: '0' });
    const A = alice.getAddress();
    await chain.pauseBlocks();
    try {
      // Bob can't pass on tokens that are still on their way to him: refused, nothing sent.
      await koilibSend(alice, transferOp(alice, bob.getAddress(), toUnits('5')), { rcLimit: '3000000' });
      await assert.rejects(koilibSend(bob, transferOp(bob, C, toUnits('5')), { rcLimit: '3000000' }), /insufficient balance/);
      // Alice spends the same tokens twice: both are accepted, the second fails in the block.
      const { next } = await getNonces(provider, A);
      await koilibSend(alice, transferOp(alice, C, toUnits('90')), { rcLimit: '3000000', nonce: encodeNonce(next) });
      await koilibSend(alice, transferOp(alice, C, toUnits('90')), { rcLimit: '3000000', nonce: encodeNonce(next + 1n) });
      assert.equal(await pendingCount(), 3);
    } finally {
      await chain.advanceBlocks(1);
      chain.resumeBlocks();
    }
    const { receipts } = await headReceipts();
    const fromAlice = receipts.filter((r) => r.payer === A);
    assert.equal(fromAlice.length, 3);
    assert.deepEqual(fromAlice.map((r) => Boolean(r.reverted)), [false, false, true], 'the double spend reverted in the block');
    assert.ok(BigInt(fromAlice[2].rc_used) > 0n, 'and still paid Mana');
    assert.equal(await balance(A), BigInt(toUnits('5')));
  });

  await t.test('proposed: BackToBackSender sends 10 independent transactions into one block', async () => {
    const alice = await account({ koin: '100', token: '100' });
    const A = alice.getAddress();
    const before = await balance(C);
    const sender = new BackToBackSender({ provider, signer: alice });
    await chain.pauseBlocks();
    let results;
    try {
      const started = Date.now();
      results = await Promise.all(Array.from({ length: PENDING_LIMIT }, () => sender.send(transferOp(alice, C, '1'))));
      t.diagnostic(`10 transactions accepted by the node in ${Date.now() - started} ms, before any new block`);
      assert.equal(await pendingCount(), PENDING_LIMIT);
      assert.ok(results.every((r) => r.reverted === false));
      const held = (await getMana(provider, A)).reserved;
      const limits = results.reduce((sum, r) => sum + r.rcLimit, 0n);
      assert.equal(held, limits, 'the mempool holds only the small limits');
      assert.ok(held < 30_000_000n, `held ${held} rc (0.3 Mana at most)`);
      // An 11th is refused in plain words, nothing sent.
      await assert.rejects(sender.send(transferOp(alice, C, '1')), { kind: 'pending_limit' });
    } finally {
      await chain.advanceBlocks(1);
      chain.resumeBlocks();
    }
    const { receipts } = await headReceipts();
    const fromAlice = receipts.filter((r) => r.payer === A);
    assert.equal(fromAlice.length, PENDING_LIMIT, 'all ten in one block');
    assert.ok(fromAlice.every((r) => !r.reverted && BigInt(r.rc_used) <= BigInt(r.rc_limit)));
    assert.equal(await balance(C), before + 10n);
    // The next batch can go right away: the held Mana is small enough.
    const more = await sender.send(transferOp(alice, C, '1'));
    await more.transaction.wait('byBlock', 30_000);
    assert.equal(await balance(C), before + 11n);
  });
});

// Whole test tokens to the token's units (8 decimals).
function toUnits(whole) {
  return utils.parseUnits(whole, 8);
}
