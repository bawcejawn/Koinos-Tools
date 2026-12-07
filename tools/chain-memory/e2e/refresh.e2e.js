// The chain memory refresh on a real local chain in Docker: real blocks, a real upload and upgrade, real
// irreversibility. Never touches mainnet. Not part of "npm test". Run it with:
//   npm run test:chain-memory-refresh  (needs Docker)
// The only transactions are uploads to a random test address on the local chain (test keys made at run
// time, in memory only).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Contract } from 'koilib';
import { LocalChain, MAINNET_CHAIN_ID } from '../../local-chain/src/index.js';
import { readOnlyRpc } from '../../token-list/src/chain-scan.js';
import { checkMemory, fillPayers, readMemoryDir, refresh, writeMemoryDir } from '../src/refresh.js';

const PROJECT = 'koinos-tools-chain-memory-test';
const RPC_PORT = 8590;
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');

// The smallest valid .wasm program, with a custom section so each label makes a different program.
function tinyWasm(label) {
  const name = Buffer.from(label);
  return Buffer.concat([Buffer.from([0, 0x61, 0x73, 0x6d, 1, 0, 0, 0, 0, name.length + 1, name.length]), name]);
}

test('chain memory refresh on a local chain', { timeout: 25 * 60_000 }, async (t) => {
  const runDir = mkdtempSync(join(tmpdir(), 'chain-memory-test-'));
  const chain = new LocalChain({ runDir, project: PROJECT, rpcPort: RPC_PORT, log: (m) => t.diagnostic(m) });
  t.after(async () => {
    await chain.stop().catch(() => {});
    rmSync(runDir, { recursive: true, force: true });
  });
  const info = await chain.start();
  assert.notEqual(info.chainId, MAINNET_CHAIN_ID);
  const call = readOnlyRpc(chain.rpcUrl);
  const log = (m) => t.diagnostic(m);

  // A memory that ends at the current block, with nothing in it yet.
  const head = await call('chain.get_head_info', {});
  const start = Number(head.head_topology.height);
  const base = {
    index: { standard: 'koinos-contract-index/1', chainId: info.chainId, scannedTo: start, headId: head.head_topology.id, generatedAt: null, contracts: [] },
    uploads: [],
    progress: { chainId: info.chainId, headId: head.head_topology.id, target: start, next: start + 1, blocksDone: true },
  };
  assert.deepEqual(checkMemory(base, { chainId: info.chainId }), []);

  // Upload a contract, then upgrade it with new code.
  const v1 = tinyWasm('chain-memory-v1');
  const v2 = tinyWasm('chain-memory-v2-longer');
  const contract = await chain.deployContract(v1);
  const address = contract.getId();
  const c2 = new Contract({ id: address, abi: { methods: {} }, provider: chain.provider, signer: contract.signer, bytecode: v2 });
  const { operation } = await c2.deploy({ onlyOperation: true });
  await chain.send([operation], [contract.signer, chain.genesis]);

  // Before the blocks are irreversible, nothing is read past the last irreversible block.
  const early = await refresh(base, { call, log });
  // (a node leaves last_irreversible_block out while it is still 0)
  const lib0 = Number((await call('chain.get_head_info', {})).last_irreversible_block ?? 0);
  assert.ok(early.memory.index.scannedTo <= Math.max(lib0, start), 'never past the last irreversible block');

  // Make the uploads irreversible, then refresh again.
  await chain.advanceBlocks(70);
  const r = await refresh(early.memory, { call, log });
  assert.equal(r.changed, true);
  const row = r.memory.index.contracts.find((c) => c.address === address);
  assert.ok(row, 'the new contract is in the memory');
  assert.equal(row.uploads, 2, 'the upload and the upgrade');
  assert.equal(row.codeSha256, sha(v2), 'the fingerprint of the newest code');
  assert.equal(r.memory.uploads.filter((u) => u.contract === address).length, 2);
  assert.match(r.memory.index.headId, /^0x1220[0-9a-f]{64}$/, 'headId is a real block id');
  assert.deepEqual(checkMemory(r.memory, { chainId: info.chainId, base }), []);

  // Who paid for each upload is kept (item 62), and the backfill reads the same payer from the real
  // transaction store when it is missing.
  const mine = r.memory.uploads.filter((u) => u.contract === address);
  assert.ok(mine.every((u) => /^1[1-9A-HJ-NP-Za-km-z]{25,34}$/.test(u.payer)), 'every new upload names its payer');
  // Each new upload keeps its block's time (item 65), a real time from the last day.
  assert.ok(mine.every((u) => Number.isSafeInteger(u.time) && Math.abs(Date.now() - u.time) < 86_400_000), JSON.stringify(mine.map((u) => u.time)));
  const stripped = { ...r.memory, uploads: r.memory.uploads.map(({ payer, ...u }) => u) };
  // The kit's transaction store can lag the chain: wait until it knows the uploads.
  for (let i = 0; ; i += 1) {
    const known = await call('transaction_store.get_transactions_by_id', { transaction_ids: mine.map((u) => u.tx) }).catch(() => null);
    if ((known?.transactions ?? []).length === mine.length) break;
    if (i >= 60) assert.fail('the transaction store never listed the uploads');
    await new Promise((res) => setTimeout(res, 3000));
  }
  const filled = await fillPayers(stripped, { call, log });
  assert.equal(filled.filled, r.memory.uploads.length);
  assert.deepEqual(filled.memory.uploads.map((u) => u.payer), r.memory.uploads.map((u) => u.payer));

  // Written and read back whole; a second run with nothing new changes nothing.
  writeMemoryDir(join(runDir, 'out'), r.memory);
  const back = readMemoryDir(join(runDir, 'out'));
  assert.deepEqual(back.index.contracts, r.memory.index.contracts);
  const again = await refresh(back, { call, log });
  assert.equal(again.memory.index.contracts.find((c) => c.address === address).uploads, 2, 'nothing counted twice');
});
