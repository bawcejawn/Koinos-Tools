// Mana budget: the math, the reads and the sentence a game shows.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createReader } from '../../kit/src/chain-read.js';
import { budgetFrom, manaBudget, budgetText, refillEveryMs, budgetAfter, koinForDaily } from '../src/mana-budget.js';

const ME = '19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK'; // a real address shape (the KOIN contract), only as text
const KOIN = 100_000_000n;
const DAY = 86_400_000;

// field 1 varint, as a token's balance_of answers
export function u64Answer(n) {
  const bytes = [0x08];
  let v = BigInt(n);
  do {
    let b = Number(v & 0x7fn);
    v >>= 7n;
    if (v) b |= 0x80;
    bytes.push(b);
  } while (v);
  return Buffer.from(bytes).toString('base64url');
}

function fakeFetch(answers, calls = []) {
  return async (url, init) => {
    const { method, params } = JSON.parse(init.body);
    calls.push({ url, method, params });
    const result = typeof answers[method] === 'function' ? answers[method](params) : answers[method];
    if (result === undefined) return new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, error: { message: 'unknown method' } }));
    return new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result }));
  };
}

test('budgetFrom: actions now, a day for ever, and no wait while one is free', () => {
  const b = budgetFrom({ koin: 100n * KOIN, mana: 10n * KOIN }, 3_000_000n); // 0.03 a move
  assert.equal(b.left, 333);
  assert.equal(b.perDay, 666); // 100 KOIN refills 20 Mana a day = 666 moves
  assert.equal(b.nextInMs, 0);
  assert.equal(b.enough, true);
  assert.ok(b.fullInMs > 0);
});

test('budgetFrom: out of Mana gives the exact wait for one more', () => {
  const b = budgetFrom({ koin: 100n * KOIN, mana: 1_000_000n }, 3_000_000n);
  assert.equal(b.left, 0);
  assert.equal(b.enough, false);
  // 2,000,000 rc short at 20 Mana/day = 2e6 / (2e9 / DAY) ms
  assert.equal(b.nextInMs, Math.ceil(2_000_000 * DAY / 2_000_000_000));
  // after that wait, one move fits
  const after = budgetAfter(b, b.nextInMs);
  assert.ok(after.now >= 3_000_000n);
});

test('budgetFrom: no KOIN, or one action bigger than the whole tank', () => {
  const none = budgetFrom({ koin: 0n, mana: 0n }, 3_000_000n);
  assert.equal(none.left, 0);
  assert.equal(none.perDay, 0);
  assert.equal(none.nextInMs, null);
  assert.equal(refillEveryMs(none), null);
  const tiny = budgetFrom({ koin: 1_000_000n, mana: 1_000_000n }, 3_000_000n);
  assert.equal(tiny.nextInMs, null);
  // a node answering a moment after a transfer out: never more Mana than KOIN
  assert.equal(budgetFrom({ koin: 10n * KOIN, mana: 50n * KOIN }, KOIN).left, 10);
});

test('cost is checked: more than 0, at most 1,000 Mana, a whole number', () => {
  for (const bad of [0n, -1n, 1_000n * KOIN + 1n, '1.5', 'abc']) {
    assert.throws(() => budgetFrom({ koin: KOIN, mana: KOIN }, bad), /cost must/);
  }
  assert.equal(budgetFrom({ koin: KOIN, mana: KOIN }, '1000000').left, 100);
});

test('refill rate and KOIN for a daily habit', () => {
  const b = budgetFrom({ koin: 100n * KOIN, mana: 100n * KOIN }, 3_000_000n);
  assert.equal(refillEveryMs(b), Math.ceil(3_000_000 * 432_000_000 / 10_000_000_000));
  assert.equal(koinForDaily(3_000_000n, 100), 15n * KOIN); // 3 Mana a day x 5 days
});

test('budgetText: plain lines for every case; the action word is cleaned', () => {
  assert.equal(budgetText(budgetFrom({ koin: 100n * KOIN, mana: 10n * KOIN }, 3_000_000n), { action: 'move' }),
    'You can make 333 moves now. 1 more every 3 min.');
  assert.match(budgetText(budgetFrom({ koin: 10n * KOIN, mana: 10n * KOIN }, KOIN), { action: 'play' }), /^You can make 10 plays now\. 1 more every 12 h\.$/);
  assert.match(budgetText(budgetFrom({ koin: 10n * KOIN, mana: 0n }, KOIN), { action: 'play' }), /^Out of Mana for now\. Your next play is ready in 12 h\.$/);
  assert.match(budgetText(budgetFrom({ koin: 0n, mana: 0n }, KOIN)), /need some KOIN/);
  assert.match(budgetText(budgetFrom({ koin: KOIN / 2n, mana: 0n }, KOIN)), /more than this wallet can ever hold/);
  assert.match(budgetText(budgetFrom({ koin: KOIN, mana: KOIN }, KOIN), { action: '<b>x</b>' }), /1 bxb now/);
});

test('manaBudget: reads the KOIN balance and the Mana, read calls only', async () => {
  const calls = [];
  const reader = createReader({ network: 'mainnet', fetch: fakeFetch({
    'chain.read_contract': { result: u64Answer(100n * KOIN) },
    'chain.get_account_rc': { rc: String(10n * KOIN) },
  }, calls) });
  const b = await manaBudget(reader, ME, { cost: 3_000_000n });
  assert.equal(b.address, ME);
  assert.equal(b.left, 333);
  assert.deepEqual(calls.map((c) => c.method).sort(), ['chain.get_account_rc', 'chain.read_contract']);
  assert.equal(calls.find((c) => c.method === 'chain.read_contract').params.contract_id, '19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK');
});

test('manaBudget: a typo or a bad cost is refused before any request', async () => {
  const calls = [];
  const reader = createReader({ network: 'mainnet', fetch: fakeFetch({}, calls) });
  await assert.rejects(manaBudget(reader, '1notanaddress', { cost: 1n }));
  await assert.rejects(manaBudget(reader, ME, { cost: 0n }), /cost must/);
  assert.equal(calls.length, 0);
});
