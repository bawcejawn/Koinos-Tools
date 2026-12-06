import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LocalChain } from '../src/local-chain.js';

// LocalChain with Docker replaced by fakes that record what was called.
function fakeChain(t, overrides = {}) {
  const runDir = mkdtempSync(join(tmpdir(), 'lc-life-'));
  t.after(() => rmSync(runDir, { recursive: true, force: true }));
  const calls = [];
  const docker = {
    checkDocker: async () => ({ ok: true }),
    isPortFree: async () => true,
    ensureDescriptors: async () => {},
    ensureMetadataContract: async () => join(runDir, 'not-read-in-these-tests.wasm'),
    composeUp: async () => { calls.push('up'); },
    composeDown: async () => { calls.push('down'); },
    ...overrides,
  };
  const chain = new LocalChain({ runDir, project: 'koinos-tools-unit', rpcPort: 1, docker });
  return { chain, calls, runDir };
}

test('a Docker problem stops start() before anything runs', async (t) => {
  const { chain, calls } = fakeChain(t, { checkDocker: async () => ({ ok: false, problem: 'Docker is not running.' }) });
  await assert.rejects(chain.start(), /Docker is not running/);
  assert.deepEqual(calls, []);
});

test('a busy port stops start() with a plain message', async (t) => {
  const { chain, calls } = fakeChain(t, { isPortFree: async () => false });
  await assert.rejects(chain.start(), /Port 1 is already in use/);
  assert.deepEqual(calls, []);
});

test('Ctrl+C while the containers start: start() gives up and removes them', async (t) => {
  let chain;
  ({ chain } = fakeChain(t, {
    composeUp: async () => { calls.push('up'); chain.running = false; }, // the signal arrives during "up"
    composeDown: async () => { calls.push('down'); },
  }));
  const calls = [];
  await assert.rejects(chain.start(), /stopped while starting/);
  assert.deepEqual(calls, ['up', 'down']);
  assert.equal(chain.genesis, undefined, 'keys are forgotten');
});

test('a failure while starting removes the containers and forgets the keys', async (t) => {
  const { chain, calls, runDir } = fakeChain(t, { composeUp: async () => { calls.push('up'); throw new Error('pull failed'); } });
  await assert.rejects(chain.start(), /pull failed/);
  assert.deepEqual(calls, ['up', 'down']);
  assert.equal(chain.genesis, undefined);
  // Only the public genesis data was written.
  assert.deepEqual(readdirSync(runDir), ['genesis_data.json']);
});

test('pauseBlocks stops automatic blocks only; advanceBlocks still makes them', async (t) => {
  const { chain } = fakeChain(t);
  const submitted = [];
  chain.provider = {
    getHeadInfo: async () => ({ head_topology: { height: String(submitted.length) }, head_block_time: '1' }),
    call: async () => ({ pending_transactions: [] }),
    submitBlock: async (block) => { submitted.push(block.header.height); },
  };
  chain.genesis = { prepareBlock: async (b) => b, signBlock: async (b) => b };
  await chain.pauseBlocks();
  assert.equal(await chain.produceBlock({ auto: true }), null);
  assert.deepEqual(submitted, []);
  await chain.advanceBlocks(2);
  assert.deepEqual(submitted, ['1', '2']);
  chain.resumeBlocks();
  assert.deepEqual(await chain.produceBlock({ auto: true }), { height: 3, transactions: 0 });
});

test('a block holds only the pending transactions that fit in the chain\'s limits, oldest first', async (t) => {
  const { chain } = fakeChain(t);
  const blocks = [];
  const tx = (id, compute) => ({ transaction: { id }, compute_bandwidth_used: String(compute), disk_storage_used: '10', network_bandwidth_used: '100' });
  let pending = [tx('a', 40), tx('b', 40), tx('c', 40), tx('d', 5)];
  chain.provider = {
    getHeadInfo: async () => ({ head_topology: { height: String(blocks.length) }, head_block_time: '1' }),
    call: async (method) => {
      if (method === 'chain.get_resource_limits') return { resource_limit_data: { compute_bandwidth_limit: '100', disk_storage_limit: '1000', network_bandwidth_limit: '1000' } };
      return { pending_transactions: pending };
    },
    submitBlock: async (block) => {
      const ids = block.transactions.map((x) => x.id);
      blocks.push(ids);
      pending = pending.filter((p) => !ids.includes(p.transaction.id));
    },
  };
  chain.genesis = { prepareBlock: async (b) => b, signBlock: async (b) => b };
  assert.deepEqual(await chain.produceBlock(), { height: 1, transactions: 2 });
  assert.deepEqual(await chain.produceBlock(), { height: 2, transactions: 2 });
  assert.deepEqual(blocks, [['a', 'b'], ['c', 'd']]);
  // One transaction bigger than a block still goes in, alone, so the chain gives its answer.
  pending = [tx('huge', 500), tx('e', 1)];
  assert.deepEqual(await chain.produceBlock(), { height: 3, transactions: 1 });
  assert.deepEqual(blocks.at(-1), ['huge']);
});

test('a transaction the chain refuses at block time is left out (as a real producer does) and never tried again', async (t) => {
  const { chain } = fakeChain(t);
  const blocks = [];
  const id = (c) => `0x1220${c.repeat(64)}`;
  const tx = (c) => ({ transaction: { id: id(c) }, compute_bandwidth_used: '1', disk_storage_used: '1', network_bandwidth_used: '1' });
  const pending = [tx('a'), tx('b'), tx('c')];
  chain.provider = {
    getHeadInfo: async () => ({ head_topology: { height: String(blocks.length) }, head_block_time: '1' }),
    call: async (method) => (method === 'chain.get_resource_limits' ? { resource_limit_data: {} } : { pending_transactions: pending }),
    submitBlock: async (block) => {
      const ids = block.transactions.map((x) => x.id);
      if (ids.includes(id('b'))) throw new Error(JSON.stringify({ error: 'account 1x has not authorized transaction', code: -200, transaction_id: id('b') }));
      blocks.push(ids);
    },
  };
  chain.genesis = { prepareBlock: async (b) => b, signBlock: async (b) => b };
  assert.deepEqual(await chain.produceBlock(), { height: 1, transactions: 2 });
  assert.deepEqual(blocks, [[id('a'), id('c')]]);
  assert.deepEqual(chain.takeDropped(), [id('b')]);
  assert.deepEqual(chain.takeDropped(), []);
  // Still in the mempool, but not tried again.
  await chain.produceBlock();
  assert.deepEqual(blocks.at(-1), [id('a'), id('c')]);
  // Any other refusal still fails the block.
  chain.provider.submitBlock = async () => { throw new Error('{"error":"bad block","code":-1}'); };
  await assert.rejects(chain.produceBlock(), /bad block/);
});
