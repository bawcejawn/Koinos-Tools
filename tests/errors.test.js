// site/assets/errors.js: one plain message when a node cannot be reached.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { OFFLINE, isNetworkError, plainError } from '../site/assets/errors.js';

test('the browser\'s and Node\'s "could not reach" errors become one plain message', () => {
  for (const m of ['Failed to fetch', 'TypeError: fetch failed', 'NetworkError when attempting to fetch resource.', 'Load failed',
    'no node answered: https://api.koinos.io: could not connect', 'the node did not answer in time', 'contract_meta_store.get_contract_meta: could not reach the node (Failed to fetch)']) {
    assert.equal(plainError(new Error(m), 'Could not read: '), OFFLINE, m);
  }
  assert.match(OFFLINE, /Check your internet/);
});

test('other errors keep their own words, after the prefix, cut short', () => {
  assert.equal(plainError(new Error('That is not a Koinos address.'), 'Could not read: '), 'Could not read: That is not a Koinos address.');
  assert.equal(isNetworkError('the node said: unknown entry point'), false);
  // A contract that is not a token "did not answer as a token": that is not a network problem.
  assert.equal(isNetworkError('this address did not answer as a token (the node said: x)'), false);
  assert.equal(isNetworkError('no answer from the node within 15 seconds'), true);
  assert.equal(isNetworkError('chain.get_head_info: no answer within 15 seconds'), true);
  assert.equal(plainError('x'.repeat(500)).length, 300);
  assert.equal(plainError(undefined), '');
});
