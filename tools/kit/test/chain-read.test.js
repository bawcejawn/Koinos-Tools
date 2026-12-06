// The starter kit's read-only client: read calls only, padded base64, checked addresses, node failover,
// plain errors, and the small protobuf and number helpers.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isNetworkError, plainError, OFFLINE } from '../../../site/assets/errors.js';
import {
  ChainError, NETWORKS, READ_METHODS, addressBytes, base58Decode, base58Encode, base64urlToBytes, bytesField, bytesToBase64url,
  concatBytes, createReader, formatUnits, isAddress, parseUnits, readFields, uint64Field, uint64Of,
} from '../src/chain-read.js';

const KOIN = NETWORKS.mainnet.koin; // a real address with a good checksum
const ok = (result) => new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result }));

function fakeFetch(handler, calls = []) {
  return async (url, init) => {
    const body = JSON.parse(init.body);
    calls.push({ url, ...body });
    return handler(url, body, init);
  };
}

test('only read methods: a write is refused before any request', async () => {
  const calls = [];
  const reader = createReader({ fetch: fakeFetch(() => ok({}), calls) });
  for (const m of ['chain.submit_transaction', 'chain.submit_block', 'eth_sendRawTransaction', 'chain.get_head_infox']) {
    await assert.rejects(reader.call(m, {}), (e) => e instanceof ChainError && e.kind === 'refused');
  }
  assert.equal(calls.length, 0);
  for (const m of READ_METHODS) assert.doesNotMatch(m, /submit|upload|send|sign|set_/);
});

test('bytes go to the node as base64url WITH padding (the node refuses unpadded base64)', () => {
  assert.equal(bytesToBase64url(Uint8Array.from([0xfb, 0xff])), '-_8=');
  assert.equal(bytesToBase64url(Uint8Array.from([1])), 'AQ==');
  assert.equal(bytesToBase64url(new Uint8Array()), '');
  // and answers are read padded or not, in both alphabets
  assert.deepEqual([...base64urlToBytes('-_8=')], [0xfb, 0xff]);
  assert.deepEqual([...base64urlToBytes('-_8')], [0xfb, 0xff]);
  assert.deepEqual([...base64urlToBytes('+/8=')], [0xfb, 0xff]);
  assert.throws(() => base64urlToBytes('ab$c'), (e) => e.kind === 'bad-answer');
  assert.throws(() => base64urlToBytes('A'), (e) => e.kind === 'bad-answer');
});

test('addresses: shape and checksum checked, base58 round trip', async () => {
  const bytes = await addressBytes(KOIN);
  assert.equal(bytes.length, 25);
  assert.equal(base58Encode(bytes), KOIN);
  assert.deepEqual([...base58Decode('11')], [0, 0]);
  assert.ok(isAddress(` ${KOIN} `));
  assert.ok(!isAddress('0x12'));
  const typo = KOIN.slice(0, -1) + (KOIN.endsWith('K') ? 'J' : 'K');
  await assert.rejects(addressBytes(typo), /typo/);
  await assert.rejects(addressBytes('hello'), /not a Koinos address/);
  await assert.rejects(addressBytes(''), /not a Koinos address/);
});

test('head info, Mana and a contract read, with the right request', async () => {
  const calls = [];
  const reader = createReader({ fetch: fakeFetch((url, { method }) => {
    if (method === 'chain.get_head_info') return ok({ head_topology: { height: '41649700', id: '0xab' }, head_block_time: '1700000000000', last_irreversible_block: '41649640' });
    if (method === 'chain.get_account_rc') return ok({ rc: '123' });
    if (method === 'chain.read_contract') return ok({ result: bytesToBase64url(uint64Field(1, 4200000000n)) });
    return ok({});
  }, calls) });
  assert.deepEqual(await reader.headInfo(), { height: 41649700, id: '0xab', time: 1700000000000, lastIrreversible: 41649640 });
  assert.equal(await reader.accountRc(KOIN), 123n);
  assert.equal(await reader.balanceOf(KOIN, KOIN), 4200000000n);
  const read = calls.find((c) => c.method === 'chain.read_contract');
  assert.equal(read.params.contract_id, KOIN);
  assert.equal(read.params.entry_point, 0x5c721497);
  // args: field 1 = the owner's 25 bytes, padded base64url
  const args = base64urlToBytes(read.params.args);
  assert.deepEqual([...args.slice(0, 2)], [0x0a, 25]);
  assert.ok(read.params.args.length % 4 === 0);
  assert.equal(calls[0].url, 'https://api.koinos.io');
  assert.equal(calls[0].jsonrpc, '2.0');
});

test('an empty answer is zero (protobuf leaves out zero values)', async () => {
  const reader = createReader({ fetch: fakeFetch(() => ok({})) });
  assert.equal(await reader.balanceOf(KOIN, KOIN), 0n);
  assert.equal(await reader.accountRc(KOIN), 0n);
});

test('a failing node: the next one is tried; when all fail, one plain network message', async () => {
  const calls = [];
  const reader = createReader({ fetch: fakeFetch((url) => {
    if (url === 'https://api.koinos.io') throw new TypeError('Failed to fetch');
    return ok({ head_topology: { height: '5' } });
  }, calls) });
  assert.equal((await reader.headInfo()).height, 5);
  assert.deepEqual(calls.map((c) => c.url), ['https://api.koinos.io', 'https://api.koinosblocks.com']);

  const http = createReader({ fetch: fakeFetch(() => new Response('busy', { status: 503 })) });
  const e = await http.headInfo().catch((x) => x);
  assert.equal(e.kind, 'network');
  assert.match(e.message, /^No node answered/);
  assert.ok(isNetworkError(e));
  assert.equal(plainError(e), OFFLINE);
});

test('the chain saying no is shown at once, not retried on other nodes', async () => {
  const calls = [];
  const reader = createReader({ fetch: fakeFetch(() => new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, error: { message: 'contract does not exist' } })), calls) });
  const e = await reader.call('chain.read_contract', {}).catch((x) => x);
  assert.equal(e.kind, 'chain');
  assert.match(e.message, /The node said: contract does not exist/);
  assert.equal(calls.length, 1);
  assert.ok(!isNetworkError(e));
});

test('a time limit on every call', async () => {
  const slow = (url, body, init) => new Promise((_, reject) => init.signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError'))));
  const reader = createReader({ nodes: ['https://a.example'], timeoutMs: 30, fetch: fakeFetch(slow) });
  const e = await reader.headInfo().catch((x) => x);
  assert.equal(e.kind, 'network');
  assert.match(e.message, /No answer within/);
  assert.equal(plainError(e), OFFLINE);
});

test('bad answers are refused in plain words', async () => {
  const notJson = createReader({ nodes: ['https://a.example'], fetch: fakeFetch(() => new Response('<html>')) });
  await assert.rejects(notJson.headInfo(), (e) => e.kind === 'bad-answer');
  const noResult = createReader({ nodes: ['https://a.example'], fetch: fakeFetch(() => new Response('{"jsonrpc":"2.0","id":1}')) });
  await assert.rejects(noResult.headInfo(), (e) => e.kind === 'bad-answer');
  const badHeight = createReader({ nodes: ['https://a.example'], fetch: fakeFetch(() => ok({ head_topology: { height: 'x' } })) });
  await assert.rejects(badHeight.headInfo(), /bad block height/);
});

test('nodes: https only, or http on this computer; unknown networks refused', () => {
  assert.throws(() => createReader({ nodes: ['http://api.koinos.io'] }), /https/);
  assert.throws(() => createReader({ network: 'testnet' }), /Unknown network/);
  assert.throws(() => createReader({ nodes: [] }), /at least one node/);
  assert.deepEqual(createReader({ network: 'local' }).nodes, ['http://127.0.0.1:8280']);
  assert.equal(createReader({ network: 'local' }).koin, null);
  assert.equal(createReader({ network: 'local', koin: KOIN }).koin, KOIN);
  assert.equal(createReader().koin, KOIN);
});

test('protobuf helpers read what they write', () => {
  const msg = concatBytes(bytesField(1, Uint8Array.from([1, 2, 3])), uint64Field(2, 300n), uint64Field(3, 0xffffffffffffffffn));
  const f = readFields(msg);
  assert.deepEqual([...f[1][0]], [1, 2, 3]);
  assert.equal(f[2][0], 300n);
  assert.equal(uint64Of(msg, 3), 0xffffffffffffffffn);
  assert.equal(uint64Of(new Uint8Array(), 1), 0n);
  assert.throws(() => uint64Field(1, -1n), /out of range/);
  assert.throws(() => readFields(Uint8Array.from([0x0a, 5, 1])), /cut-off/);
  assert.throws(() => readFields(Uint8Array.from([0x0b])), /cannot read/);
});

test('amounts: exact both ways, no floating point', () => {
  assert.equal(formatUnits(123456789n, 8), '1.23456789');
  assert.equal(formatUnits(100000000n, 8), '1');
  assert.equal(formatUnits(5n, 8), '0.00000005');
  assert.equal(formatUnits(0n, 8), '0');
  assert.equal(formatUnits(-150000000n, 8), '-1.5');
  assert.equal(formatUnits(7n, 0), '7');
  assert.equal(formatUnits(18446744073709551615n, 8), '184467440737.09551615');
  assert.equal(parseUnits('1.5', 8), 150000000n);
  assert.equal(parseUnits(' 0.00000001 ', 8), 1n);
  assert.throws(() => parseUnits('1.000000001', 8), /At most 8/);
  for (const bad of ['', '1,5', '-1', '1e5', '.5', 'abc']) assert.throws(() => parseUnits(bad, 8), /Type an amount/, bad);
});
