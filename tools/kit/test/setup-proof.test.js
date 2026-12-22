// The set-up check every sealed contract page shares: only a real, clean set-up transaction counts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { bytesToBase64url } from '../src/chain-read.js';
import { checkSetup, readerSetupProof } from '../src/setup-proof.js';
import { FAKE_BUILD, SETUP_HEIGHT, SETUP_ID, setupBlocks } from '../testing/setup-proof.js';

const C = '1PZcw756emuLZ5D2S9WuYxRGGjGGLu3Lir'; // real address shapes, only as text
const OTHER = '19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK';
const ENTRY = 0x470ebe82;
const info = { setupTransaction: bytesToBase64url(Buffer.from(SETUP_ID.slice(2), 'hex')), setupHeight: BigInt(SETUP_HEIGHT) };
const codes = { [createHash('sha256').update(FAKE_BUILD).digest('hex')]: 'template/1' };
const check = (opts, i = info, c = codes) => checkSetup(async (method, params) => {
  if (method === 'chain.get_head_info') return { head_topology: { id: '0xhead' } };
  assert.equal(method, 'block_store.get_blocks_by_height');
  assert.deepEqual(params, { head_block_id: '0xhead', ancestor_start_height: SETUP_HEIGHT, num_blocks: 2, return_block: true, return_receipt: true });
  return opts === null ? {} : setupBlocks(C, ENTRY, opts);
}, C, i, { initializeEntry: ENTRY, codes: c });

test('a clean set-up passes; anything else says why', async () => {
  assert.deepEqual(await check({}), { ok: true });
  assert.match((await check({ reverted: true })).reason, /reverted/);
  assert.match((await check({ upload: { contract_id: OTHER } })).reason, /another address/);
  assert.match((await check({ init: { contract_id: OTHER } })).reason, /another address/);
  assert.match((await check({ init: { entry_point: 1 } })).reason, /another address/);
  for (const s of ['authorizes_call_contract', 'authorizes_transaction_application', 'authorizes_upload_contract']) assert.match((await check({ upload: { [s]: false } })).reason, /switch off/, s);
  assert.match((await check({ bytecode: new Uint8Array([1]) })).reason, /not a Koinos Tools build/);
  assert.match((await check({}, info, { ...codes, [Object.keys(codes)[0]]: null })).reason, /not a Koinos Tools build/);
  assert.match((await check({ extra: [{ call_contract: { contract_id: C, entry_point: 1, args: '' } }] })).reason, /upload followed by initialize/);
  assert.match((await check({ id: `0x1220${'cd'.repeat(32)}` })).reason, /not found/);
  assert.match((await check(null)).reason, /not found/);
  assert.match((await check({}, { setupTransaction: '', setupHeight: 5n })).reason, /does not say/);
  assert.match((await check({}, { ...info, setupHeight: 0n })).reason, /does not say/);
});

test('a node that does not answer is never a pass', async () => {
  const r = await readerSetupProof({ call: async () => { throw new Error('Could not reach the node.'); } }, C, info, { initializeEntry: ENTRY, codes });
  assert.equal(r.ok, false);
  assert.equal(r.unread, true);
  assert.match(r.reason, /could not be checked on this node/);
});
