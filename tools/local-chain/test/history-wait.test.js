import test from 'node:test';
import assert from 'node:assert/strict';
import { LocalChain, HISTORY_WAIT_MS } from '../src/local-chain.js';
import { skipWaits } from '../../../tests/helpers/skip-waits.js';

// An account history service that starts after the chain's first blocks never indexes a later one
// (busy CI runners, 2026-12-09), so the node counts as started only once that service answers too.
test('waitForNode waits until the account history service answers, not only the chain', async (t) => {
  skipWaits(t);
  const chain = new LocalChain({ runDir: '.', log: () => {} });
  chain.running = true;
  chain.genesis = { getAddress: () => '1Genesis' };
  let historyCalls = 0;
  chain.provider = {
    async getHeadInfo() { return { head_topology: { height: '0' } }; },
    async call(method, params) {
      assert.equal(method, 'account_history.get_account_history');
      assert.equal(params.address, '1Genesis');
      historyCalls += 1;
      if (historyCalls < 3) throw new Error('connect ECONNREFUSED');
      return {};
    },
  };
  await chain.waitForNode();
  assert.equal(historyCalls, 3);
});

test('a block waits at most 20 s for its history', () => {
  assert.equal(HISTORY_WAIT_MS, 20_000);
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
