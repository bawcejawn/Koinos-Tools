import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { utils } from 'koilib';
import { checkMemory, fillPayers, main, parseArgs, readMemoryDir, refresh, writeMemoryDir } from '../src/refresh.js';
import { parseUploads } from '../src/summary.js';
import { loadMemory } from '../src/memory.js';
import { MAINNET_CHAIN_ID } from '../../token-list/src/token-list.js';
import { skipWaits } from '../../../tests/helpers/skip-waits.js';

const base = loadMemory();
const END = base.index.scannedTo;
const NEW = '1NewContractAddressxxxxxxxxxxxxxx'.replace(/x/g, '2');
const OLD = base.index.contracts.find((c) => c.uploads === 1).address;
const HASH = 'ab'.repeat(32);
const PAYER = '1PayerWa11etAddressxxxxxxxxxxxxx'.replace(/x/g, '3');
const BLOCK_TIME = (h) => 1_765_000_000_000 + h * 3000; // a believable block time for height h
const txOf = new Map(base.uploads.map((u) => [u.tx, u.contract]));

// A pretend node: blocks END+1.. with an upgrade of OLD at END+5 and a new contract at END+150.
function fakeNode({ lib = END + 300, chainId = MAINNET_CHAIN_ID, uploads = [[END + 5, OLD, '0x1220aa'], [END + 150, NEW, '0x1220bb']] } = {}) {
  const calls = [];
  const call = async (method, params) => {
    calls.push(method);
    if (method === 'chain.get_chain_id') return { chain_id: chainId };
    if (method === 'chain.get_head_info') return { head_topology: { id: '0x1220head', height: String(lib + 60) }, last_irreversible_block: String(lib) };
    if (method === 'block_store.get_blocks_by_height') {
      const start = Number(params.ancestor_start_height);
      return {
        block_items: Array.from({ length: params.num_blocks }, (_, i) => {
          const h = start + i;
          const txs = uploads.filter(([at]) => at === h).map(([, contract, id]) => ({ id, header: { payer: PAYER }, operations: [{ upload_contract: { contract_id: contract } }] }));
          return { block_height: String(h), block_id: `0x1220id${h}`, block: { header: { timestamp: String(BLOCK_TIME(h)) }, transactions: txs } };
        }),
      };
    }
    if (method === 'chain.invoke_system_call') {
      const inner = [0x0a, 32, ...utils.toUint8Array(HASH)];
      return { value: utils.encodeBase64url(Uint8Array.from([0x0a, inner.length, ...inner])) };
    }
    if (method === 'chain.read_contract') return { result: '' };
    if (method === 'transaction_store.get_transactions_by_id') {
      return { transactions: params.transaction_ids.filter((id) => txOf.has(id)).map((id) => ({ transaction: { id, header: { payer: PAYER }, operations: [{ upload_contract: { contract_id: txOf.get(id) } }] } })) };
    }
    throw new Error(`unexpected ${method}`);
  };
  return { call, calls };
}

test('adds new uploads up to the last irreversible block: a new contract and an upgrade', async () => {
  const { call, calls } = fakeNode();
  const r = await refresh(base, { call, log: () => {} });
  assert.equal(r.changed, true);
  assert.equal(r.memory.index.scannedTo, END + 300);
  assert.equal(r.memory.index.headId, `0x1220id${END + 300}`, 'headId is the id of the last block read');
  assert.equal(r.memory.progress.target, END + 300);
  assert.equal(r.memory.progress.headId, r.memory.index.headId);
  assert.deepEqual([r.added, r.newContracts, r.upgraded], [2, 1, 1]);
  const old = r.memory.index.contracts.find((c) => c.address === OLD);
  assert.equal(old.uploads, 2);
  assert.equal(old.codeSha256, HASH, 'an upgrade updates the code fingerprint');
  const added = r.memory.index.contracts.find((c) => c.address === NEW);
  assert.deepEqual(added.firstUpload, { height: END + 150, tx: '0x1220bb' });
  assert.equal(r.memory.uploads.length, base.uploads.length + 2);
  assert.ok(r.memory.uploads.filter((u) => u.height > END).every((u) => u.payer === PAYER), 'new uploads keep who paid');
  assert.ok(r.memory.uploads.filter((u) => u.height > END).every((u) => u.time === BLOCK_TIME(u.height)), 'new uploads keep their block time');
  assert.deepEqual(checkMemory(r.memory, { base }), []);
  assert.ok(calls.every((m) => !/submit/.test(m)));
  assert.equal(base.index.scannedTo, END, 'the starting copy is not changed');
});

test('reads at most maxBlocks per run, and never past the last irreversible block', async () => {
  const r = await refresh(base, { call: fakeNode().call, maxBlocks: 100, log: () => {} });
  assert.equal(r.memory.index.scannedTo, END + 100);
  assert.deepEqual([r.newContracts, r.upgraded], [0, 1]);
  const again = await refresh(r.memory, { call: fakeNode().call, log: () => {} });
  assert.equal(again.memory.index.scannedTo, END + 300);
  assert.deepEqual([again.newContracts, again.upgraded], [1, 0], 'the second run carries on, nothing counted twice');
  const none = await refresh(again.memory, { call: fakeNode().call, log: () => {} });
  assert.equal(none.changed, false);
});

test('a repeated upload is counted once; another chain is refused', async () => {
  const twice = fakeNode({ uploads: [[END + 5, OLD, '0x1220aa'], [END + 6, OLD, '0x1220aa']] });
  const r = await refresh(base, { call: twice.call, log: () => {} });
  assert.equal(r.added, 1);
  await assert.rejects(refresh(base, { call: fakeNode({ chainId: 'other' }).call, log: () => {} }), /on chain other/);
});

test('a node that sends the wrong number of blocks or a block out of order is refused after retries', async (t) => {
  skipWaits(t);
  const { call } = fakeNode();
  let n = 0;
  const short = async (m, p) => (m === 'block_store.get_blocks_by_height' ? (n++, { block_items: [] }) : call(m, p));
  await assert.rejects(refresh(base, { call: short, maxBlocks: 10, log: () => {} }), /got 0/);
  assert.equal(n, 4);
  const swapped = async (m, p) => {
    const r = await call(m, p);
    if (m === 'block_store.get_blocks_by_height') r.block_items.reverse();
    return r;
  };
  await assert.rejects(refresh(base, { call: swapped, maxBlocks: 10, log: () => {} }), /out of order/);
});

test('checkMemory refuses damaged or older copies', () => {
  assert.deepEqual(checkMemory(base), []);
  assert.match(checkMemory({ ...base, index: { ...base.index, chainId: 'x' } }).join(), /another chain/);
  assert.match(checkMemory({ ...base, index: { ...base.index, scannedTo: END - 1 } }, { base }).join(), /older|uploads do not match/);
  assert.match(checkMemory({ ...base, index: { ...base.index, contracts: base.index.contracts.slice(1) } }, { base }).join(), /misses contracts|uploads do not match/);
  assert.match(checkMemory({ ...base, index: { ...base.index, contracts: [{ address: '<b>' }] } }).join(), /bad or repeated address/);
});

test('main: starts from the published copy when it is newer and good, else from the repo copy; writes whole files', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'chain-memory-refresh-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const pub = join(dir, 'pub');
  const newer = (await refresh(base, { call: fakeNode().call, maxBlocks: 100, log: () => {} })).memory;
  writeMemoryDir(pub, newer);
  const node = fakeNode();
  const fetchFn = async (url, init) => {
    if (url.startsWith('https://site.example/')) return new Response(readFileSync(join(pub, url.split('/').pop())));
    if (url === 'https://node.example/') {
      const { method, params } = JSON.parse(init.body);
      return Response.json({ jsonrpc: '2.0', id: 1, result: await node.call(method, params) });
    }
    return new Response('', { status: 404 });
  };
  const logs = [];
  const out = join(dir, 'out');
  await main(['--node', 'https://node.example/', '--previous', 'https://site.example/m/', '--out', out], { fetchFn, log: (s) => logs.push(s) });
  assert.match(logs.join('\n'), new RegExp(`Starting from block ${END + 100} \\(the copy the site published\\)`));
  const written = readMemoryDir(out);
  assert.equal(written.index.scannedTo, END + 300);
  assert.deepEqual(checkMemory(written, { base }), []);
  // A damaged published copy is not used.
  writeMemoryDir(pub, { ...newer, index: { ...newer.index, chainId: 'x' } });
  logs.length = 0;
  await main(['--node', 'https://node.example/', '--previous', 'https://site.example/m/', '--out', out], { fetchFn, log: (s) => logs.push(s) });
  assert.match(logs.join('\n'), /not used: from another chain[\s\S]*Starting from block \d+ \(the repo copy\)/);
});

test('parseArgs checks every option', () => {
  assert.throws(() => parseArgs([]), /--out/);
  assert.throws(() => parseArgs(['--out', 'x', '--node', 'file:///etc']), /web address/);
  assert.throws(() => parseArgs(['--out', 'x', '--max-blocks', '0']), /max-blocks/);
  assert.throws(() => parseArgs(['--out', 'x', '--what', '1']), /unknown option/);
  assert.equal(parseArgs(['--out', 'x']).node, 'https://api.koinos.io');
});

test('fillPayers: fills who paid for older uploads, a few per run, only from matching transactions', async () => {
  const { call, calls } = fakeNode();
  const first = await fillPayers(base, { call, max: 120, batch: 50, log: () => {} });
  assert.equal(first.filled, 120);
  assert.equal(calls.filter((m) => m === 'transaction_store.get_transactions_by_id').length, 3);
  assert.equal(base.uploads.some((u) => u.payer), false, 'the starting copy is not changed');
  const second = await fillPayers(first.memory, { call, max: 100_000, log: () => {} });
  assert.equal(second.filled, base.uploads.length - 120, 'the next run carries on where the last one stopped');
  assert.equal((await fillPayers(second.memory, { call, log: () => {} })).filled, 0);
  assert.deepEqual(checkMemory(second.memory, { base }), []);
  // Written and read back, the payers survive.
  const dir = mkdtempSync(join(tmpdir(), 'chain-memory-payers-'));
  try {
    writeMemoryDir(dir, second.memory);
    assert.ok(readMemoryDir(dir).uploads.every((u) => u.payer === PAYER));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('fillPayers ignores answers it did not ask for, a wrong contract, a bad payer, and a node that fails', async () => {
  const target = base.uploads[0];
  const liar = async () => ({ transactions: [
    { transaction: { id: '0x1220' + 'f'.repeat(64), header: { payer: PAYER }, operations: [{ upload_contract: { contract_id: target.contract } }] } },
    { transaction: { id: target.tx, header: { payer: PAYER }, operations: [{ upload_contract: { contract_id: OLD === target.contract ? NEW : OLD } }] } },
    { transaction: { id: target.tx, header: { payer: '<img src=x>' }, operations: [{ upload_contract: { contract_id: target.contract } }] } },
  ] });
  assert.equal((await fillPayers(base, { call: liar, max: 1, log: () => {} })).filled, 0);
  const logs = [];
  const down = await fillPayers(base, { call: async () => { throw new Error('busy'); }, max: 10, log: (s) => logs.push(s) });
  assert.equal(down.filled, 0);
  assert.match(logs.join(), /stopped early: busy/);
  assert.match(checkMemory({ ...base, uploads: [{ ...target, payer: 'nope' }] }).join(), /payer that is not an address/);
  assert.match(checkMemory({ ...base, uploads: [{ ...target, time: 5 }] }).join(), /not a block time/);
});

test('parseUploads keeps one copy of each upload, the one that knows who paid', () => {
  const u = base.uploads[0];
  const text = [JSON.stringify(u), JSON.stringify({ ...u, payer: PAYER }), JSON.stringify(u), JSON.stringify({ ...base.uploads[1], payer: 'bad' })].join('\n');
  const out = parseUploads(text);
  assert.equal(out.length, 2);
  assert.equal(out.find((x) => x.tx === u.tx).payer, PAYER);
  assert.equal(out.find((x) => x.tx === base.uploads[1].tx).payer, undefined, 'a payer that is not an address is dropped');
});

test('upload times: kept when they are block times, dropped otherwise, and checked', () => {
  const lines = [
    { contract: '1AdzuXSpC6K9qtXdCBgD5NUpDNwHjMgrc9', height: 5, tx: '0x01', time: 1_765_000_000_000 },
    { contract: '19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK', height: 6, tx: '0x02', time: 12 },
    { contract: '12VoHz41a4HtfiyhTWbg9RXqGMRbYk6pXh', height: 7, tx: '0x03', time: 'soon' },
  ].map((u) => JSON.stringify(u)).join('\n');
  const out = parseUploads(lines);
  assert.equal(out[0].time, 1_765_000_000_000);
  assert.equal(out[1].time, undefined);
  assert.equal(out[2].time, undefined);
  // The same upload twice: the copy with a time wins when both name the same payer.
  const twice = parseUploads([
    JSON.stringify({ contract: '1AdzuXSpC6K9qtXdCBgD5NUpDNwHjMgrc9', height: 5, tx: '0x01' }),
    JSON.stringify({ contract: '1AdzuXSpC6K9qtXdCBgD5NUpDNwHjMgrc9', height: 5, tx: '0x01', time: 1_765_000_000_000 }),
  ].join('\n'));
  assert.equal(twice.length, 1);
  assert.equal(twice[0].time, 1_765_000_000_000);
});

test('an upgrade whose new fingerprint can not be read never keeps the old one', async () => {
  const known = { ...base, index: { ...base.index, contracts: base.index.contracts.map((c) => (c.address === OLD ? { ...c, codeSha256: 'a'.repeat(64) } : c)) } };
  const node = fakeNode();
  let fails = 0;
  const failing = (times) => async (method, params) => {
    if (method === 'chain.invoke_system_call' && fails < times) { fails += 1; throw new Error('busy'); }
    return node.call(method, params);
  };
  const lost = await refresh(known, { call: failing(Infinity), log: () => {}, pause: async () => {} });
  assert.equal(lost.memory.index.contracts.find((c) => c.address === OLD).codeSha256, null, 'unknown, not the old code');
  assert.deepEqual(checkMemory(lost.memory, { base }), []);
  fails = 0;
  const retried = await refresh(known, { call: failing(2), log: () => {}, pause: async () => {} });
  assert.equal(retried.memory.index.contracts.find((c) => c.address === OLD).codeSha256, HASH, 'a busy node is asked again');

  // An answer with no fingerprint in it is a lost read too, and the next refresh fills the hole.
  const empty = async (method, params) => (method === 'chain.invoke_system_call' ? {} : node.call(method, params));
  const hole = await refresh(known, { call: empty, maxBlocks: 100, log: () => {}, pause: async () => {} });
  assert.equal(hole.memory.index.contracts.find((c) => c.address === OLD).codeSha256, null);
  const healed = await refresh(hole.memory, { call: node.call, log: () => {}, pause: async () => {} });
  assert.equal(healed.memory.index.contracts.find((c) => c.address === OLD).codeSha256, HASH);
});
