// Top tokens this week: the ticker board's rules (rows, snapshots, the week change, sorting, movers, wording).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  RULES, SNAPSHOT_FORMAT, addSnapshot, boardRows, decimalsOf, emptySnapshots, filterRows, formatChange, formatPrice, formatUsdPrice, movers,
  parseSnapshots, snapshotOf, sortRows, tokenLinks, weekAgo, withWeek,
} from '../src/top-tokens.js';
import { takeSnapshot } from '../src/cli.js';
import { KOINDX_PAIR_IDS, fixtureFetch } from '../../pool-depth/test/fixtures.js';

const KOIN = '19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK';
const VUSDT = '12VoHz41a4HtfiyhTWbg9RXqGMRbYk6pXh';
const UP = '17t977jJZ7DYKPQsjqtStbpvmde1DditXW';
const VHP = '18tWNU7E4yuQzz7hMVpceb9ixmaWLVyQsr';
const E8 = 100_000_000n;
const DAY = 24 * 3600_000;
const quiet = () => {};

const pools = [
  { venue: 'afp', token: VUSDT, koin: 4_000n * E8, other: 60n * 1_000_000n },
  { venue: 'koindx', token: VUSDT, koin: 2_000n * E8, other: 30n * 1_000_000n },
  { venue: 'afp', token: UP, koin: 500n * E8, other: 50n * E8 },
  { venue: 'afp', token: KOIN, koin: 5n * E8, other: 5n * E8 }, // KOIN itself: never a row
  { venue: 'afp', token: VHP, koin: 0n, other: 5n * E8 }, // empty: never a row
];
const symbols = { [VUSDT]: 'vUSDT', [UP]: 'UP' };

test('rows: one per token, all its KOIN pools together, decimals from the token list, dollars, thin pools marked', () => {
  const decimals = decimalsOf({ tokens: [{ address: VUSDT, decimals: 6 }, { address: UP, decimals: 99 }, { address: 'nope', decimals: 2 }] });
  assert.deepEqual(decimals, { [VUSDT]: 6 }, 'bad decimals and addresses are dropped (8 is used then)');
  const rows = boardRows(pools, { symbols, decimals, koinUsd: 0.01 });
  assert.equal(rows.length, 2);
  const usdt = rows.find((r) => r.token === VUSDT);
  assert.equal(usdt.depth, 6000);
  assert.equal(usdt.price, 6000 / 90);
  assert.ok(Math.abs(usdt.usd - 0.6667) < 0.001);
  assert.deepEqual(usdt.venues, ['afp', 'koindx']);
  assert.equal(usdt.pools, 2);
  assert.equal(usdt.thin, false);
  const up = rows.find((r) => r.token === UP);
  assert.equal(up.price, 10);
  assert.equal(up.thin, true, `under ${RULES.thinKoin} KOIN`);
  assert.equal(boardRows(pools, { symbols }).every((r) => r.usd === null), true, 'no dollar price, no dollar column');
});

test('a symbol from the chain keeps letters and digits only', () => {
  const [row] = boardRows([{ venue: 'afp', token: UP, koin: 2n * E8, other: E8 }], { symbols: { [UP]: '<img src=x onerror=1>' } });
  assert.doesNotMatch(row.symbol, /[<>= ]/);
});

test('snapshots: made, checked, kept for 15 days at most, bad entries dropped', () => {
  const rows = boardRows(pools, { symbols });
  const snap = snapshotOf(rows, 1000);
  assert.deepEqual(Object.keys(snap.prices).sort(), [UP, VUSDT].sort());
  assert.equal(snap.depth[VUSDT], 6000);
  assert.deepEqual(parseSnapshots({ format: 'other', snapshots: [snap] }), emptySnapshots());
  const bad = parseSnapshots({ format: SNAPSHOT_FORMAT, snapshots: [snap, { t: 'x' }, { t: 5, prices: { nope: 1, [UP]: -1, [VUSDT]: 2 } }] });
  assert.equal(bad.snapshots.length, 2);
  assert.deepEqual(bad.snapshots[0].prices, { [VUSDT]: 2 }, 'sorted by time, bad prices dropped');
  let file = emptySnapshots();
  for (let d = 0; d < 20; d++) file = addSnapshot(file, { t: d * DAY, prices: { [UP]: d + 1 }, depth: {} });
  assert.equal(file.snapshots.length, 16, 'today and the 15 days before');
  assert.equal(file.snapshots[0].t, 4 * DAY);
  file = addSnapshot(file, { t: 19 * DAY, prices: { [UP]: 99 }, depth: {} });
  assert.equal(file.snapshots.at(-1).prices[UP], 99, 'the same time replaces, never doubles');
  assert.equal(file.snapshots.filter((s) => s.t === 19 * DAY).length, 1);
});

test('the week: the snapshot closest to 7 days ago within 36 hours; none gives –', () => {
  const now = 30 * DAY;
  const file = { format: SNAPSHOT_FORMAT, snapshots: [
    { t: now - 9 * DAY, prices: { [UP]: 1 } },
    { t: now - 7 * DAY - 3600_000, prices: { [UP]: 8 } },
    { t: now - 6 * DAY, prices: { [UP]: 9 } },
  ] };
  assert.equal(weekAgo(file, now).t, now - 7 * DAY - 3600_000);
  const { since, rows } = withWeek(boardRows(pools, { symbols }), file, now);
  assert.equal(since, now - 7 * DAY - 3600_000);
  assert.equal(rows.find((r) => r.token === UP).week, 25, '8 -> 10 KOIN is +25%');
  assert.equal(rows.find((r) => r.token === VUSDT).week, null, 'no price then');
  assert.equal(weekAgo({ format: SNAPSHOT_FORMAT, snapshots: [{ t: now - 2 * DAY, prices: {} }] }, now), null);
  assert.equal(withWeek(rows, null, now).since, null);
});

test('sorting: any column, both ways; empty values last; unknown column = KOIN in pools', () => {
  const rows = [
    { symbol: 'B', token: 'b', price: 2, depth: 10, week: null, pools: 1, usd: null },
    { symbol: 'A', token: 'a', price: 3, depth: 30, week: -5, pools: 2, usd: 1 },
    { symbol: 'C', token: 'c', price: 1, depth: 20, week: 12, pools: 1, usd: 2 },
  ];
  assert.deepEqual(sortRows(rows, 'price', 'asc').map((r) => r.symbol), ['C', 'B', 'A']);
  assert.deepEqual(sortRows(rows, 'price', 'desc').map((r) => r.symbol), ['A', 'B', 'C']);
  assert.deepEqual(sortRows(rows, 'week', 'desc').map((r) => r.symbol), ['C', 'A', 'B']);
  assert.deepEqual(sortRows(rows, 'week', 'asc').map((r) => r.symbol), ['A', 'C', 'B'], 'no value stays last');
  assert.deepEqual(sortRows(rows, 'symbol', 'asc').map((r) => r.symbol), ['A', 'B', 'C']);
  assert.deepEqual(sortRows(rows, 'pools', 'desc').map((r) => r.symbol), ['A', 'B', 'C'], 'ties by name');
  assert.deepEqual(sortRows(rows, 'constructor').map((r) => r.symbol), ['A', 'C', 'B']);
  assert.notEqual(sortRows(rows), rows, 'a copy');
});

test('movers leave out thin pools; search by symbol or exact address', () => {
  const rows = [
    { symbol: 'BIG', token: 'x1', week: 40, thin: false },
    { symbol: 'TINY', token: 'x2', week: 900, thin: true },
    { symbol: 'DOWN', token: 'x3', week: -20, thin: false },
    { symbol: 'NONE', token: 'x4', week: null, thin: false },
  ];
  const m = movers(rows);
  assert.deepEqual(m.up.map((r) => r.symbol), ['BIG']);
  assert.deepEqual(m.down.map((r) => r.symbol), ['DOWN']);
  assert.deepEqual(filterRows(rows, ' bi ').map((r) => r.symbol), ['BIG']);
  assert.deepEqual(filterRows(rows, 'X3').map((r) => r.symbol), ['DOWN']);
  assert.deepEqual(filterRows(rows, 'x'), [], 'part of an address does not match');
  assert.equal(filterRows(rows, '').length, 4);
});

test('plain numbers: tiny prices without exponents, changes with a sign', () => {
  assert.equal(formatPrice(12345.6), '12,346');
  assert.equal(formatPrice(2.5), '2.5');
  assert.equal(formatPrice(0.99995), '1', 'rounded up to a whole number: no lone dot');
  assert.deepEqual([0.99995, 0.0123, 0.000000009656, 0, NaN].map(formatUsdPrice), ['$1', '$0.0123', 'under $0.0001', '$0', '–']);
  assert.equal(formatPrice(0.000012345), '0.00001234');
  assert.equal(formatPrice(0), '0');
  assert.equal(formatPrice(NaN), '–');
  assert.doesNotMatch(formatPrice(1e-11), /e/);
  assert.equal(formatChange(12.34), '+12.3%');
  assert.equal(formatChange(-4), '−4.0%');
  assert.equal(formatChange(250.4), '+250%');
  assert.equal(formatChange(null), '–');
});

test('links: KoinFlow chart and the report card, encoded', () => {
  const l = tokenLinks({ symbol: 'UP', token: UP });
  assert.equal(l.chart, 'https://koinflow.netlify.app/trade/UP-KOIN');
  assert.equal(l.card, `../token-report-card/?token=${UP}`);
  assert.equal(tokenLinks({ symbol: 'a/b?', token: UP }).chart, 'https://koinflow.netlify.app/trade/a%2Fb%3F-KOIN');
});

test('snapshot command: real mainnet pool answers, a wrong chain skipped, no node at all is an error', async () => {
  const tokenList = { tokens: [{ address: VUSDT, symbol: 'vUSDT', decimals: 6 }, { address: UP, symbol: 'UP' }, ...KOINDX_PAIR_IDS.slice(4).map((address) => ({ address, symbol: 'KOINDX-LP' }))] };
  const { fetchFn, calls } = fixtureFetch();
  const wrong = fixtureFetch({ chainId: 'other' }).fetchFn;
  const both = (url, init) => (url.includes('first') ? wrong(url, init) : fetchFn(url, init));
  const lines = [];
  const file = await takeSnapshot({ tokenList, file: emptySnapshots(), nodes: ['https://first.example', 'https://second.example'], now: () => 5 * DAY, fetchFn: both, log: (l) => lines.push(l) });
  assert.equal(file.snapshots.length, 1);
  assert.ok(file.snapshots[0].prices[VUSDT] > 0);
  assert.ok(file.snapshots[0].depth[VUSDT] > 0);
  assert.match(lines.join('\n'), /first\.example: not Koinos mainnet/);
  assert.ok(calls.every((c) => ['chain.get_chain_id', 'chain.read_contract'].includes(c.method)), 'read calls only');
  await assert.rejects(takeSnapshot({ tokenList, file, nodes: ['https://first.example'], fetchFn: wrong, log: quiet }), /No node could be read/);
});

test('stars: only token addresses are kept; starred rows come first in their own order', async () => {
  const { readStars, writeStars, starredFirst } = await import('../src/top-tokens.js');
  const A = '19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK';
  const B = '12VoHz41a4HtfiyhTWbg9RXqGMRbYk6pXh';
  assert.deepEqual([...readStars(`["${A}","<img>",5,"${B}"]`)], [A, B]);
  assert.deepEqual([...readStars('nope')], []);
  assert.deepEqual([...readStars(null)], []);
  assert.equal(writeStars(new Set([A, 'x'])), `["${A}"]`);
  const rows = [{ token: 'x1' }, { token: B }, { token: 'x2' }, { token: A }];
  assert.deepEqual(starredFirst(rows, new Set([A, B])).map((r) => r.token), [B, A, 'x1', 'x2']);
});

test('This week column while prices are still being collected: a plain date, never an empty column (walk-through, 2026-12-16)', async () => {
  const { SNAPSHOT_FORMAT: F, weekNote, weekReadyAt, RULES: R } = await import('../src/top-tokens.js');
  const first = Date.UTC(2026, 11, 11, 12);
  const file = { format: F, snapshots: [{ t: first, prices: {} }] };
  const now = Date.UTC(2026, 11, 14, 12);
  const at = weekReadyAt(file, now);
  assert.equal(at, first + R.weekMs - R.weekSlackMs);
  assert.match(weekNote({ since: null, readyAt: at, saved: true }), /^Collecting prices: the This week column appears about \w{3}, Dec 1[67]/);
  assert.equal(weekReadyAt({ snapshots: [] }, now), null);
  assert.match(weekNote({ since: null, readyAt: null, saved: false }), /no prices are saved yet/);
  assert.match(weekNote({ since: first, readyAt: null, saved: true }), /^This week = since/);
  const page = (await import('node:fs')).readFileSync(new URL('../../../site/top-tokens/app.js', import.meta.url), 'utf8');
  assert.match(page, /state\.noWeek/, 'the column is left out while it has nothing to show');
});

test('saved prices that stopped over a week ago: the note says they are out of date, no "Soon" forever', async () => {
  const { SNAPSHOT_FORMAT: F, snapshotsStale, weekNote, weekReadyAt, RULES: R } = await import('../src/top-tokens.js');
  const t = Date.UTC(2026, 10, 1);
  const file = { format: F, snapshots: [{ t, prices: {} }] };
  const now = t + R.weekMs + R.weekSlackMs + 3600e3;
  assert.equal(weekReadyAt(file, now), null);
  assert.equal(snapshotsStale(file, now), true);
  assert.match(weekNote({ since: null, readyAt: null, saved: true, stale: true }), /out of date/);
  assert.equal(snapshotsStale(file, t + 3600e3), false);
});

test('a small forgotten pool never bends the price, and a price from another pool is never a weekly move', () => {
  const both = [{ venue: 'afp', token: UP, koin: 20_000n * E8, other: 20_000n * E8 }, { venue: 'koindx', token: UP, koin: 100n * E8, other: 100_000n * E8 }];
  const [row] = boardRows(both, { symbols });
  assert.equal(row.price, 1);
  assert.equal(row.depth, 20_100, 'the KOIN of both pools');
  assert.equal(row.from, 'afp');
  assert.equal(row.thin, false);
  const now = 30 * DAY;
  const file = addSnapshot(emptySnapshots(), snapshotOf([row], now - 7 * DAY));
  assert.equal(withWeek([row], file, now).rows[0].week, 0);
  const [left] = boardRows(both.slice(1), { symbols }); // the big pool did not load
  assert.equal(left.thin, true);
  assert.equal(withWeek([left], file, now).rows[0].week, null);
  const older = { ...file, snapshots: file.snapshots.map(({ from, ...s }) => s) }; // saved before pools were named
  assert.equal(withWeek([row], older, now).rows[0].week, null, 'two pools: nobody can say which price that was');
});
