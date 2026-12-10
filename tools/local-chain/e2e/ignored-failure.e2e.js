// Settles the audit's open question (AB-001, AB-014, AB-028, AB-029) on a real local chain: when a called contract
// writes to its storage and then ends in a failure, and the contract that called it ignores that failure, does
// Koinos keep the write? The answer decides whether a "busy" flag stored before a failure can stick forever.
// The test contract is TEST ONLY (tools/escrow/e2e/contracts/ignore-fail) and never goes anywhere but a local chain.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Contract, Transaction, utils } from 'koilib';
import { LocalChain, MAINNET_CHAIN_ID } from '../src/index.js';
import { buildTestContract } from '../../escrow/e2e/build-test-contracts.js';
import { IGNORE_FAIL_ABI } from '../../escrow/e2e/contracts/ignore-fail/abi.js';

const PROJECT = 'koinos-tools-ignored-failure-test';
const RPC_PORT = 8590;

test('an ignored failure on a local chain', { timeout: 20 * 60_000 }, async (t) => {
  const runDir = mkdtempSync(join(tmpdir(), 'ignored-failure-test-'));
  const chain = new LocalChain({ runDir, project: PROJECT, rpcPort: RPC_PORT, log: (m) => t.diagnostic(m) });
  t.after(async () => {
    await chain.stop().catch(() => {});
    rmSync(runDir, { recursive: true, force: true });
  });
  const info = await chain.start();
  assert.notEqual(info.chainId, MAINNET_CHAIN_ID);
  const { provider } = chain;
  const user = await chain.newAccount({ koin: '500', token: '0' });
  user.provider = provider;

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
  const wasm = buildTestContract('ignore-fail');
  const deploy = async () => {
    const key = await chain.newAccount({ koin: '500', token: '0' });
    key.provider = provider;
    const upload = { upload_contract: { contract_id: key.getAddress(), bytecode: utils.encodeBase64url(wasm), abi: JSON.stringify(IGNORE_FAIL_ABI) } };
    assert.equal(await raw(key, [upload]), 'ok');
    return key.getAddress();
  };
  const caller = await deploy();
  const target = await deploy();
  const c = (id) => new Contract({ id, abi: IGNORE_FAIL_ABI, provider });
  const count = async () => Number((await c(target).functions.get_count({})).result?.value ?? 0);
  const ignoring = async (how) => {
    const inner = (await c(target).functions.poke({ how }, { onlyOperation: true })).operation.call_contract;
    return (await c(caller).functions.call_ignore({ target, entry: inner.entry_point, args: inner.args }, { onlyOperation: true })).operation;
  };

  await t.test('a call that works keeps its write', async () => {
    assert.equal(await raw(user, [await ignoring(0)]), 'ok');
    assert.equal(await count(), 1);
  });

  let kept;
  await t.test('a failure (System.fail) that the caller ignores: the transaction goes through', async () => {
    assert.equal(await raw(user, [await ignoring(1)]), 'ok');
    kept = (await count()) === 2;
    t.diagnostic(kept ? 'Koinos KEEPS the failed call\'s storage write' : 'Koinos UNDOES the failed call\'s storage write');
  });

  await t.test('a reversion (System.revert, and System.require) undoes the whole transaction, whatever the caller does', async () => {
    const before = await count();
    assert.match(await raw(user, [await ignoring(2)]), /revert|poke reverted on purpose/);
    assert.equal(await count(), before);
  });

  // Measured 2026-12-09: Koinos KEEPS the write. So a contract must never end in a failure after it stores a lock
  // or a half-done change: every contract here takes its busy lock per transaction (it stores the transaction id,
  // so a lock left by an earlier transaction never blocks) and exits with System.revert once the lock is taken.
  // If this ever changes, the comments in those contracts need re-reading.
  await t.test('the answer: Koinos keeps a failed call\'s storage write when the caller ignores the failure', () => {
    assert.equal(kept, true);
  });
});
