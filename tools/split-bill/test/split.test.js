// Split the bill: shares add up exactly, links round-trip and refuse damage, who paid is read once.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  LIMITS, billLink, billStatus, billTotal, checkBill, cleanLabel, makeBill, readBillLink, readPeople, shareAmounts, shareLink,
  shareRequest, splitEvenly,
} from '../src/split.js';
import { KOIN, memoFor, readRequestLink } from '../../pay-links/src/request.js';
import { payEntry, txEntry } from '../../pay-links/test/helpers.js';
import { addressFrom } from '../../token-report-card/test/fixtures.js';

const JO = addressFrom('split-jo'); // paid the restaurant, gets paid back
const SAM = addressFrom('split-sam');
const LEE = addressFrom('split-lee');
const TOKEN = addressFrom('split-token');
const E8 = 100000000n;
const ids = ['AAAAAAAAAAA1', 'AAAAAAAAAAA2', 'AAAAAAAAAAA3'];

const dinner = () => checkBill({
  to: JO, name: 'jo-pizza', note: 'Pizza Friday',
  shares: [{ who: 'Sam', amount: '40', id: ids[0] }, { who: 'Lee', amount: '40', id: ids[1] }, { who: '@ana', amount: '40.00000001', id: ids[2] }],
});

function historyNode(history) {
  const calls = [];
  const fetchFn = async (url, init) => {
    const { method, params } = JSON.parse(init.body);
    calls.push(method);
    if (method !== 'account_history.get_account_history') throw new Error(`unexpected ${method}`);
    const list = [...(history[params.address] ?? [])].sort((a, b) => Number(b.seq_num) - Number(a.seq_num));
    const before = params.seq_num === undefined ? Infinity : Number(params.seq_num);
    const result = { values: list.filter((e) => Number(e.seq_num) <= before).slice(0, params.limit) };
    return new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result }), { headers: { 'content-type': 'application/json' } });
  };
  return { fetchFn, calls };
}

test('splitEvenly: shares always add up to the total; leftovers go one unit at a time to the first', () => {
  assert.deepEqual(splitEvenly(120n, 3), [40n, 40n, 40n]);
  assert.deepEqual(splitEvenly(100n, 3), [34n, 33n, 33n]);
  assert.deepEqual(splitEvenly(5n, 5), [1n, 1n, 1n, 1n, 1n]);
  for (const [t, n] of [[1n, 1], [999999999999n, 7], [2n ** 64n - 1n, 20], [17n, 16]]) {
    const s = splitEvenly(t, n);
    assert.equal(s.reduce((a, b) => a + b, 0n), t);
    assert.ok(s.every((v) => v > 0n));
    assert.ok(s[0] - s.at(-1) <= 1n, 'nobody pays more than one unit more than another');
  }
  assert.throws(() => splitEvenly(2n, 3), /too small/);
  assert.throws(() => splitEvenly(10n, 0), /at least one/);
});

test('readPeople: one per line, names and fixed amounts, no doubles, at most 20', () => {
  assert.deepEqual(readPeople('Sam\n  @lee  \n\nAna: 12.5\nBo = 1000'), [
    { who: 'Sam', amount: null }, { who: '@lee', amount: null }, { who: 'Ana', amount: '12.5' }, { who: 'Bo', amount: '1000' },
  ]);
  assert.deepEqual(readPeople('Mary Jane\nTable 4\nRoom 101: 3'), [{ who: 'Mary Jane', amount: null }, { who: 'Table 4', amount: null }, { who: 'Room 101', amount: '3' }], 'a name ending in a number stays a name');
  assert.throws(() => readPeople(''), /Add the people/);
  assert.throws(() => readPeople('Sam\nsam'), /twice/);
  for (const line of ['Ana 50', 'Mary Jane 12.50', 'Lee 7.5']) assert.throws(() => readPeople(line), /Put a colon before it/, line);
  assert.deepEqual(readPeople('Table 12\nPlayer1\nPlayer 10').map((p) => p.who), ['Table 12', 'Player1', 'Player 10'], 'names with a number still work');
  assert.throws(() => readPeople('12'), /Give each person a name/);
  assert.throws(() => readPeople('Bad: abc'), /not an amount/);
  assert.throws(() => readPeople('Neg: -5'), /not an amount/);
  assert.throws(() => readPeople('Sam:'), /not an amount/);
  assert.throws(() => readPeople(': 12'), /Give each person a name/);
  assert.throws(() => readPeople(Array.from({ length: 21 }, (_, i) => `P${i}`).join('\n')), /at most 20/);
  assert.equal(cleanLabel('Sam~x‮'), 'Sam x');
  assert.equal(cleanLabel('x'.repeat(50)).length, LIMITS.label);
});

test('shareAmounts: fixed amounts first, the rest split evenly; totals must add up', () => {
  const people = readPeople('Sam\nLee\nAna: 50');
  const { shares, total } = shareAmounts(people, '150', 8);
  assert.deepEqual(shares, [50n * E8, 50n * E8, 50n * E8]);
  assert.equal(total, 150n * E8);
  assert.deepEqual(shareAmounts(readPeople('Sam\nLee\nAna'), '1', 8).shares, [33333334n, 33333333n, 33333333n]);
  assert.deepEqual(shareAmounts(readPeople('Sam: 5\nLee: 7'), '', 8), { shares: [5n * E8, 7n * E8], total: 12n * E8 });
  assert.throws(() => shareAmounts(readPeople('Sam: 5\nLee'), '', 8), /Type the total/);
  assert.throws(() => shareAmounts(readPeople('Sam: 5\nLee: 7'), '13', 8), /add up to 12, not the total of 13/);
  assert.throws(() => shareAmounts(readPeople('Sam: 20\nLee'), '10', 8), /more than the total/);
  assert.throws(() => shareAmounts(readPeople('Sam\nLee'), '0.00000001', 8), /too small/);
  assert.throws(() => shareAmounts(readPeople('Sam: 1.5'), '', 0), /decimal places/);
});

test('a bill link round-trips; each share is a Pay me link to the same payee with its own number', async () => {
  const bill = await dinner();
  const link = billLink(bill);
  assert.ok(link.startsWith('https://koinos-tools.pages.dev/split-bill/?'));
  const back = await readBillLink(new URL(link).search);
  assert.deepEqual(back, bill);
  assert.equal(billTotal(bill, 8), 120n * E8 + 1n);
  const r = shareRequest(bill, 1);
  assert.deepEqual(r, { to: JO, name: 'jo-pizza', token: KOIN, amount: '40', note: "Pizza Friday: Lee's share", id: ids[1] });
  const pay = await readRequestLink(new URL(shareLink(bill, 1)).search);
  assert.equal(pay.to, JO);
  assert.equal(pay.id, ids[1]);
  assert.ok(shareLink(bill, 0).startsWith('https://koinos-tools.pages.dev/pay-links/?'));
  const other = await checkBill({ to: JO, token: TOKEN, shares: [{ who: 'Sam', amount: '1', id: ids[0] }] });
  assert.equal(new URL(billLink(other)).searchParams.get('token'), TOKEN);
  assert.equal(await readBillLink('?to=' + JO), null, 'no shares: not a bill');
});

test('damaged or tricky bill links are refused', async () => {
  const link = new URL(billLink(await dinner()));
  const variant = (fn) => {
    const u = new URL(link);
    fn(u.searchParams);
    return u.search;
  };
  await assert.rejects(readBillLink(variant((p) => p.append('to', SAM))), /appears twice/);
  await assert.rejects(readBillLink(variant((p) => p.append('s', `Sam~1~${ids[0]}`))), /same request number/);
  await assert.rejects(readBillLink(variant((p) => p.append('s', 'sam~1~AAAAAAAAAAA9'))), /twice/);
  await assert.rejects(readBillLink(variant((p) => p.append('s', 'Bo~1'))), /damaged/);
  await assert.rejects(readBillLink(variant((p) => p.append('s', 'Bo~-1~AAAAAAAAAAA9'))), /not a plain number/);
  await assert.rejects(readBillLink(variant((p) => p.append('s', 'Bo~1~bad'))), /request number/);
  await assert.rejects(readBillLink(variant((p) => p.set('to', `${JO.slice(0, -1)}x`))), /typo|not a Koinos address/);
  await assert.rejects(readBillLink(variant((p) => { for (let i = 0; i < 18; i += 1) p.append('s', `P${i}~1~AAAAAAAAAB${String.fromCharCode(65 + i)}`); })), /more than 20/);
  const odd = await readBillLink(variant((p) => p.set('s', 'Bo‮<b>~1~AAAAAAAAAAA9')));
  assert.equal(odd.shares.length, 1);
  assert.equal(odd.shares[0].who, 'Bo <b>', 'invisible characters removed; shown as text by the page');
});

test('billStatus: one transaction paying two shares is shared out once, and a receiver tax is taken off once', async () => {
  const bill = await dinner();
  const both = await txEntry(1, {
    calls: [{ from: SAM, to: JO, value: 40n * E8, memo: memoFor(ids[0]) }, { from: SAM, to: JO, value: 40n * E8, memo: memoFor(ids[1]) }],
    events: [{ from: SAM, to: JO, value: 80n * E8 }, { from: JO, to: LEE, value: 10n * E8 }], // 10 taken from the receiver
  });
  let s = await billStatus('https://api.koinos.io', bill, 8, { fetchFn: historyNode({ [JO]: [both] }).fetchFn });
  assert.deepEqual(s.shares.map((x) => x.paid), [30n * E8, 40n * E8, 0n], 'the 10 that left comes off once, from the first share');
  const short = await txEntry(2, {
    calls: [{ from: SAM, to: JO, value: 40n * E8, memo: memoFor(ids[0]) }, { from: SAM, to: JO, value: 40n * E8, memo: memoFor(ids[1]) }],
    events: [{ from: SAM, to: JO, value: 40n * E8 }], // only one share's worth arrived
  });
  s = await billStatus('https://api.koinos.io', bill, 8, { fetchFn: historyNode({ [JO]: [short] }).fetchFn });
  assert.deepEqual(s.shares.map((x) => x.status), ['paid', 'unpaid', 'unpaid'], 'one delivery never counts for two shares');
});

test('makeBill gives every share a fresh request number', async () => {
  const people = readPeople('Sam\nLee\nAna');
  const { shares } = shareAmounts(people, '10', 8);
  const bill = await makeBill({ to: JO, people, amounts: shares, decimals: 8 });
  assert.equal(new Set(bill.shares.map((s) => s.id)).size, 3);
  assert.deepEqual(bill.shares.map((s) => s.amount), ['3.33333334', '3.33333333', '3.33333333']);
});

test('billStatus: one history read finds every share; part payments, wrong memos, failed and other tokens', async () => {
  const bill = await dinner();
  const history = [
    await payEntry(1, { from: SAM, to: JO, value: 40n * E8, memo: memoFor(ids[0]) }), // Sam paid
    await payEntry(2, { from: LEE, to: JO, value: 10n * E8, memo: memoFor(ids[1]) }), // Lee part paid
    await payEntry(3, { from: LEE, to: JO, value: 30n * E8, memo: memoFor(ids[1]), reverted: true }), // failed: does not count
    await payEntry(4, { from: LEE, to: JO, value: 30n * E8, memo: memoFor(ids[2]), token: TOKEN }), // another token: does not count
    await payEntry(5, { from: LEE, to: JO, value: 30n * E8, memo: 'pay:Someone12345' }), // another memo
    await txEntry(6, { calls: [{ from: SAM, to: JO, value: 40n * E8, memo: memoFor(ids[0]) }], events: [{ from: SAM, to: JO, value: 40n * E8 }] }), // Sam paid twice
  ];
  const node = historyNode({ [JO]: history });
  const s = await billStatus('https://api.koinos.io', bill, 8, { fetchFn: node.fetchFn });
  assert.deepEqual(s.shares.map((x) => [x.who, x.status, x.paid]), [['Sam', 'paid', 80n * E8], ['Lee', 'part', 10n * E8], ['@ana', 'unpaid', 0n]]);
  assert.equal(s.paidCount, 1);
  assert.equal(s.paid, 50n * E8, 'an overpaid share counts only up to what it owed');
  assert.equal(s.total, 120n * E8 + 1n);
  assert.equal(s.complete, true);
  assert.ok(node.calls.every((m) => m === 'account_history.get_account_history'));
  assert.equal(node.calls.length, 1, 'one read for the whole bill');
  const limited = await billStatus('https://api.koinos.io', bill, 8, { fetchFn: node.fetchFn, maxEntries: 2 });
  assert.equal(limited.complete, false);
});

test('reminderFor: a plain nudge with the share, the note and the pay link', async () => {
  const { reminderFor } = await import('../src/split.js');
  const bill = await dinner();
  assert.equal(reminderFor(bill, bill.shares[1], { amount: '40', symbol: 'KOIN', link: 'https://x/pay-links/?id=1' }),
    'Hi Lee, a friendly reminder for Pizza Friday: your share is 40 KOIN. You can pay it here: https://x/pay-links/?id=1');
  assert.doesNotMatch(reminderFor({ ...bill, note: '' }, bill.shares[0], { amount: '1', symbol: 'KOIN', link: 'l' }), / for /);
});

test('an amount typed without a colon is asked about, however it is written', () => {
  for (const [line, hint] of [['Ana $50', 'Ana: 50'], ['Ana 50 KOIN', 'Ana: 50'], ['50 Ana', 'Ana: 50'], ['$50 Ana', 'Ana: 50'], ['Ana 5', 'Ana: 5'],
    ['Ana - 50', 'Ana: 50'], ['Ana$50', 'Ana: 50'], ['Mary Jane 12.50 usd', 'Mary Jane: 12.50'], ['@lee 20', '@lee: 20']]) {
    assert.throws(() => readPeople(line), (e) => e.message.includes(`like "${hint}"`), line);
  }
  assert.deepEqual(readPeople('Table 4\nPlayer 1\nSam2\nMary-Jane\nAnne Marie\n3rd floor').map((p) => p.who), ['Table 4', 'Player 1', 'Sam2', 'Mary-Jane', 'Anne Marie', '3rd floor']);
});

test('nothing left for the others is said in those words', () => {
  assert.throws(() => shareAmounts(readPeople('Ana: 100\nBo'), '100', 8), /already make 100, so nothing is left for Bo\./);
});
