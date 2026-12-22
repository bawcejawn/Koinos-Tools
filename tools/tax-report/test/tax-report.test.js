// Yearly tax report: the year, paging through history, rows for each kind of entry, Koinly's format, safe cells.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { KOINLY_COLUMNS, unreadRows, LIMITS, collectYear, koinlyCsv, plainCsv, summary, taxRows, yearRange } from '../src/tax-report.js';

const KOIN = '19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK';
const VHP = '12Y5vW6gk8GceH53YfRkRre2Rrcsgw7Naq';
const UP = '17t977jJZ7DYKPQsjqtStbpvmde1DditXW';
const FRIEND = '1NsQbH5AhQXgtSNg1ejpFqTi2hmCWz1eQS';
const tok = (address, symbol, decimals = 8) => ({ address, symbol, decimals });
const koin = tok(KOIN, 'KOIN');
const up = tok(UP, 'UP');
const T = (iso) => Date.parse(iso);
const item = (time, title, tags, moves, extra = {}) => ({ kind: 'tx', id: `0x1220${'ab'.repeat(32)}`, time, words: { title, tags, moves, failed: false }, ...extra });

test('the year: UTC bounds, only real years', () => {
  assert.deepEqual(yearRange(2025), [Date.UTC(2025, 0, 1), Date.UTC(2026, 0, 1)]);
  assert.throws(() => yearRange(2019), /Pick a year/);
  assert.throws(() => yearRange(new Date().getUTCFullYear() + 1), /Pick a year/);
  assert.throws(() => yearRange('x'), /Pick a year/);
});

test('paging: reads newest first until the year before, keeps only the year, counts undated entries', async () => {
  const pages = [
    { items: [{ time: T('2026-02-01T00:00:00Z') }, { time: null }, { time: T('2025-12-31T23:00:00Z') }], next: 10n },
    { items: [{ time: T('2025-06-01T00:00:00Z') }, { time: T('2024-12-31T23:59:59Z') }], next: 5n },
    { items: [{ time: T('2024-01-01T00:00:00Z') }], next: null },
  ];
  const asked = [];
  const seen = [];
  const r = await collectYear(async (before) => {
    asked.push(before);
    return pages[asked.length - 1];
  }, 2025, { onProgress: (p) => seen.push(p) });
  assert.deepEqual(asked, [null, 10n], 'stops once it reaches 2024');
  assert.equal(r.items.length, 2);
  assert.equal(r.complete, true);
  assert.equal(r.undated, 1);
  assert.deepEqual(seen.at(-1), { read: 5, found: 2 });
  const forever = await collectYear(async () => ({ items: [{ time: T('2025-05-01T00:00:00Z') }], next: 1n }), 2025, { maxEntries: 3 });
  assert.equal(forever.capped, true);
  assert.equal(forever.items.length, 3);
  const short = await collectYear(async () => ({ items: [], next: null }), 2025);
  assert.deepEqual(short, { items: [], complete: true, capped: false, undated: 0 });
  assert.ok(LIMITS.maxEntries >= 1000);
});

test('rows: swaps are trades with their KOIN value, sends and receipts, airdrops, block rewards; failed and approvals left out', () => {
  const items = [
    item(T('2025-03-02T10:00:00Z'), 'Sent 5 KOIN to a friend', ['sent'], [{ direction: 'out', token: koin, amount: 500000000n, other: FRIEND }]),
    item(T('2025-03-01T10:00:00Z'), 'Swapped 10 KOIN for 2 UP on A Few Pools', ['swap'], [{ direction: 'out', token: koin, amount: 1000000000n, other: 'pool' }, { direction: 'in', token: up, amount: 200000000n, other: 'pool' }]),
    item(T('2025-03-03T10:00:00Z'), 'Received 1 UP', ['received'], [{ direction: 'in', token: up, amount: 100000000n, other: null }]),
    item(T('2025-03-04T10:00:00Z'), 'Burned 3 KOIN for 3 VHP', ['burn'], [{ direction: 'out', token: koin, amount: 300000000n, other: null }, { direction: 'in', token: tok(VHP, 'VHP'), amount: 300000000n, other: null }]),
    { kind: 'block', height: 99n, id: null, time: T('2025-03-05T10:00:00Z'), words: { title: 'Made block 99', tags: ['block'], failed: false, moves: [{ direction: 'in', token: koin, amount: 12345678n, other: null }, { direction: 'out', token: tok(VHP, 'VHP'), amount: 10000000n, other: null }] } },
    item(T('2025-03-06T10:00:00Z'), 'A transaction you sent failed', ['failed'], [], { words: { title: 'x', tags: ['failed'], moves: [], failed: true } }),
    item(T('2025-03-07T10:00:00Z'), 'Allowed a contract to spend UP', ['approval'], []),
  ];
  const rows = taxRows(items);
  assert.deepEqual(rows.map((r) => [r.type, r.sent?.amount ?? '', r.sent?.symbol ?? '', r.received?.amount ?? '', r.received?.symbol ?? '', r.koinValue, r.label]), [
    ['trade', '10', 'KOIN', '2', 'UP', '10', ''],
    ['withdrawal', '5', 'KOIN', '', '', '5', ''],
    ['airdrop', '', '', '1', 'UP', '', 'airdrop'],
    ['trade', '3', 'KOIN', '3', 'VHP', '3', ''],
    ['reward', '', '', '0.12345678', 'KOIN', '0.12345678', 'mining'],
    ['withdrawal', '0.1', 'VHP', '', '', '', 'cost'],
  ]);
  assert.equal(rows[4].tx, 'block 99');
  const s = summary(rows);
  assert.equal(s.counts.trade, 2);
  assert.equal(s.counts.reward, 1);
  assert.equal(s.tokens.find((t) => t.symbol === 'KOIN').out, 18);
});

test('Koinly file: its columns, UTC dates, no fee, tokens by address, no made-up money value; the plain file says it in words', () => {
  const rows = taxRows([item(T('2025-03-01T10:00:00Z'), 'Swapped 10 KOIN for 2 UP', ['swap'], [{ direction: 'out', token: koin, amount: 1000000000n, other: 'p' }, { direction: 'in', token: up, amount: 200000000n, other: 'p' }])]);
  const lines = koinlyCsv(rows).trim().split('\r\n');
  assert.equal(lines[0], KOINLY_COLUMNS.join(','));
  assert.equal(lines[1], `2025-03-01 10:00:00,10,KOIN,2,UP:${UP},,,,,,Swapped 10 KOIN for 2 UP,0x1220${'ab'.repeat(32)}`);
  const plain = plainCsv(rows).trim().split('\r\n');
  assert.match(plain[1], /^2025-03-01T10:00:00Z,Swap or trade,10,KOIN,2,UP,10,/);
});

test('cells from the chain can never become spreadsheet formulas', () => {
  const evil = tok(UP, '=HYPERLINK("x")');
  const rows = taxRows([item(T('2025-03-01T10:00:00Z'), '=cmd|calc', ['received'], [{ direction: 'in', token: evil, amount: 1n, other: FRIEND }])]);
  const csv = koinlyCsv(rows);
  assert.doesNotMatch(csv, /,=/);
  assert.match(csv, /,'=cmd\|calc,/);
  assert.match(csv, /,HYPERLINKx:17t977/, 'a symbol keeps letters, digits, dots and dashes only');
});

test('pool deposits and withdrawals are their own type, never "Sent" (walk-through, 2026-12-16)', () => {
  const KOIN_T = { symbol: 'KOIN', decimals: 8, address: '19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK' };
  const UP = { symbol: 'UP', decimals: 8, address: '1AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' };
  const items = [
    { id: '0x1', time: Date.UTC(2026, 1, 1), words: { title: 'Put 1 KOIN and 2 UP into a pool', tags: ['liquidity', 'liquidity-in'], failed: false, moves: [{ direction: 'out', token: KOIN_T, amount: 100000000n, other: 'pool' }, { direction: 'out', token: UP, amount: 200000000n, other: 'pool' }] } },
    { id: '0x2', time: Date.UTC(2026, 1, 2), words: { title: 'Took 1 KOIN out of a pool', tags: ['liquidity', 'liquidity-out'], failed: false, moves: [{ direction: 'in', token: KOIN_T, amount: 100000000n, other: 'pool' }] } },
  ];
  const rows = taxRows(items);
  assert.deepEqual(rows.map((r) => [r.type, r.label]), [['pool-in', ''], ['pool-in', ''], ['pool-out', '']], 'no pool-share token (A Few Pools): Koinly refuses its liquidity tags there');
  const plain = plainCsv(rows);
  assert.doesNotMatch(plain, /,Sent,/);
  assert.match(plain, /Put into a pool/);
  assert.match(plain, /Taken out of a pool/);
  const s = summary(rows);
  assert.equal(s.counts.withdrawal, 0);
  assert.equal(s.counts['pool-in'] + s.counts['pool-out'], 3);
});

const out = (token, amount, other = FRIEND) => ({ direction: 'out', token, amount, other });
const into = (token, amount, other = FRIEND) => ({ direction: 'in', token, amount, other });
const one = (tags, moves, options) => taxRows([item(T('2025-03-01T10:00:00Z'), 'x', tags, moves)], options)
  .map((r) => [r.type, r.sent ? `${r.sent.amount} ${r.sent.symbol}` : '', r.received ? `${r.received.amount} ${r.received.symbol}` : '', r.koinValue, r.label]);

test('a swap split over two routes, or with change handed back, is ONE trade and never income', () => {
  assert.deepEqual(one(['swap'], [out(koin, 600000000n), out(koin, 400000000n), into(up, 100000000n), into(up, 50000000n)]), [['trade', '10 KOIN', '1.5 UP', '10', '']]);
  assert.deepEqual(one(['swap'], [out(koin, 1000000000n), into(koin, 100000000n), into(up, 100000000n)]), [['trade', '9 KOIN', '1 UP', '9', '']]);
});

test('a loop trade counts only what was gained or lost', () => {
  assert.deepEqual(one(['swap'], [out(koin, 500000000n), into(koin, 510000000n)]), [['gain', '', '0.1 KOIN', '0.1', 'realized gain']]);
  assert.deepEqual(one(['swap'], [out(koin, 500000000n), into(koin, 490000000n)]), [['loss', '0.1 KOIN', '', '0.1', 'realized gain']]);
  assert.deepEqual(one(['swap'], [out(koin, 5n), into(koin, 5n)]), []);
});

test('a trade for several tokens does not claim one of them was worth all the KOIN', () => {
  const vhp = tok(VHP, 'VHP');
  assert.deepEqual(one(['swap'], [out(koin, 1000000000n), into(up, 100000000n), into(vhp, 200000000n)]), [['trade', '10 KOIN', '1 UP', '', ''], ['deposit', '', '2 VHP', '', '']]);
});

test('a trade a bot made with an allowance is a trade; getting only junk back is not', () => {
  assert.deepEqual(one(['sent', 'exchange'], [out(koin, 1000000000n), into(up, 100000000n)]), [['trade', '10 KOIN', '1 UP', '10', '']]);
  const junk = { ...tok(FRIEND, 'claim-now.com'), check: { status: 'unknown' } };
  assert.deepEqual(one(['sent', 'exchange'], [out(koin, 1000000000n), into(junk, 1n)]).map((r) => r[0]), ['withdrawal', 'deposit']);
});

test('KoinDX pool shares: one trade per coin against its part of the shares, tagged the way Koinly wants', () => {
  const lp = tok(FRIEND, 'KOINDX-LP');
  assert.deepEqual(one(['liquidity', 'liquidity-in'], [out(koin, 100000000n), out(up, 200000000n), into(lp, 101n, null)]), [
    ['pool-in', '1 KOIN', '0.0000005 KOINDX-LP', '1', 'liquidity in'], ['pool-in', '2 UP', '0.00000051 KOINDX-LP', '', 'liquidity in'],
  ]);
  assert.deepEqual(one(['liquidity', 'liquidity-out'], [out(lp, 100n), into(koin, 100000000n), into(up, 200000000n)]).map((r) => r.at(-1)), ['liquidity out', 'liquidity out']);
});

test('a fake KOIN is never added to the real one, and is named by its address', () => {
  const fake = { ...tok(UP, 'KOIN'), check: { status: 'lookalike', real: { symbol: 'KOIN' } } };
  const items = [item(1, 'x', ['received'], [into(koin, 100000000n)]), item(2, 'x', ['received'], [into(fake, 99900000000n)])];
  const rows = taxRows(items);
  assert.deepEqual(rows.map((r) => r.received.symbol), ['KOIN', 'KOIN (17t977…)']);
  assert.deepEqual(summary(rows).tokens.map((t) => [t.symbol, t.in]), [['KOIN', 1], ['KOIN (17t977…)', 999]]);
  assert.match(koinlyCsv(rows), new RegExp(`,999,KOIN:${UP},`));
  assert.equal(taxRows(items, { skipJunk: true }).length, 1, 'junk sent to the wallet can be left out');
  assert.equal(taxRows(items, { skipJunk: true, notSpam: new Set([UP]) }).length, 2, 'unless the person said it is not junk');
  const sold = [...items, item(3, 'x', ['swap'], [out(fake, 99900000000n), into(koin, 5n)])];
  assert.equal(taxRows(sold, { skipJunk: true }).length, 3, 'a token that was also sold keeps its receipt, or the sale would have no source');
});

test('totals are exact, and KOIN comes first whatever else moved', () => {
  const rows = taxRows([item(1, 'x', ['received'], [into(up, 10n ** 20n)]), item(2, 'x', ['received'], [into(koin, 10000000n)]), item(3, 'x', ['received'], [into(koin, 20000000n)])]);
  const s = summary(rows);
  assert.equal(s.tokens[0].symbol, 'KOIN');
  assert.equal(s.tokens[0].in, 0.3);
});

test('a token with no readable decimals never puts raw units in the tax file', () => {
  const rows = taxRows([item(1, 'x', ['received'], [into(tok(UP, 'UP', null), 123456789n)])]);
  assert.equal(unreadRows(rows), 1);
  assert.equal(koinlyCsv(rows).trim().split('\r\n').length, 1);
  assert.match(plainCsv(rows), /123456789 raw units,UP/);
});

test('entries a busy node could not date are asked for again before they are left out', async () => {
  const waits = [];
  let tries = 0;
  const page = { items: [{ kind: 'tx', id: '0x1', time: null }, { time: T('2025-05-01T00:00:00Z') }], next: null };
  const r = await collectYear(async () => page, 2025, {
    wait: async (ms) => waits.push(ms),
    redate: async (items) => { tries += 1; if (tries === 2) items[0].time = T('2025-06-01T00:00:00Z'); },
  });
  assert.equal(r.items.length, 2);
  assert.equal(r.undated, 0);
  assert.deepEqual(waits, [1500, 3000]);
  const never = await collectYear(async () => ({ items: [{ kind: 'tx', id: '0x1', time: null }], next: null }), 2025, { wait: async () => {}, redate: async () => {} });
  assert.equal(never.undated, 1);
  const hopeless = await collectYear(async () => ({ items: [{ kind: 'unknown' }, { kind: 'tx', id: null, time: null }], next: null }), 2025, { wait: async () => assert.fail('nothing to ask again for'), redate: async () => {} });
  assert.equal(hopeless.undated, 2, 'entries that can never have a date cost no waiting');
});

test('a payment in the same transaction as a trade is its own row, and not part of the price', () => {
  const paid = { ...out(koin, 1000000000n), other: FRIEND, payment: true };
  const rows = taxRows([item(1, 'x', ['swap'], [paid, out(koin, 500000000n), into(up, 200000000n)])]);
  assert.deepEqual(rows.map((r) => [r.type, r.sent?.amount, r.received?.amount]), [['withdrawal', '10', undefined], ['trade', '5', '2']]);
});
