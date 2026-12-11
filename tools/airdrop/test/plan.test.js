// Fast tests for the airdrop plan: amounts, lists, holder lists, batches, the report.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LIMITS, formatAmount, fromHolders, holdersFromFile, parseAmount, parseRecipients, planId, reportCsv, toBatches, totalOf } from '../src/plan.js';
import { addr } from '../../wallet-scanner/test/fake-node.js';

const A = addr('a');
const B = addr('b');
const C = addr('c');

test('parseAmount is exact and strict', () => {
  assert.equal(parseAmount('1.5', 8), 150000000n);
  assert.equal(parseAmount('0.00000001', 8), 1n);
  assert.equal(parseAmount('12', 0), 12n);
  assert.equal(parseAmount('184467440737.09551615', 8), 2n ** 64n - 1n);
  assert.throws(() => parseAmount('184467440737.09551616', 8), /too large/);
  for (const bad of ['', '-1', '1e5', '1,5', '1.', '.5', 'abc', '0', '0.0', ' 1 2']) assert.throws(() => parseAmount(bad, 8), undefined, bad);
  assert.throws(() => parseAmount('1.123456789', 8), /more than 8 digits/);
  assert.throws(() => parseAmount('1.5', 0), /more than 0 digits/);
  assert.throws(() => parseAmount('1', -1), /decimals/);
});

test('formatAmount is the inverse of parseAmount', () => {
  for (const [text, d] of [['1.5', 8], ['0.00000001', 8], ['12', 0], ['100', 2]]) assert.equal(formatAmount(parseAmount(text, d), d), text);
});

test('parseRecipients reads address and amount lines, in any common separator', async () => {
  const text = `address,amount\n${A}, 1.5\n${B};2\n# a note\n\n${C}\t0.25\n`;
  const { rows, errors } = await parseRecipients(text, { decimals: 8 });
  assert.deepEqual(errors, []);
  assert.deepEqual(rows.map((r) => [r.line, r.address, r.amount]), [[2, A, 150000000n], [3, B, 200000000n], [6, C, 25000000n]]);
});

test('parseRecipients: one amount for everyone, and quoted CSV cells', async () => {
  const { rows, errors } = await parseRecipients(`"${A}"\n${B}\n${C},"3"`, { decimals: 2, sameAmount: '1' });
  assert.deepEqual(errors, []);
  assert.deepEqual(rows.map((r) => r.amount), [100n, 100n, 300n]);
});

test('parseRecipients catches typos, duplicates, missing amounts and the sender', async () => {
  const typo = A.slice(0, -1) + (A.endsWith('a') ? 'b' : 'a');
  const text = [typo, `${A} 1`, `${A} 2`, B, `${C} 1 2`, `${C} -1`, 'hello 1', `${addr('sender')} 1`].join('\n');
  const { rows, errors } = await parseRecipients(text, { decimals: 8, exclude: [addr('sender')] });
  assert.deepEqual(rows.map((r) => r.address), [A]);
  const why = Object.fromEntries(errors.map((e) => [e.line, e.why]));
  assert.match(why[1], /typo|not a Koinos address/);
  assert.match(why[3], /already on line 2/);
  assert.match(why[4], /no amount/);
  assert.match(why[5], /more than an address/);
  assert.match(why[6], /not an amount/);
  assert.match(why[7], /not a Koinos address/);
  assert.match(why[8], /sender or the token/);
});

test('parseRecipients refuses more than the limit, and very long input', async () => {
  const many = Array.from({ length: LIMITS.recipients + 3 }, (_, i) => `${addr(`r${i}`)} 1`).join('\n');
  const { rows, errors } = await parseRecipients(many, { decimals: 0 });
  assert.equal(rows.length, LIMITS.recipients);
  assert.match(errors.at(-1).why, /more than 2000 recipients/);
  await assert.rejects(parseRecipients('x'.repeat(LIMITS.listBytes + 1), { decimals: 0 }), /too long/);
});

test('fromHolders: same amount, leaving out the sender, contracts and small holders', () => {
  const holders = [{ address: A, balance: '500' }, { address: B, balance: '5' }, { address: C, balance: '1000' }, { address: addr('x'), balance: '0' }];
  const { rows, left } = fromHolders(holders, { mode: 'same', amount: 7n, exclude: [C], minBalance: 10n });
  assert.deepEqual(rows.map((r) => [r.address, r.amount]), [[A, 7n]]);
  assert.deepEqual(left, { excluded: 1, small: 1, zero: 1, overLimit: 0 });
});

test('fromHolders: split by share never sends more than the total', () => {
  const holders = [{ address: A, balance: '1' }, { address: B, balance: '1' }, { address: C, balance: '1' }];
  const { rows } = fromHolders(holders, { mode: 'share', total: 100n });
  assert.deepEqual(rows.map((r) => r.amount), [33n, 33n, 33n]);
  assert.ok(totalOf(rows) <= 100n);
  // A holder whose share rounds to 0 is left out (and counted).
  const tiny = fromHolders([{ address: A, balance: '1000000' }, { address: B, balance: '1' }], { mode: 'share', total: 10n });
  assert.deepEqual(tiny.rows.map((r) => r.address), [A]);
  assert.equal(tiny.left.zero, 1);
  assert.throws(() => fromHolders(holders, { mode: 'share', total: 0n }), /more than 0/);
  assert.throws(() => fromHolders(holders, { mode: 'other' }), /pick how/);
});

test('fromHolders keeps the biggest holders when over the limit', () => {
  const holders = Array.from({ length: 5 }, (_, i) => ({ address: addr(`h${i}`), balance: String(i + 1) }));
  const { rows, left } = fromHolders(holders, { mode: 'same', amount: 1n, limit: 2 });
  assert.deepEqual(rows.map((r) => r.address), [addr('h4'), addr('h3')]);
  assert.equal(left.overLimit, 3);
});

test('holdersFromFile accepts the token holders tool\'s file only', () => {
  assert.throws(() => holdersFromFile({ standard: 'something-else' }), /not a token holders file/);
});

test('toBatches splits in order', () => {
  const rows = [1, 2, 3, 4, 5].map((n) => ({ address: addr(`b${n}`), amount: BigInt(n) }));
  assert.deepEqual(toBatches(rows, 2).map((b) => b.map((r) => r.amount)), [[1n, 2n], [3n, 4n], [5n]]);
  assert.throws(() => toBatches(rows, 0), /whole number/);
  assert.equal(LIMITS.batch, 40);
});

test('planId changes with any change to the plan', async () => {
  const base = { chainId: 'x', token: A, sender: B, rows: [{ address: C, amount: 1n }] };
  const id = await planId(base);
  assert.match(id, /^[0-9a-f]{64}$/);
  assert.equal(await planId({ ...base }), id);
  assert.notEqual(await planId({ ...base, rows: [{ address: C, amount: 2n }] }), id);
  assert.notEqual(await planId({ ...base, chainId: 'y' }), id);
});

test('reportCsv lists every recipient with its batch, and cannot inject formulas', () => {
  const rows = [{ address: A, amount: 150000000n }, { address: B, amount: 1n }];
  const csv = reportCsv({ rows, batches: [[rows[0]], [rows[1]]], results: [{ status: 'confirmed', transactionId: '0x12' }], decimals: 8, symbol: '=HYPERLINK("x")' });
  const lines = csv.trim().split('\n');
  assert.equal(lines.length, 3);
  assert.match(lines[0], /^address,"amount \(=HYPERLINK\(""x""\)\)"/);
  assert.equal(lines[1], `${A},1.5,1,confirmed,0x12`);
  assert.equal(lines[2], `${B},0.00000001,2,not sent,`);
  const evil = reportCsv({ rows, batches: [rows], results: [{ status: '=cmd', transactionId: '@x' }], decimals: 8, symbol: 'T' });
  assert.match(evil, /'=cmd,'@x/);
});

test('AB-146: a holder listed twice is paid once, and a holders file that lists one twice is refused', async () => {
  const P = await import('../src/plan.js');
  const { Signer } = await import('koilib');
  const { randomBytes } = await import('node:crypto');
  const [x, y] = [0, 1].map(() => new Signer({ privateKey: randomBytes(32).toString('hex') }).getAddress());
  const { rows } = P.fromHolders([{ address: x, balance: '100' }, { address: x, balance: '100' }, { address: y, balance: '50' }], { mode: 'same', amount: 5n });
  assert.deepEqual(rows.map((r) => r.address), [x, y]);
  const file = { standard: 'koinos-token-holders/1', token: '19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK', decimals: 8, totalSupply: '300', complete: true, readAt: '2026-12-10T00:00:00Z',
    holders: [{ address: x, balance: '100' }, { address: x, balance: '100' }, { address: y, balance: '100' }] };
  assert.throws(() => P.holdersFromFile(file), /twice/);
});
