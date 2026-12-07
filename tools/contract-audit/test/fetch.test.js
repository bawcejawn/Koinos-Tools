import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gzipSync } from 'node:zlib';
import { decodeBytes, familyTargets, fetchFamily, findUpload, readOnlyRpc, sha256Hex } from '../src/fetch-code.js';
import { wasmInTarball } from '../src/public-builds.js';

test('the code fetcher can only read: any other method is refused before anything is sent', async () => {
  let sent = 0;
  const call = readOnlyRpc('https://node.invalid', { fetchFn: async () => { sent += 1; return { ok: true, json: async () => ({ result: {} }) }; } });
  for (const m of ['chain.submit_transaction', 'chain.read_contract', 'transaction_store.get_transactions_by_id']) {
    await assert.rejects(call(m, {}), /refused/);
  }
  assert.equal(sent, 0);
  await call('chain.get_chain_id', {});
  assert.equal(sent, 1);
});

test('family targets: contracts uploaded once first, then every upload newest first, repeats dropped', () => {
  const index = { contracts: [
    { address: '1A', uploads: 2, codeSha256: 'x' },
    { address: '1B', uploads: 1, codeSha256: 'x' },
    { address: '1C', uploads: 1, codeSha256: 'y' },
  ] };
  const uploads = [
    { contract: '1A', height: 5, tx: 't1' }, { contract: '1A', height: 9, tx: 't2' }, { contract: '1A', height: 9, tx: 't2' },
    { contract: '1B', height: 7, tx: 't3' }, { contract: '1C', height: 3, tx: 't4' },
  ];
  const t = familyTargets({ index, uploads });
  assert.deepEqual(t.find((f) => f.codeSha256 === 'x').candidates.map((c) => c.tx), ['t3', 't2', 't1']);
  assert.deepEqual(t.find((f) => f.codeSha256 === 'y').candidates.map((c) => c.tx), ['t4']);
});

test('fetchFamily keeps an upload only when its code has the family fingerprint', async () => {
  const good = Uint8Array.from([0, 0x61, 0x73, 0x6d, 1, 0, 0, 0]);
  const other = Uint8Array.from([0, 0x61, 0x73, 0x6d, 2, 0, 0, 0]);
  const block = (bytes, tx) => ({ block_items: [{ block: { transactions: [{ id: tx, operations: [{ upload_contract: { contract_id: '1A', bytecode: Buffer.from(bytes).toString('base64url'), abi: '{"methods":{}}', authorizes_call_contract: true } }] }] } }] });
  const asked = [];
  const call = async (method, params) => {
    asked.push(params.ancestor_start_height);
    return params.ancestor_start_height === '9' ? block(other, 't2') : block(good, 't1');
  };
  const family = { codeSha256: sha256Hex(good), candidates: [{ address: '1A', height: 9, tx: 't2' }, { address: '1A', height: 5, tx: 't1' }] };
  const logs = [];
  const got = await fetchFamily(call, '0xhead', family, (l) => logs.push(l));
  assert.deepEqual(asked, ['9', '5']);
  assert.equal(got.info.from.height, 5);
  assert.equal(got.info.authorizesCallContract, true);
  assert.equal(got.info.authorizesUploadContract, false);
  assert.deepEqual([...got.wasm], [...good]);
  assert.match(logs[0], /has code/);
  assert.equal(await fetchFamily(async () => ({}), '0x', { codeSha256: 'z', candidates: [{ address: '1A', height: 1, tx: 'q' }] }), null);
});

test('findUpload matches the transaction, and bytecode in base64 or base64url decodes the same', () => {
  const result = { block_items: [{ block: { transactions: [{ id: 'a', operations: [{ upload_contract: { contract_id: '1A', bytecode: 'x' } }] }] } }] };
  assert.equal(findUpload(result, '1A', 'b'), null);
  assert.ok(findUpload(result, '1A', 'a'));
  assert.deepEqual([...decodeBytes('-_8=')], [...decodeBytes('+/8=')]);
});

function tarball(files) {
  const blocks = [];
  for (const [name, body] of files) {
    const h = Buffer.alloc(512);
    h.write(name, 0);
    h.write(body.length.toString(8).padStart(11, '0'), 124);
    blocks.push(h, body, Buffer.alloc((512 - (body.length % 512)) % 512));
  }
  blocks.push(Buffer.alloc(1024));
  return gzipSync(Buffer.concat(blocks));
}

test('wasm files are found inside an npm package archive', () => {
  const wasm = Buffer.from([0, 0x61, 0x73, 0x6d, 1, 0, 0, 0]);
  const got = wasmInTarball(tarball([['package/README.md', Buffer.from('hi')], ['package/build/a.wasm', wasm]]));
  assert.equal(got.length, 1);
  assert.equal(got[0].file, 'package/build/a.wasm');
  assert.deepEqual([...got[0].bytes], [...wasm]);
});
