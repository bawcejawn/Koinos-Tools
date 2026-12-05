import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  blockRewards, MAINNET, readBalance, readConsensusParameters, readNetwork, readSystemAddresses, readTotalSupply, rpcCall, READ_METHODS,
} from '../src/chain.js';
import { DEFAULT_STATE, FUND, PRODUCERS, fakeFetch, pobMint } from './fake-node.js';

const url = 'http://fake';

test('only read methods can be called', async () => {
  assert.deepEqual([...READ_METHODS].sort(), ['block_store.get_blocks_by_height', 'chain.get_chain_id', 'chain.get_head_info', 'chain.invoke_system_call', 'chain.read_contract']);
  await assert.rejects(rpcCall(url, 'chain.submit_transaction', {}, { fetchFn: fakeFetch() }), /not a read method/);
});

test('reads supplies, balances and PoB settings in the real protobuf shapes', async () => {
  const fetchFn = fakeFetch();
  assert.equal(await readTotalSupply(url, MAINNET.koin, { fetchFn }), DEFAULT_STATE.koinSupply);
  assert.equal(await readBalance(url, MAINNET.vhp, PRODUCERS[1], { fetchFn }), DEFAULT_STATE.vhp[PRODUCERS[1]]);
  assert.equal(await readBalance(url, MAINNET.vhp, FUND, { fetchFn }), 0n);
  assert.deepEqual(await readConsensusParameters(url, MAINNET.pob, { fetchFn }), DEFAULT_STATE.params);
  assert.deepEqual(await readSystemAddresses(url, { fetchFn }), MAINNET);
});

test('a typo in an address is caught before asking the node', async () => {
  const calls = [];
  await assert.rejects(readBalance(url, MAINNET.vhp, `${PRODUCERS[0].slice(0, -1)}z`, { fetchFn: fakeFetch(DEFAULT_STATE, calls) }), /not a Koinos address/);
  assert.equal(calls.length, 0);
});

test('call arguments are padded base64 (the node refuses unpadded ones)', async () => {
  const calls = [];
  await readBalance(url, MAINNET.vhp, PRODUCERS[0], { fetchFn: fakeFetch(DEFAULT_STATE, calls) });
  assert.equal(calls[0].params.args.length % 4, 0);
});

test('readNetwork: producers, their VHP and the fund, from the newest blocks', async () => {
  const calls = [];
  const d = await readNetwork(url, { blocks: 1200, fetchFn: fakeFetch(DEFAULT_STATE, calls) });
  assert.equal(d.blocks.length, 1000); // only 1000 blocks exist
  assert.equal(d.fund, true);
  assert.deepEqual(d.producers.map((p) => p.address).sort(), [...PRODUCERS].sort());
  assert.equal(d.producers.reduce((s, p) => s + p.blocks, 0), 1000);
  for (const p of d.producers) assert.equal(p.vhp, DEFAULT_STATE.vhp[p.address]);
  // Blocks are asked for in parts of at most 1,000, and every call is a read.
  assert.ok(calls.filter((c) => c.method === 'block_store.get_blocks_by_height').every((c) => c.params.num_blocks <= 1000));
  assert.ok(calls.every((c) => READ_METHODS.has(c.method)));
  const b = d.blocks[0];
  const mint = pobMint(DEFAULT_STATE);
  assert.deepEqual(b.minted, [{ address: b.signer, value: mint.producer }, { address: FUND, value: mint.fund }]);
  assert.deepEqual(b.vhpBurned, [{ address: b.signer, value: mint.back }]);
});

test('blockRewards ignores events from other contracts and odd names', () => {
  const r = blockRewards({
    block_height: '5',
    block: { header: { timestamp: '1', signer: PRODUCERS[0] } },
    receipt: { events: [{ source: 'someone-else', name: 'koinos.contracts.token.mint_event', data: '' }, { source: MAINNET.koin, name: 'transfer_event', data: '' }] },
  }, MAINNET);
  assert.deepEqual(r.minted, []);
  assert.equal(r.height, 5);
});

test('node problems become plain errors', async () => {
  const fail = (status, body) => async () => new Response(body, { status });
  await assert.rejects(rpcCall(url, 'chain.get_chain_id', {}, { fetchFn: fail(500, '') }), /HTTP 500/);
  await assert.rejects(rpcCall(url, 'chain.get_chain_id', {}, { fetchFn: fail(200, 'nope') }), /not JSON/);
  await assert.rejects(rpcCall(url, 'chain.get_chain_id', {}, { fetchFn: async () => { throw new Error('x'); } }), /could not connect/);
  let n = 0;
  const busy = async () => (n++ < 2 ? new Response('', { status: 429 }) : new Response(JSON.stringify({ result: { chain_id: 'x' } })));
  assert.deepEqual(await rpcCall(url, 'chain.get_chain_id', {}, { fetchFn: busy, sleep: async () => {} }), { chain_id: 'x' });
  const bad = { ...DEFAULT_STATE, params: { ...DEFAULT_STATE.params, blockIntervalMs: 0n } };
  await assert.rejects(readConsensusParameters(url, MAINNET.pob, { fetchFn: fakeFetch(bad) }), /interval is 0/);
});
