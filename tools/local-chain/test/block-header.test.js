import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { Signer } from 'koilib';
import { addVotes, blockId, encodeBlockHeader } from '../src/block-header.js';

async function sampleBlock() {
  // A throwaway key made at run time, only to have a signer address.
  const signer = new Signer({ privateKey: randomBytes(32).toString('hex') });
  return signer.prepareBlock({
    header: {
      height: '42',
      previous: `0x1220${'ab'.repeat(32)}`,
      previous_state_merkle_root: Buffer.concat([Buffer.from([0x12, 0x20]), randomBytes(32)]).toString('base64url'),
      timestamp: '1733380000000',
    },
    transactions: [],
  });
}

test('blockId matches koilib for a block without votes', async () => {
  const block = await sampleBlock();
  assert.equal(blockId(block.header), block.id);
});

test('addVotes adds the proposal ids and changes the block id', async () => {
  const block = await sampleBlock();
  const before = block.id;
  const a = `0x1220${'01'.repeat(32)}`;
  const b = `0x1220${'02'.repeat(32)}`;
  addVotes(block, [a, b, a]);
  assert.deepEqual(block.header.approved_proposals, [a, b]);
  assert.notEqual(block.id, before);
  assert.equal(block.id, blockId(block.header));
  // field 7, length 34, then the id bytes, once per proposal, at the end
  const bytes = encodeBlockHeader(block.header);
  const tail = Buffer.from(bytes.slice(-72)).toString('hex');
  assert.equal(tail, `3a22${a.slice(2)}3a22${b.slice(2)}`);
});

test('addVotes with no ids leaves the block alone, and refuses bad ids', async () => {
  const block = await sampleBlock();
  const id = block.id;
  addVotes(block, []);
  assert.equal(block.id, id);
  assert.equal(block.header.approved_proposals, undefined);
  assert.throws(() => addVotes(block, ['0x1234']), /not a proposal id/);
});
