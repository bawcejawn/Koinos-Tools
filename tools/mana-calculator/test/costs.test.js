import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MAINNET_CHAIN_ID, MAINNET_KOIN } from '../src/chain.js';
import { COSTS_FORMAT, ENTRY, KINDS, KOINDX_PERIPHERY, LIMITS, classify, costsFile, mergeSamples, samplesFrom, summarize, validateCostsFile } from '../src/costs.js';
import { measure } from '../src/measure.js';
import { loadPrevious } from '../src/cli.js';

const TOKEN = '1JZqj7dDrK5LzvdJgufYBJNUFo88xBoWC8';
const call = (contract_id, entry_point) => ({ call_contract: { contract_id, entry_point, args: '' } });

test('classify sorts transactions into plain kinds', () => {
  assert.equal(classify([call(MAINNET_KOIN, ENTRY.transfer)]), 'koin-transfer');
  assert.equal(classify([call(TOKEN, ENTRY.transfer)]), 'token-transfer');
  assert.equal(classify([call(TOKEN, ENTRY.approve)]), 'approve');
  assert.equal(classify([call(TOKEN, ENTRY.approve), call(MAINNET_KOIN, ENTRY.approve)]), 'approve');
  assert.equal(classify([call(TOKEN, ENTRY.approve), call(KOINDX_PERIPHERY, 1)]), 'koindx');
  assert.equal(classify([call(TOKEN, 0x12345)]), 'contract-call');
  assert.equal(classify([call(TOKEN, ENTRY.transfer), call(MAINNET_KOIN, ENTRY.transfer)]), 'multi-call');
  assert.equal(classify([{ upload_contract: { contract_id: TOKEN } }, call(TOKEN, 1)]), 'upload');
  // System operations (set up by governance) and empty transactions are not user actions.
  assert.equal(classify([{ set_system_call: {} }]), null);
  assert.equal(classify([call(TOKEN, 1), { set_system_contract: {} }]), null);
  assert.equal(classify([]), null);
  assert.equal(classify(undefined), null);
  // Another chain's KOIN address (the local test chain) can be passed in.
  assert.equal(classify([call(TOKEN, ENTRY.transfer)], { koin: TOKEN }), 'koin-transfer');
});

const block = (height, txs) => ({ height, transactions: txs.map(([ops, rc, reverted = false]) => ({ operations: ops, rcUsed: BigInt(rc), reverted })) });

test('samplesFrom skips reverted and free transactions', () => {
  const s = samplesFrom([
    block(10, [[[call(MAINNET_KOIN, ENTRY.transfer)], 300], [[call(MAINNET_KOIN, ENTRY.transfer)], 999, true]]),
    block(11, [[[call(TOKEN, ENTRY.approve)], 0], [[call(TOKEN, ENTRY.approve)], 500]]),
  ]);
  assert.deepEqual(s['koin-transfer'], [[10, 300]]);
  assert.deepEqual(s.approve, [[11, 500]]);
  assert.deepEqual(Object.keys(s), KINDS.map((k) => k.id));
});

test('mergeSamples keeps the newest, drops repeats, old and bad samples', () => {
  const prev = { 'koin-transfer': [[5, 1], [8, 2], ['x', 3], [9, -1]] };
  const fresh = { 'koin-transfer': [[8, 2], [12, 4]] };
  const out = mergeSamples(prev, fresh, { headHeight: 20 });
  assert.deepEqual(out['koin-transfer'], [[5, 1], [8, 2], [12, 4]]);
  const old = mergeSamples(prev, fresh, { headHeight: 20, limits: { ...LIMITS, maxAgeBlocks: 10 } });
  assert.deepEqual(old['koin-transfer'], [[12, 4]]);
  const capped = mergeSamples(null, { approve: Array.from({ length: 10 }, (_, i) => [i + 1, 7]) }, { headHeight: 10, limits: { ...LIMITS, samplesPerKind: 4 } });
  assert.deepEqual(capped.approve.map((s) => s[0]), [7, 8, 9, 10]);
  assert.deepEqual(mergeSamples(null, null, {}).upload, []);
});

test('summarize: middle and 90th percentile, nothing from too few samples', () => {
  const values = [10, 1, 9, 2, 8, 3, 7, 4, 6, 5];
  const s = summarize({ approve: values.map((v, i) => [i + 1, v]), upload: [[1, 5], [2, 6]] });
  const approve = s.find((c) => c.kind === 'approve');
  assert.deepEqual([approve.count, approve.median, approve.high], [10, 5, 9]);
  const upload = s.find((c) => c.kind === 'upload');
  assert.deepEqual([upload.count, upload.median, upload.high], [2, null, null]);
  assert.equal(s.length, KINDS.length);
});

test('costsFile is valid; validateCostsFile refuses broken files', () => {
  const file = costsFile({ samples: { approve: [[1, 5], [2, 6], [3, 7]] }, headHeight: 3, checkedAt: 1_700_000_000_000, node: 'https://n', chainId: MAINNET_CHAIN_ID });
  assert.equal(file.format, COSTS_FORMAT);
  assert.deepEqual(validateCostsFile(file), []);
  assert.ok(validateCostsFile(null).length);
  assert.ok(validateCostsFile({ ...file, format: 'x' }).length);
  assert.ok(validateCostsFile({ ...file, costs: [{ kind: '<script>', count: 1, median: 1, high: 1 }] }).length);
  assert.ok(validateCostsFile({ ...file, costs: [{ kind: 'approve', count: 1, median: -1, high: 1 }] }).length);
  assert.ok(validateCostsFile({ ...file, costs: [{ kind: 'approve', count: 1, median: '1', high: 1 }] }).length);
});

// A fake mainnet node for measure().
function fakeNode({ chainId = MAINNET_CHAIN_ID, height = 50, fail = false } = {}) {
  return async (url, init) => {
    if (fail) throw new Error('down');
    const { method, params } = JSON.parse(init.body);
    let result;
    if (method === 'chain.get_chain_id') result = { chain_id: chainId };
    else if (method === 'chain.get_head_info') result = { head_topology: { id: '0xh', height: String(height) } };
    else if (method === 'block_store.get_blocks_by_height') {
      result = { block_items: Array.from({ length: params.num_blocks }, (_, i) => {
        const h = params.ancestor_start_height + i;
        return {
          block_height: String(h),
          block: { transactions: [{ id: `0x${h}`, header: {}, operations: [call(MAINNET_KOIN, ENTRY.transfer)] }] },
          receipt: { transaction_receipts: [{ id: `0x${h}`, rc_used: String(1000 + h) }] },
        };
      }) };
    } else return new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, error: { message: 'no' } }));
    return new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result }));
  };
}

test('measure: uses the first working mainnet node, adds to earlier samples', async () => {
  const logs = [];
  const nodes = ['https://down', 'https://other-chain', 'https://good'];
  const fetchImpl = (url, init) => {
    if (url === 'https://down') return fakeNode({ fail: true })(url, init);
    if (url === 'https://other-chain') return fakeNode({ chainId: 'abc' })(url, init);
    return fakeNode()(url, init);
  };
  const first = await measure({ nodes, blocks: 20, fetchImpl, log: (m) => logs.push(m), now: () => 1 });
  assert.equal(first.node, 'https://good');
  assert.equal(first.headHeight, 50);
  const koin = first.costs.find((c) => c.kind === 'koin-transfer');
  assert.equal(koin.count, 20);
  assert.ok(logs.some((l) => /another chain/.test(l)));
  // Next time: earlier samples are kept (same chain), the new blocks added once.
  const later = await measure({ nodes: ['https://good'], previous: first, blocks: 20, fetchImpl: fakeNode({ height: 60 }), log: () => {} });
  assert.equal(later.costs.find((c) => c.kind === 'koin-transfer').count, 30);
  // Samples from another chain are never mixed in.
  const other = await measure({ nodes: ['https://good'], previous: { ...first, chainId: 'x' }, blocks: 5, fetchImpl: fakeNode({ height: 60 }), log: () => {} });
  assert.equal(other.costs.find((c) => c.kind === 'koin-transfer').count, 5);
  await assert.rejects(measure({ nodes: ['https://down'], fetchImpl: fakeNode({ fail: true }), log: () => {} }), /No node worked/);
});

test('loadPrevious: a file, a missing URL, a broken file', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'mana-'));
  const good = costsFile({ samples: {}, headHeight: 1, checkedAt: 1, node: 'n', chainId: MAINNET_CHAIN_ID });
  writeFileSync(join(dir, 'good.json'), JSON.stringify(good));
  writeFileSync(join(dir, 'bad.json'), '{"format":"nope"}');
  const log = () => {};
  assert.equal((await loadPrevious(join(dir, 'good.json'), { log })).format, COSTS_FORMAT);
  assert.equal(await loadPrevious(join(dir, 'bad.json'), { log }), null);
  assert.equal(await loadPrevious(join(dir, 'missing.json'), { log }), null);
  assert.equal(await loadPrevious(undefined), null);
  assert.equal(await loadPrevious('https://site/costs.json', { log, fetchImpl: async () => new Response('', { status: 404 }) }), null);
  assert.equal((await loadPrevious('https://site/costs.json', { log, fetchImpl: async () => new Response(JSON.stringify(good)) })).headHeight, 1);
});

test('Measure again keeps rows the newest blocks could not measure, and never empties the table (UX fix 9)', async () => {
  const { keepKnownCosts, KIND_IDS } = await import('../src/costs.js');
  const [a, b] = KIND_IDS;
  const old = [{ kind: a, median: '100', high: '120', count: 9 }, { kind: b, median: '200', high: '250', count: 9 }];
  const fresh = [{ kind: a, median: '110', high: '130', count: 5 }, { kind: b, median: null, high: null, count: 1 }];
  const r = keepKnownCosts(old, fresh);
  assert.deepEqual(r.costs.map((c) => [c.kind, c.median]), [[a, '110'], [b, '200']]);
  assert.deepEqual(r.measured, [a]);
  assert.deepEqual(r.kept, [b]);
  const none = keepKnownCosts(old, [{ kind: a, median: null }]);
  assert.equal(none.costs.length, 2, 'a run with nothing measured keeps every old row');
  assert.equal(none.measured.length, 0);
  assert.deepEqual(keepKnownCosts(null, fresh).costs.map((c) => c.kind), [a]);
});
