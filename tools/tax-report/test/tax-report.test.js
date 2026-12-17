// Yearly tax report: the year, paging through history, rows for each kind of entry, Koinly's format, safe cells.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { KOINLY_COLUMNS, LIMITS, collectYear, koinlyCsv, plainCsv, summary, taxRows, yearRange } from '../src/tax-report.js';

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

test('Koinly file: its columns, UTC dates, no fee, value in KOIN; the plain file says it in words', () => {
  const rows = taxRows([item(T('2025-03-01T10:00:00Z'), 'Swapped 10 KOIN for 2 UP', ['swap'], [{ direction: 'out', token: koin, amount: 1000000000n, other: 'p' }, { direction: 'in', token: up, amount: 200000000n, other: 'p' }])]);
  const lines = koinlyCsv(rows).trim().split('\r\n');
  assert.equal(lines[0], KOINLY_COLUMNS.join(','));
  assert.equal(lines[1], `2025-03-01 10:00:00 UTC,10,KOIN,2,UP,,,10,KOIN,,Swapped 10 KOIN for 2 UP,0x1220${'ab'.repeat(32)}`);
  const plain = plainCsv(rows).trim().split('\r\n');
  assert.match(plain[1], /^2025-03-01T10:00:00Z,Swap or trade,10,KOIN,2,UP,10,/);
});

test('cells from the chain can never become spreadsheet formulas', () => {
  const evil = tok(UP, '=HYPERLINK("x")');
  const rows = taxRows([item(T('2025-03-01T10:00:00Z'), '=cmd|calc', ['received'], [{ direction: 'in', token: evil, amount: 1n, other: FRIEND }])]);
  const csv = koinlyCsv(rows);
  assert.doesNotMatch(csv, /,=/);
  assert.match(csv, /,'=cmd\|calc,/);
  assert.match(csv, /,HYPERLINKx,/, 'a symbol keeps letters, digits, dots and dashes only');
});

test('pool deposits and withdrawals are their own type, never "Sent" (walk-through, 2026-12-16)', () => {
  const KOIN_T = { symbol: 'KOIN', decimals: 8, address: '19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK' };
  const UP = { symbol: 'UP', decimals: 8, address: '1AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' };
  const items = [
    { id: '0x1', time: Date.UTC(2026, 1, 1), words: { title: 'Put 1 KOIN and 2 UP into a pool', tags: ['liquidity', 'liquidity-in'], failed: false, moves: [{ direction: 'out', token: KOIN_T, amount: 100000000n, other: 'pool' }, { direction: 'out', token: UP, amount: 200000000n, other: 'pool' }] } },
    { id: '0x2', time: Date.UTC(2026, 1, 2), words: { title: 'Took 1 KOIN out of a pool', tags: ['liquidity', 'liquidity-out'], failed: false, moves: [{ direction: 'in', token: KOIN_T, amount: 100000000n, other: 'pool' }] } },
  ];
  const rows = taxRows(items);
  assert.deepEqual(rows.map((r) => [r.type, r.label]), [['pool-in', 'liquidity in'], ['pool-in', 'liquidity in'], ['pool-out', 'liquidity out']]);
  const plain = plainCsv(rows);
  assert.doesNotMatch(plain, /,Sent,/);
  assert.match(plain, /Put into a pool/);
  assert.match(plain, /Taken out of a pool/);
  assert.match(koinlyCsv(rows), /liquidity in/);
  const s = summary(rows);
  assert.equal(s.counts.withdrawal, 0);
  assert.equal(s.counts['pool-in'] + s.counts['pool-out'], 3);
});
