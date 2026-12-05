// blockReceipt: reads the block's own receipt, so a revert inside the block is never reported as done.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assertNotRevertedInBlock, blockReceipt } from '../src/index.js';

function fakeProvider(receipts) {
  const calls = [];
  return {
    calls,
    getHeadInfo: async () => ({ head_topology: { id: 'head' } }),
    call: async (method, params) => {
      calls.push([method, params]);
      return { block_items: [{ receipt: { transaction_receipts: receipts } }] };
    },
  };
}

test('asks the block store for one block, with receipts', async () => {
  const p = fakeProvider([{ id: 'tx1', rc_used: '7' }]);
  assert.deepEqual(await blockReceipt(p, 'tx1', '12'), { found: true, reverted: false, logs: [], rcUsed: 7n });
  assert.deepEqual(p.calls, [['block_store.get_blocks_by_height', { head_block_id: 'head', ancestor_start_height: 12, num_blocks: 1, return_block: false, return_receipt: true }]]);
});

test('a revert in the block throws with its reason', async () => {
  const p = fakeProvider([{ id: 'other' }, { id: 'tx1', reverted: true, logs: ['transaction reverted: insufficient rc'] }]);
  await assert.rejects(assertNotRevertedInBlock(p, 'tx1', 3), (e) => e.revertedInBlock && /insufficient rc/.test(e.message));
});

test('no receipt is not a revert', async () => {
  const p = fakeProvider([]);
  assert.deepEqual(await assertNotRevertedInBlock(p, 'tx1', 3), { found: false, reverted: false, logs: [] });
});
