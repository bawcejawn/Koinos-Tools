import { test } from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { READ_METHODS, codeSha256, parseArgs, readOnlyRpc, scan, uploadsIn } from '../src/chain-scan.js';
import { MAINNET_CHAIN_ID } from '../src/token-list.js';
import { HASH, OTHER, TOKEN, fakeNode } from '../e2e/fake-mainnet-node.js';

test('readOnlyRpc() refuses every method that is not a read', async () => {
  const sent = [];
  const fetchFn = async (url, init) => { sent.push(JSON.parse(init.body).method); return { ok: true, json: async () => ({ result: {} }) }; };
  const call = readOnlyRpc('http://127.0.0.1:8080', { fetchFn });
  for (const method of ['chain.submit_transaction', 'mempool.get_pending_transactions', 'p2p.anything', 'chain.invoke_system_call ']) {
    await assert.rejects(call(method, {}), /refused/);
  }
  await assert.rejects(call('chain.invoke_system_call', { name: 'apply_upload_contract_operation' }), /refused/);
  await call('chain.invoke_system_call', { name: 'get_contract_metadata', args: '' });
  for (const method of READ_METHODS.filter((m) => m !== 'chain.invoke_system_call')) await call(method, {});
  assert.deepEqual(sent, ['chain.invoke_system_call', ...READ_METHODS.filter((m) => m !== 'chain.invoke_system_call')]);
  assert.ok(READ_METHODS.every((m) => /^(chain\.(get_|read_|invoke_system_call)|block_store\.get_)/.test(m)));
});

test('uploadsIn() finds upload_contract operations only', () => {
  const found = uploadsIn({ block_items: [{ block_height: '7', block: { transactions: [{ id: '0x1', operations: [{ upload_contract: { contract_id: TOKEN } }, { call_contract: { contract_id: OTHER } }, { upload_contract: { contract_id: '<bad>' } }] }] } }] });
  assert.deepEqual(found, [{ contract: TOKEN, height: 7, tx: '0x1', abi: false, overrides: [] }]);
  const [one] = uploadsIn({ block_items: [{ block_height: '9', block: { transactions: [{ id: '0x2', operations: [{ upload_contract: { contract_id: TOKEN, bytecode: 'AQID', abi: 'x', authorizes_call_contract: true, authorizes_upload_contract: false } }] }] } }] });
  assert.equal(one.codeSha256, createHash('sha256').update(Buffer.from([1, 2, 3])).digest('hex'));
  assert.deepEqual([one.abi, one.overrides], [true, ['call_contract']]);
  assert.deepEqual(uploadsIn({}), []);
});

test('codeSha256() decodes the fingerprint from get_contract_metadata', async () => {
  const calls = [];
  assert.equal(await codeSha256(fakeNode({ calls }), TOKEN), HASH);
  assert.equal(calls[0].params.name, 'get_contract_metadata');
  assert.equal(await codeSha256(async () => ({}), TOKEN), null); // no contract there
});

test('scan() walks every block once, resumes after a stop, and writes the index', async () => {
  const out = mkdtempSync(join(tmpdir(), 'scan-'));
  try {
    const quiet = () => {};
    // Stop after the first round of batches (as if Ctrl+C), then run again.
    let rounds = 0;
    const node = fakeNode({ failFirst: 1 });
    const stopping = async (method, params) => {
      if (method === 'block_store.get_blocks_by_height' && ++rounds > 3) throw Object.assign(new Error('stopped'), { stop: true });
      return node(method, params);
    };
    await assert.rejects(scan({ out, batch: 4, parallel: 2, call: stopping, log: quiet }), /stopped/);
    const saved = JSON.parse(readFileSync(join(out, 'progress.json'), 'utf8'));
    assert.ok(saved.next > 1 && saved.next <= 25, `saved at ${saved.next}`);
    const calls = [];
    const fresh = fakeNode({ calls });
    const { index, packedFile } = await scan({ out, batch: 4, parallel: 2, call: fresh, log: quiet });
    // The second run starts where the first stopped.
    const starts = calls.filter((c) => c.method === 'block_store.get_blocks_by_height').map((c) => Number(c.params.ancestor_start_height));
    assert.equal(Math.min(...starts), saved.next);
    assert.equal(index.scannedTo, 25);
    assert.deepEqual(index.contracts.map((c) => c.address), [TOKEN, OTHER]);
    const token = index.contracts[0];
    assert.deepEqual(token.firstUpload, { height: 3, tx: '0xtx3' });
    assert.equal(token.uploads, 2);
    assert.equal(token.codeSha256, HASH);
    assert.deepEqual(token.token, { symbol: 'RLE', name: 'RL-ENERGY', decimals: 8 });
    assert.equal(index.contracts[1].token, null);
    assert.deepEqual(JSON.parse(gunzipSync(readFileSync(packedFile))), index);
    // Running again after it finished reads no blocks.
    const again = [];
    await scan({ out, call: fakeNode({ calls: again }), log: quiet });
    assert.equal(again.filter((c) => c.method === 'block_store.get_blocks_by_height').length, 0);
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
});

test('scan() refuses a node on another chain, and a saved scan from another chain', async () => {
  const out = mkdtempSync(join(tmpdir(), 'scan-'));
  try {
    await assert.rejects(scan({ out, call: fakeNode({ chainId: 'other' }), log: () => {} }), /another chain/);
    await scan({ out, call: fakeNode({ chainId: 'local' }), expectChainId: null, log: () => {}, batch: 30 });
    await assert.rejects(scan({ out, call: fakeNode(), log: () => {} }), /from another chain/);
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
});

test('parseArgs() checks its options', () => {
  assert.equal(parseArgs([]).node, 'http://127.0.0.1:8080');
  assert.equal(parseArgs(['--node', 'http://192.168.1.5:8080', '--batch', '200']).batch, 200);
  assert.throws(() => parseArgs(['--node', 'file:///etc']), /web address/);
  assert.throws(() => parseArgs(['--batch', '0']), /batch/);
  assert.throws(() => parseArgs(['--what', '1']), /unknown/);
});

test('a half-written line left by a hard stop is dropped on the next run', async (t) => {
  const out = mkdtempSync(join(tmpdir(), 'kt-scan-'));
  t.after(() => rmSync(out, { recursive: true, force: true }));
  const quiet = () => {};
  await scan({ out, batch: 5, parallel: 1, to: 10, call: fakeNode(), log: quiet });
  // As if the computer lost power in the middle of saving a batch.
  const progress = JSON.parse(readFileSync(join(out, 'progress.json'), 'utf8'));
  writeFileSync(join(out, 'progress.json'), JSON.stringify({ ...progress, next: 6, blocksDone: false }));
  appendFileSync(join(out, 'uploads.jsonl'), '{"contract":"1Hpq');
  const { index } = await scan({ out, batch: 5, parallel: 1, call: fakeNode(), log: quiet });
  assert.deepEqual(index.contracts.map((c) => c.address), [TOKEN]);
});

test('the index keeps every upload: code fingerprint, ABI and permission overrides (upgrade history)', async (t) => {
  const out = mkdtempSync(join(tmpdir(), 'kt-scan-'));
  t.after(() => rmSync(out, { recursive: true, force: true }));
  const { index } = await scan({ out, batch: 10, parallel: 2, call: fakeNode(), log: () => {} });
  const token = index.contracts.find((c) => c.address === TOKEN);
  const sha = (bytes) => createHash('sha256').update(Buffer.from(bytes)).digest('hex');
  assert.deepEqual(token.history, [
    { height: 3, tx: '0xtx3', codeSha256: sha([0]), abi: false, overrides: [] },
    { height: 20, tx: '0xtx20', codeSha256: sha([1, 2, 3]), abi: true, overrides: ['upload_contract'] },
  ]);
  assert.equal(token.uploads, 2);
});

test('uploads saved by the first version (no fingerprint) are filled in by reading only their blocks', async (t) => {
  const out = mkdtempSync(join(tmpdir(), 'kt-scan-'));
  t.after(() => rmSync(out, { recursive: true, force: true }));
  await scan({ out, batch: 10, parallel: 2, call: fakeNode(), log: () => {} });
  // Rewrite uploads.jsonl the way the first version saved it.
  const old = readFileSync(join(out, 'uploads.jsonl'), 'utf8').split('\n').filter(Boolean)
    .map((l) => { const { contract, height, tx } = JSON.parse(l); return JSON.stringify({ contract, height, tx }); });
  writeFileSync(join(out, 'uploads.jsonl'), old.join('\n') + '\n');
  const calls = [];
  const { index } = await scan({ out, call: fakeNode({ calls }), log: () => {} });
  const blockReads = calls.filter((c) => c.method === 'block_store.get_blocks_by_height');
  assert.deepEqual(blockReads.map((c) => [c.params.ancestor_start_height, c.params.num_blocks]), [['3', 1], ['11', 1], ['20', 1]]);
  assert.equal(index.contracts.find((c) => c.address === TOKEN).history[1].overrides[0], 'upload_contract');
});
