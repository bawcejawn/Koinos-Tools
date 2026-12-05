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
