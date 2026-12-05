import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MAINNET_KOIN, READ_METHODS, addressBytes, balanceOfArgs, blockTransactions, decodeUint64Field1, readAccount, readRecentTransactions, rpcCall } from '../src/chain.js';

const ADDR = '12Y5vW6gk8GceH53YfRkRre2Rrcsgw7Naq'; // the mainnet VHP contract: a well-formed public address

// A fake node: answers by method name.
function fakeNode(handlers, calls = []) {
  return async (url, init) => {
    const { method, params } = JSON.parse(init.body);
    calls.push({ url, method, params });
    const h = handlers[method];
    if (!h) return new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, error: { code: -32601, message: 'method not found' } }));
    const out = await h(params, url);
    if (out instanceof Response) return out;
    return new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result: out }));
  };
}

const b64u = (bytes) => Buffer.from(bytes).toString('base64url');
const varint = (n) => {
  const out = [];
  let v = BigInt(n);
  do {
    let b = Number(v & 0x7fn);
    v >>= 7n;
    if (v) b |= 0x80;
    out.push(b);
  } while (v);
  return out;
};

test('addressBytes checks the checksum and refuses typos in plain words', async () => {
  const bytes = await addressBytes(ADDR);
  assert.equal(bytes.length, 25);
  assert.equal(bytes[0], 0);
  await assert.rejects(addressBytes(`${ADDR.slice(0, -1)}${ADDR.endsWith('S') ? 'T' : 'S'}`), /typo/);
  await assert.rejects(addressBytes('0xabc'), /not a Koinos address/);
  await assert.rejects(addressBytes(''), /not a Koinos address/);
  await assert.rejects(addressBytes('1111111111111111111111111111'), /wrong length|typo/);
});

test('balanceOfArgs is field 1 with the 25 address bytes', async () => {
  const bytes = await addressBytes(ADDR);
  const args = Buffer.from(balanceOfArgs(bytes), 'base64url');
  assert.equal(args[0], 0x0a);
  assert.equal(args[1], 25);
  // Padded base64, as the node's JSON-RPC needs (any length).
  assert.equal(balanceOfArgs(Uint8Array.from([1, 2])), 'CgIBAg==');
  assert.deepEqual([...args.subarray(2)], [...bytes]);
});

test('decodeUint64Field1: empty, small, the largest uint64, other fields skipped, bad data', () => {
  assert.equal(decodeUint64Field1(new Uint8Array()), 0n);
  assert.equal(decodeUint64Field1(Uint8Array.from([0x08, ...varint(12345)])), 12345n);
  assert.equal(decodeUint64Field1(Uint8Array.from([0x08, ...varint(2n ** 64n - 1n)])), 2n ** 64n - 1n);
  assert.equal(decodeUint64Field1(Uint8Array.from([0x12, 2, 1, 2, 0x08, 7])), 7n);
  assert.throws(() => decodeUint64Field1(Uint8Array.from([0x08, 0x80])), /cut-off/);
  assert.throws(() => decodeUint64Field1(Uint8Array.from([0x12, 9, 1])), /cut-off/);
  assert.throws(() => decodeUint64Field1(Uint8Array.from([0x0b])), /unexpected/);
});

test('rpcCall: only read methods; node errors, HTTP errors, timeouts and junk in plain words', async () => {
  await assert.rejects(rpcCall('http://x', 'chain.submit_transaction', {}), /not a read method/);
  for (const m of READ_METHODS) assert.doesNotMatch(m, /submit|send|sign/);
  await assert.rejects(rpcCall('http://x', 'chain.get_head_info', {}, { fetchImpl: fakeNode({}) }), (e) => e.kind === 'chain' && /method not found/.test(e.message));
  await assert.rejects(rpcCall('http://x', 'chain.get_head_info', {}, { fetchImpl: async () => new Response('no', { status: 502 }) }), (e) => e.kind === 'http');
  await assert.rejects(rpcCall('http://x', 'chain.get_head_info', {}, { fetchImpl: async () => new Response('<html>') }), (e) => e.kind === 'bad-answer');
  await assert.rejects(rpcCall('http://x', 'chain.get_head_info', {}, { fetchImpl: async () => { throw new Error('ECONNREFUSED'); } }), (e) => e.kind === 'network');
  const never = (url, init) => new Promise((_, reject) => init.signal.addEventListener('abort', () => reject(new Error('aborted'))));
  await assert.rejects(rpcCall('http://x', 'chain.get_head_info', {}, { fetchImpl: never, timeoutMs: 20 }), (e) => e.kind === 'timeout');
});

test('readAccount reads KOIN, Mana and held Mana', async () => {
  const calls = [];
  const fetchImpl = fakeNode({
    'chain.read_contract': () => ({ result: b64u([0x08, ...varint(250n * 100_000_000n)]) }),
    'chain.get_account_rc': () => ({ rc: '12345' }),
    'mempool.get_reserved_account_rc': () => ({ rc: '45' }),
  }, calls);
  const acc = await readAccount('http://node', ` ${ADDR} `, { fetchImpl });
  assert.deepEqual(acc, { address: ADDR, koin: 25_000_000_000n, mana: 12345n, reserved: 45n });
  // Real nodes pad their base64 answers with "=" (found on a local chain): still read.
  const padded = fakeNode({
    'chain.read_contract': () => ({ result: `${b64u([0x08, ...varint(5n)])}==` }),
    'chain.get_account_rc': () => ({ rc: '1' }),
  });
  assert.equal((await readAccount('http://node', ADDR, { fetchImpl: padded })).koin, 5n);
  const read = calls.find((c) => c.method === 'chain.read_contract');
  assert.equal(read.params.contract_id, MAINNET_KOIN);
  assert.equal(read.params.entry_point, 0x5c721497);
});

test('readAccount: empty answers are 0; a node without the mempool call still works; bad numbers refused', async () => {
  const empty = await readAccount('http://node', ADDR, { fetchImpl: fakeNode({ 'chain.read_contract': () => ({}), 'chain.get_account_rc': () => ({}) }) });
  assert.deepEqual([empty.koin, empty.mana, empty.reserved], [0n, 0n, 0n]);
  await assert.rejects(readAccount('http://node', ADDR, { fetchImpl: fakeNode({ 'chain.read_contract': () => ({}), 'chain.get_account_rc': () => ({ rc: '-5' }), 'mempool.get_reserved_account_rc': () => ({}) }) }), /bad Mana/);
  await assert.rejects(readAccount('http://node', ADDR, { fetchImpl: fakeNode({ 'chain.read_contract': () => ({ result: '!!' }), 'chain.get_account_rc': () => ({}), 'mempool.get_reserved_account_rc': () => ({}) }) }), /bad data/);
  // A typo never reaches the node.
  const calls = [];
  await assert.rejects(readAccount('http://node', `${ADDR.slice(0, -1)}X`, { fetchImpl: fakeNode({}, calls) }), /typo|not a Koinos/);
  assert.equal(calls.length, 0);
});

test('blockTransactions pairs transactions with receipts', () => {
  const item = {
    block_height: '100',
    block: { transactions: [
      { id: '0xaa', header: { payer: ADDR }, operations: [{ call_contract: { contract_id: MAINNET_KOIN, entry_point: 670398154 } }] },
      { id: '0xbb', header: { payer: ADDR }, operations: [] },
    ] },
    receipt: { transaction_receipts: [{ id: '0xaa', rc_used: '355050' }, { id: '0xbb', rc_used: '9', reverted: true }] },
  };
  const b = blockTransactions(item);
  assert.equal(b.height, 100);
  assert.deepEqual(b.transactions.map((t) => [t.id, t.rcUsed, t.reverted]), [['0xaa', 355050n, false], ['0xbb', 9n, true]]);
  assert.deepEqual(blockTransactions({ block_height: '5', block: {} }).transactions, []);
  assert.throws(() => blockTransactions({ block_height: 'x' }), /bad block height/);
});

test('readRecentTransactions asks in parts of 1,000 blocks from one head', async () => {
  const asked = [];
  const fetchImpl = fakeNode({
    'chain.get_head_info': () => ({ head_topology: { id: '0xhead', height: '2500' } }),
    'block_store.get_blocks_by_height': (p) => {
      asked.push([p.head_block_id, p.ancestor_start_height, p.num_blocks, p.return_receipt]);
      return { block_items: Array.from({ length: p.num_blocks }, (_, i) => ({ block_height: String(p.ancestor_start_height + i), block: {}, receipt: {} })) };
    },
  });
  const r = await readRecentTransactions('http://node', { count: 2200, fetchImpl });
  assert.equal(r.headHeight, 2500);
  assert.equal(r.blocks.length, 2200);
  assert.deepEqual(asked, [['0xhead', 301, 1000, true], ['0xhead', 1301, 1000, true], ['0xhead', 2301, 200, true]]);
  const small = await readRecentTransactions('http://node', { count: 1, fetchImpl });
  assert.equal(small.blocks.length, 1);
});
