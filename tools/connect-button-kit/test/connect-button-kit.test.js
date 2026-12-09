// Connect button kit: every way a connect can end.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { connect, explain, shortAddress, OUTCOMES, WAIT_MS, KONDOR_URL } from '../src/connect-button-kit.js';

const A = '19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK'; // a real address shape, only as text
const B = '1KD9Es7LBBjA1FY3ViCgQJ7e6WH1ipKbhz';

test('connected: the first good address, bad entries dropped, names kept short', async () => {
  const r = await connect({ ask: async () => [{ address: 'nope' }, { address: A, name: 'x'.repeat(100) }, B] });
  assert.equal(r.ok, true);
  assert.equal(r.address, A);
  assert.deepEqual(r.accounts.map((a) => a.address), [A, B]);
  assert.equal(r.accounts[0].name.length, 60);
});

test('a wallet that never answers stops after the time limit with "slow"', async () => {
  const start = Date.now();
  const r = await connect({ ask: () => new Promise(() => {}), waitMs: 50 });
  assert.deepEqual(r, { ok: false, reason: 'slow' });
  assert.ok(Date.now() - start < 1000);
  assert.equal(WAIT_MS, 8000);
});

test('no wallet script, no account, a refusal, a "not found" error', async () => {
  assert.deepEqual(await connect({ win: {} }), { ok: false, reason: 'no-kondor-js' });
  assert.deepEqual(await connect({ ask: async () => [] }), { ok: false, reason: 'no-account' });
  assert.deepEqual(await connect({ ask: async () => null }), { ok: false, reason: 'no-account' });
  assert.deepEqual(await connect({ ask: async () => { throw new Error('user rejected'); } }), { ok: false, reason: 'refused' });
  assert.deepEqual(await connect({ ask: () => { throw new Error('Kondor did not answer'); } }), { ok: false, reason: 'slow' });
});

test('uses window.kondor.getAccounts when no ask is given', async () => {
  const win = { kondor: { getAccounts: async () => [{ address: A, name: 'main' }] } };
  const r = await connect({ win });
  assert.equal(r.address, A);
});

test('Cancel: an aborted signal ends the wait at once, before or during the ask', async () => {
  const c = new AbortController();
  c.abort();
  assert.deepEqual(await connect({ ask: () => new Promise(() => {}), signal: c.signal }), { ok: false, reason: 'cancelled' });
  const d = new AbortController();
  const p = connect({ ask: () => new Promise(() => {}), signal: d.signal, waitMs: 60_000 });
  setTimeout(() => d.abort(), 10);
  assert.deepEqual(await p, { ok: false, reason: 'cancelled' });
});

test('every ending has a plain line; only "slow" offers the install link; unknown = refused', () => {
  for (const [reason, o] of Object.entries(OUTCOMES)) {
    assert.ok(o.words.length > 5, reason);
    assert.ok(['good', 'warn', 'bad', 'info'].includes(o.tone), reason);
  }
  assert.equal(explain('slow').install, true);
  assert.ok(!explain('connected').install);
  assert.equal(explain('???'), OUTCOMES.refused);
  assert.match(explain('cancelled').words, /Nothing was shared or signed/);
  assert.match(KONDOR_URL, /^https:\/\/chromewebstore\.google\.com\//);
});

test('shortAddress', () => {
  assert.equal(shortAddress(A), '19GYj…jHkK');
  assert.equal(shortAddress('<b>'), '');
});
