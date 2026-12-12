import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { base58Decode, bytesToBase64url } from '../../upgrade-transparency/src/upgrades.js';
import { encodeMessage } from '../../wallet-scanner/src/scanner.js';
import { addr } from '../../wallet-scanner/test/fake-node.js';
import { KOIN } from '../../wallet-history/src/history.js';
import { FORMAT, MIN_TIP, buildWall, checkWall, safeName, tipsIn, wallFrom } from '../src/supporters.js';
import { publishCommands } from '../../../scripts/test-plan.js';

const JAR = '199cBBMxGYyJpS7Lr5wdEQpCmoPTweD8bB';
const ANA = addr('ana');
const BEN = addr('ben');
const CLEO = addr('cleo');
const OTHER_TOKEN = addr('other-token');
const DAY = 86_400_000;
const NOW = Date.UTC(2026, 11, 10);
const KOIN1 = 100_000_000n;

const transfer = (from, to, value, source = KOIN, name = 'koinos.contracts.token.transfer_event') => ({
  source, name, data: bytesToBase64url(encodeMessage([[1, base58Decode(from)], [2, base58Decode(to)], [3, value]])), impacted: [from, to],
});
const tx = (seq, time, events, extra = {}) => ({ seq: BigInt(seq), kind: 'tx', id: `0x1220${String(seq).padStart(64, '0')}`, reverted: false, time, events, ...extra });

test('only KOIN tips INTO the jar count: not sends out, not other tokens, not reverted transactions', () => {
  const items = [
    tx(1, NOW - DAY, [transfer(ANA, JAR, 2n * KOIN1)]),
    tx(2, NOW - DAY, [transfer(JAR, BEN, 5n * KOIN1)]),
    tx(3, NOW - DAY, [transfer(BEN, JAR, 9n * KOIN1, OTHER_TOKEN)]),
    tx(4, NOW - DAY, [transfer(CLEO, JAR, 3n * KOIN1)], { reverted: true }),
    { seq: 5n, kind: 'block', events: [transfer(BEN, JAR, KOIN1)] },
  ];
  assert.deepEqual(tipsIn(items, JAR).map((t) => [t.from, t.value]), [[ANA, 2n * KOIN1]]);
});

test('the wall: at least 1 KOIN in total over the last 30 days, newest first, no amounts in it', () => {
  const tips = [
    { from: ANA, value: KOIN1 / 2n, time: NOW - 2 * DAY },
    { from: ANA, value: KOIN1 / 2n, time: NOW - 1 * DAY }, // two halves make 1 KOIN
    { from: BEN, value: 5n * KOIN1, time: NOW - 40 * DAY }, // too old
    { from: CLEO, value: KOIN1 / 10n, time: NOW - 3 * DAY }, // too small
    { from: CLEO, value: KOIN1, time: null }, // no time: not counted
  ];
  const wall = wallFrom(tips, { now: NOW });
  assert.deepEqual(wall, [{ address: ANA, last: NOW - DAY, until: NOW - DAY + 30 * DAY }]);
  assert.equal(MIN_TIP, KOIN1);
  assert.doesNotMatch(JSON.stringify(wall, (k, v) => (typeof v === 'bigint' ? String(v) : v)), /total|value/);
});

test('names: the main @name only when it is clean and not a look-alike of a trusted word', () => {
  assert.equal(safeName('sam'), 'sam');
  assert.equal(safeName(null), null);
  assert.equal(safeName('koin0s'), null, 'a look-alike of koinos is shown as the address');
  assert.equal(safeName('bad name!'), null);
});

test('buildWall pages back until the window is read, adds names, and a failed name read shows the address', async () => {
  const pages = [
    { items: [tx(9, NOW - DAY, [transfer(ANA, JAR, 2n * KOIN1)]), tx(8, NOW - 2 * DAY, [transfer(BEN, JAR, KOIN1)])], next: 7n },
    { items: [tx(7, NOW - 10 * DAY, [transfer(CLEO, JAR, KOIN1)])], next: 6n },
    { items: [tx(6, NOW - 31 * DAY, [transfer(CLEO, JAR, KOIN1)])], next: 5n },
    { items: [tx(5, NOW - 60 * DAY, [])], next: 4n },
  ];
  const asked = [];
  const read = {
    page: async (before) => { asked.push(before); return pages[asked.length - 1]; },
    times: async (items) => items,
    names: async (a) => { if (a === BEN) throw new Error('node busy'); return { main: a === ANA ? 'ana' : null }; },
  };
  const wall = await buildWall({ jar: JAR, now: NOW, read });
  assert.deepEqual(asked, [null, 7n, 6n], 'stops once a page reaches past 30 days');
  assert.equal(wall.format, FORMAT);
  assert.equal(wall.complete, true);
  assert.deepEqual(wall.supporters.map((s) => [s.address, s.name]), [[ANA, 'ana'], [BEN, null], [CLEO, null]]);
  await assert.rejects(() => buildWall({ jar: null, read }), /No donate address/);
  // the file round-trips through the page's check
  const back = checkWall(JSON.parse(JSON.stringify(wall)), { jar: JAR });
  assert.equal(back.supporters.length, 3);
});

test('the page refuses a file for another address or a damaged one, and cleans names again', () => {
  const ok = { format: FORMAT, jar: JAR, days: 30, updated: NOW, supporters: [{ address: ANA, name: 'koin0s', last: NOW, until: NOW + DAY }] };
  assert.equal(checkWall(ok, { jar: JAR }).supporters[0].name, null);
  assert.throws(() => checkWall(ok, { jar: BEN }), /another address/);
  assert.throws(() => checkWall({ ...ok, format: 'x' }), /format/);
  assert.throws(() => checkWall({ ...ok, supporters: [{ address: '<b>', last: 1, until: 2 }] }), /damaged/);
  assert.throws(() => checkWall({ ...ok, supporters: Array(101).fill(ok.supporters[0]) }), /damaged/);
});

test('the wall is made by hand and comes in by pull request: no GitHub workflow reads the nodes for it', () => {
  const pages = publishCommands().join('\n');
  assert.doesNotMatch(pages, /supporters-wall/);
  // The repo holds the published wall (empty until the first run).
  const empty = JSON.parse(readFileSync(new URL('../../../site/tip-jar/supporters.json', import.meta.url), 'utf8'));
  assert.deepEqual(checkWall(empty, { jar: JAR }).supporters, []);
});

test('review fix: a tip listed twice (two nodes, overlapping pages) counts once', () => {
  const t = tx(1, NOW - DAY, [transfer(ANA, JAR, 2n * KOIN1)]);
  assert.equal(tipsIn([t, { ...t }], JAR).length, 1);
  const two = tx(2, NOW - DAY, [transfer(ANA, JAR, KOIN1), transfer(BEN, JAR, KOIN1)]);
  assert.equal(tipsIn([two], JAR).length, 2, 'two transfers in one transaction both count');
});
