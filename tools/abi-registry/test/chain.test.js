import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { utils } from 'koilib';
import { MAINNET_CHAIN_ID } from '../src/abi.js';
import { READ_METHODS, mapLimit, probe, readChainAbi, readOnlyRpc } from '../src/chain.js';
import { abiId, buildAbiIndex, readContractIndex } from '../src/from-index.js';
import { loadRegistry, recheck } from '../src/registry.js';
import { parseArgs } from '../src/cli.js';

const A = '19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK';
const B = '1DdERbxQte8XCwLQT8KVDyq1NJo5EGhpdg';
const C = '1BTQCpospHJRA7VAtZ4wvitdcqYCvkwBCD';
const TOKEN_ABI = JSON.stringify(utils.tokenAbi);

// A fake node: answers from a table of handlers, and records every request.
function fakeNode(handlers) {
  const calls = [];
  const fetchFn = async (url, init) => {
    const { method, params } = JSON.parse(init.body);
    calls.push({ method, params });
    const h = handlers[method];
    if (!h) return new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, error: { message: 'unknown method' } }));
    const out = await h(params, calls.length);
    if (out instanceof Response) return out;
    return new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, ...out }));
  };
  return { fetchFn, calls };
}

test('readOnlyRpc refuses every method that could write', async () => {
  const { fetchFn, calls } = fakeNode({});
  const call = readOnlyRpc('http://x', { fetchFn });
  for (const m of ['chain.submit_transaction', 'chain.invoke_system_call', 'mempool.get_pending_transactions', 'contract_meta_store.put']) {
    await assert.rejects(call(m, {}), /refused/);
  }
  assert.equal(calls.length, 0);
  assert.deepEqual([...READ_METHODS].sort(), ['chain.get_chain_id', 'chain.read_contract', 'contract_meta_store.get_contract_meta']);
});

test('readOnlyRpc waits and retries on HTTP 429, then gives up', async () => {
  let n = 0;
  const waits = [];
  const fetchFn = async () => (++n < 3 ? new Response('', { status: 429 }) : new Response(JSON.stringify({ result: { chain_id: 'x' } })));
  const call = readOnlyRpc('http://x', { fetchFn, wait: async (ms) => waits.push(ms) });
  assert.deepEqual(await call('chain.get_chain_id', {}), { chain_id: 'x' });
  assert.deepEqual(waits, [1000, 2000]);
  const always = readOnlyRpc('http://x', { fetchFn: async () => new Response('', { status: 429 }), wait: async () => {}, retries: 2 });
  await assert.rejects(always('chain.get_chain_id', {}), /HTTP 429/);
  const down = readOnlyRpc('http://x', { fetchFn: async () => { throw new Error('ECONNREFUSED'); } });
  await assert.rejects(down('chain.get_chain_id', {}), /could not reach/);
});

test('readChainAbi: an ABI, none, or something unusable', async () => {
  const { fetchFn, calls } = fakeNode({
    'contract_meta_store.get_contract_meta': ({ contract_id: id }) => ({
      result: id === A ? { meta: { abi: TOKEN_ABI } } : id === B ? {} : { meta: { abi: '{"methods":{"x":{}}}' } },
    }),
  });
  const call = readOnlyRpc('http://x', { fetchFn });
  const a = await readChainAbi(call, A);
  assert.equal(a.published, true);
  assert.equal(a.abi.methods.transfer.entry_point, 0x27f576ca);
  assert.deepEqual(await readChainAbi(call, B), { published: false });
  const c = await readChainAbi(call, C);
  assert.equal(c.published, true);
  assert.match(c.error, /entry point/);
  await assert.rejects(readChainAbi(call, '"; drop'), /not a Koinos address/);
  assert.equal(calls.length, 3);
  assert.deepEqual(calls[0].params, { contract_id: A });
});

test('probe: read-only methods that answer pass, refused ones fail, write methods are never called', async () => {
  const abi = { methods: { name: { entry_point: 1, read_only: true }, gone: { entry_point: 2, read_only: true }, transfer: { entry_point: 3, read_only: false } } };
  const { fetchFn, calls } = fakeNode({
    'chain.read_contract': ({ entry_point: e }) => (e === 1 ? { result: { result: 'CgRLT0lO' } } : { error: { message: 'unknown entry point' } }),
  });
  const rows = await probe(readOnlyRpc('http://x', { fetchFn }), A, abi, ['name', 'gone', 'transfer', 'missing']);
  assert.deepEqual(rows.map((r) => [r.name, r.ok]), [['name', true], ['gone', false], ['transfer', false], ['missing', false]]);
  assert.match(rows[1].error, /unknown entry point/);
  assert.deepEqual(calls.map((c) => c.params.entry_point), [1, 2]);
  // A node that does not answer is an error, not a failed probe.
  const down = readOnlyRpc('http://x', { fetchFn: async () => { throw new Error('down'); } });
  await assert.rejects(probe(down, A, abi, ['name']), /could not reach/);
});

test('mapLimit keeps order and never runs more than the limit at once', async () => {
  let running = 0;
  let most = 0;
  const out = await mapLimit([5, 1, 4, 2, 3], 2, async (x) => {
    running += 1;
    most = Math.max(most, running);
    await new Promise((r) => setTimeout(r, x));
    running -= 1;
    return x * 10;
  });
  assert.deepEqual(out, [50, 10, 40, 20, 30]);
  assert.equal(most, 2);
});

test('from-index: reads a contract index (plain or .gz), stores each ABI once, and resumes', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'abi-index-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const index = {
    standard: 'koinos-contract-index/1', chainId: 'test-chain', scannedTo: 100, generatedAt: '2026-12-05T00:00:00Z',
    contracts: [{ address: A, codeSha256: 'aa' }, { address: B, codeSha256: 'bb' }, { address: C, codeSha256: 'aa' }],
  };
  writeFileSync(join(dir, 'index.json.gz'), gzipSync(JSON.stringify(index)));
  writeFileSync(join(dir, 'plain.json'), JSON.stringify(index));
  assert.deepEqual(readContractIndex(join(dir, 'index.json.gz')), index);
  assert.deepEqual(readContractIndex(join(dir, 'plain.json')), index);
  writeFileSync(join(dir, 'bad.json'), JSON.stringify({ ...index, standard: 'x' }));
  assert.throws(() => readContractIndex(join(dir, 'bad.json')), /not a koinos-contract-index/);
  writeFileSync(join(dir, 'bad2.json'), JSON.stringify({ ...index, contracts: [{ address: '<x>' }] }));
  assert.throws(() => readContractIndex(join(dir, 'bad2.json')), /bad address/);

  let failB = true;
  const { fetchFn, calls } = fakeNode({
    'chain.get_chain_id': () => ({ result: { chain_id: 'test-chain' } }),
    'contract_meta_store.get_contract_meta': ({ contract_id: id }) => {
      if (id === B && failB) return new Response('', { status: 500 });
      return { result: id === B ? {} : { meta: { abi: TOKEN_ABI } } };
    },
  });
  const call = readOnlyRpc('http://x', { fetchFn });
  const { registry } = loadRegistry();
  const out = join(dir, 'out');
  const quiet = () => {};
  const first = await buildAbiIndex({ index, call, out, registry, tokens: [{ address: B, symbol: 'KOINDX', name: 'KoinDX' }], log: quiet });
  assert.equal(first.standard, 'koinos-abi-index/1');
  assert.equal(Object.keys(first.abis).length, 1, 'two contracts with the same ABI share one file');
  const id = Object.keys(first.abis)[0];
  assert.equal(id, abiId(JSON.parse(readFileSync(join(out, 'abis', `${id}.json`), 'utf8'))));
  assert.equal(first.abis[id].contracts, 2);
  assert.equal(first.contracts[0].chainAbi, id);
  assert.deepEqual(first.contracts[0].known, { from: 'registry', abi: 'koin', name: 'KOIN token' });
  assert.match(first.contracts[1].error, /HTTP 500/);
  assert.equal(first.contracts[1].known.abi, 'kcs4');

  // Second run: only the failed one is asked again.
  failB = false;
  const before = calls.length;
  const second = await buildAbiIndex({ index, call, out, registry, log: quiet });
  assert.deepEqual(calls.slice(before).map((c) => c.method), ['chain.get_chain_id', 'contract_meta_store.get_contract_meta']);
  assert.equal(second.contracts[1].error, undefined);
  assert.equal(second.contracts[1].chainAbi, undefined);
  assert.deepEqual(JSON.parse(readFileSync(join(out, 'abi-index.json'), 'utf8')).contracts, second.contracts);

  // A node on another chain is refused.
  const other = readOnlyRpc('http://x', { fetchFn: fakeNode({ 'chain.get_chain_id': () => ({ result: { chain_id: 'mainnet?' } }) }).fetchFn });
  await assert.rejects(buildAbiIndex({ index, call: other, out, registry, log: quiet }), /another|is on chain/);
  await assert.rejects(buildAbiIndex({ index, call, out, registry, log: quiet, expectChainId: MAINNET_CHAIN_ID }), /another chain/);
});

test('recheck: passes when every probe answers; fails on a refused probe or when no node answers', async () => {
  const files = loadRegistry();
  const make = (refuse) => () => readOnlyRpc('http://x', {
    fetchFn: fakeNode({
      'chain.get_chain_id': () => ({ result: { chain_id: MAINNET_CHAIN_ID } }),
      'chain.read_contract': ({ contract_id: id }) => (refuse === id ? { error: { message: 'unknown entry point' } } : { result: {} }),
      'contract_meta_store.get_contract_meta': ({ contract_id: id }) => ({ result: id === A ? { meta: { abi: TOKEN_ABI } } : {} }),
    }).fetchFn,
  });
  const good = await recheck({ ...files, nodes: ['http://x'], rpc: make(null), log: () => {} });
  assert.equal(good.ok, true, good.problems.join('\n'));
  assert.ok(good.notes.some((n) => /KOIN token: the ABI on chain differs/.test(n)), good.notes.join('\n'));
  assert.ok(good.notes.some((n) => /----- BEGIN ABI [\w-]+ -----\n\{[\s\S]*\n----- END ABI [\w-]+ -----$/.test(n)), 'the chain ABI is printed for review');
  const bad = await recheck({ ...files, nodes: ['http://x'], rpc: make(A), log: () => {} });
  assert.equal(bad.ok, false);
  assert.match(bad.problems.join('\n'), /KOIN token.*unknown entry point/);
  const wrongChain = () => readOnlyRpc('http://x', { fetchFn: fakeNode({ 'chain.get_chain_id': () => ({ result: { chain_id: 'other' } }) }).fetchFn });
  const none = await recheck({ ...files, nodes: ['http://x'], rpc: wrongChain, log: () => {} });
  assert.deepEqual(none.problems, ['no mainnet node answered']);
});

test('command line options are checked', () => {
  assert.equal(parseArgs(['show', A]).positional[0], A);
  assert.equal(parseArgs(['from-index', '--index', 'x.gz', '--node', 'http://127.0.0.1:8080']).node, 'http://127.0.0.1:8080');
  assert.throws(() => parseArgs(['show', '--node', 'file:///etc/passwd']), /web address/);
  assert.throws(() => parseArgs(['show', '--node']), /needs a value/);
  assert.throws(() => parseArgs(['x', '--what', '1']), /unknown option/);
  assert.throws(() => parseArgs(['x', '--parallel', '99']), /parallel/);
});
