import { test } from 'node:test';
import assert from 'node:assert/strict';
import { explainError, MESSAGES, NodeError, SubmitUnknownError, ManaError } from '../src/index.js';

// Real error texts, as koilib throws them, measured on the local test chain (chain v1.5.2).
const REAL = {
  mana_reserved: '{"error":"insufficient pending account resources","code":104}',
  rc_limit_too_low: '{"error":"insufficient rc","code":104,"logs":["transaction reverted: insufficient rc"]}',
  rc_limit_too_low_bare: '{"error":"insufficient rc","code":-1,"logs":[]}',
  rc_limit_over_mana: '{"error":"payer does not have the rc to cover transaction rc limit","code":-1,"logs":[]}',
  koin_locked: '{"error":"unable to consume rc for payer: 14qgBnreV5wmYMx7MEfd1D8boUnDi1vviW","code":-1,"logs":[],"p":"14qgBnreV5wmYMx7MEfd1D8boUnDi1vviW"}',
  nonce: '{"error":"invalid transaction nonce - account: 1CVQ5CzpTVgjFaYWjwzdKJfo7dwH7pJt6F, nonce: 0x2801, current nonce: 0x2801","code":-201,"logs":[]}',
  reverted: '{"error":"\'from\' has insufficient balance","code":1,"logs":["transaction reverted: \'from\' has insufficient balance"]}',
};

test('each real node error gets its plain-word message', () => {
  const expect = {
    mana_reserved: 'mana_reserved',
    rc_limit_too_low: 'rc_limit_too_low',
    rc_limit_too_low_bare: 'rc_limit_too_low',
    rc_limit_over_mana: 'rc_limit_over_mana',
    koin_locked: 'koin_locked',
    nonce: 'nonce',
    reverted: 'reverted',
  };
  for (const [name, text] of Object.entries(REAL)) {
    const result = explainError(new Error(text));
    assert.equal(result?.kind, expect[name], name);
    assert.ok(result.message.length > 20);
  }
  assert.equal(explainError(new Error(REAL.reverted)).message, "The contract refused this transaction: 'from' has insufficient balance");
  assert.equal(explainError(new Error(REAL.reverted)).reason, "'from' has insufficient balance");
});

test('Mana messages say whether anything was sent', () => {
  assert.match(MESSAGES.mana_reserved, /Nothing was sent/);
  assert.match(MESSAGES.rc_limit_over_mana, /Nothing was sent/);
  assert.match(MESSAGES.submit_unknown, /may still have gone through/);
  assert.match(MESSAGES.node_timeout, /Nothing new was sent/);
});

test('other words for the same errors, as A Few Pools sees them on mainnet', () => {
  assert.equal(explainError('insufficient mana for transfer').kind, 'koin_locked');
  assert.equal(explainError('invalid account nonce').kind, 'nonce');
  assert.equal(explainError('nonce was already used').kind, 'nonce');
  assert.equal(explainError('not enough mana').kind, 'out_of_mana');
  assert.equal(explainError('transaction reverted: custom reason').reason, 'custom reason');
});

test('node and submit errors', () => {
  assert.equal(explainError(new NodeError('x', { kind: 'timeout' })).kind, 'node_timeout');
  assert.equal(explainError(new NodeError('x', { kind: 'http' })).kind, 'node_down');
  const s = explainError(new SubmitUnknownError('x', { txId: '0x1220ab' }));
  assert.deepEqual([s.kind, s.txId], ['submit_unknown', '0x1220ab']);
  assert.equal(explainError(new ManaError('out_of_mana')).kind, 'out_of_mana');
  assert.equal(explainError(new ManaError('mana_reserved')).kind, 'mana_reserved');
});

test('unknown errors give null, and odd input does not throw', () => {
  for (const e of [new Error('something else'), null, undefined, 42, {}, '{"error":5}', '{"code":2}', '[1,2]']) {
    assert.equal(explainError(e), null, String(e));
  }
});

test('messages can be replaced', () => {
  const r = explainError(new Error(REAL.mana_reserved), { messages: { mana_reserved: 'Espera 3 minutos.' } });
  assert.equal(r.message, 'Espera 3 minutos.');
  const v = explainError(new Error(REAL.reverted), { messages: { reverted: 'Refused ({reason})' } });
  assert.equal(v.message, "Refused ('from' has insufficient balance)");
});

test('a long revert reason is cut, and is returned as plain text for textContent', () => {
  const long = 'x'.repeat(1000);
  const r = explainError(new Error(`transaction reverted: <b>${long}</b>`));
  assert.equal(r.reason.length, 300);
  assert.ok(r.reason.startsWith('<b>')); // not escaped here: callers must show it as text
});
