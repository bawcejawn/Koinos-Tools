import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SubmitUnknownError, refusedByChain } from '../src/index.js';

const said = (o) => new Error(JSON.stringify(o));

test('the chain\'s own refusals are refusals', () => {
  for (const e of [
    said({ error: 'insufficient pending account resources', code: 104 }),
    said({ error: 'invalid nonce', code: -204 }),
    said({ error: 'some new words', code: 101 }),
    said({ error: 'sale timed out', code: 1, logs: ['transaction reverted: sale timed out'] }),
    new Error('payer does not have the rc to cover transaction rc limit'),
  ]) assert.equal(refusedByChain(e), true, e.message);
});

test('anything that may hide a transaction on its way is not a refusal', () => {
  for (const e of [
    new SubmitUnknownError('did not answer', { txId: '0x1220' }),
    new Error('request timed out'),
    new Error('Internal JSON-RPC error'),
    new Error('your coins are safe, send again'),
    said({ error: 'rpc failed, context deadline exceeded', code: -32603 }),
    said({ error: 'insufficient rc, context deadline exceeded', code: 104 }),
    said({ error: 'internal error', code: -1001 }),
    undefined,
    null,
  ]) assert.equal(refusedByChain(e), false, String(e?.message));
});
