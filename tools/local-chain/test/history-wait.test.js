import test from 'node:test';
import assert from 'node:assert/strict';
import { LocalChain, HISTORY_WAIT_MS } from '../src/local-chain.js';

// Busy CI runners (2026-12-09) needed more than 20 s for the account history service to index a block.
test('a block waits up to a minute for the account history service', () => {
  assert.ok(HISTORY_WAIT_MS >= 60_000, String(HISTORY_WAIT_MS));
});

test('waitForHistory returns as soon as the last transaction shows in its payer history', async () => {
  const chain = new LocalChain({ runDir: '.', log: () => {} });
  let calls = 0;
  chain.provider = {
    async call(method, params) {
      assert.equal(method, 'account_history.get_account_history');
      assert.equal(params.address, '1Payer');
      calls += 1;
      return { values: calls < 3 ? [] : [{ trx: { transaction: { id: '0xlast' } } }] };
    },
  };
  await chain.waitForHistory([{ id: '0xfirst', header: { payer: '1Payer' } }, { id: '0xlast', header: { payer: '1Payer' } }]);
  assert.equal(calls, 3);
});

test('waitForHistory skips a node without the account history service', async () => {
  const chain = new LocalChain({ runDir: '.', log: () => {} });
  chain.provider = { async call() { throw new Error('unknown method'); } };
  await chain.waitForHistory([{ id: '0xlast', header: { payer: '1Payer' } }]);
});
