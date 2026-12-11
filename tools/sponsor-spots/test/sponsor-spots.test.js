// Sponsor spots: bookings from issues, payments from history, the queue, the spot shown, the file checks.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { base58Decode, bytesToBase64url } from '../../upgrade-transparency/src/upgrades.js';
import { encodeMessage } from '../../wallet-scanner/src/scanner.js';
import { addr } from '../../wallet-scanner/test/fake-node.js';
import { KOIN, TRANSFER_ENTRY, memoFor } from '../../pay-links/src/request.js';
import {
  APPROVED_LABEL, FORMAT, HOUSE, PRICE_PER_WEEK_KOIN, WEEK, bookingId, bookingPayments, buildSpots, checkLink, checkSpots, plainLine, soundsOfficial,
  checkWaiting, nextMonday, readBooking, schedule, spotAt,
} from '../src/sponsor-spots.js';

const JAR = '199cBBMxGYyJpS7Lr5wdEQpCmoPTweD8bB';
const PAYER = addr('sponsor-payer');
const K = 100_000_000n;
const MON = Date.UTC(2026, 11, 7); // a Monday
const body = ({ project = 'Koin Kart', line = 'A racing game on Koinos.', link = 'https://koinkart.example.org/', weeks = '2' } = {}) =>
  `### Project name\n\n${project}\n\n### One line about it\n\n${line}\n\n### Link\n\n${link}\n\n### How many weeks?\n\n${weeks}\n\n### The rules\n\n- [X] ok`;
const issue = (number, fields, labels = [APPROVED_LABEL]) => ({ number, body: body(fields), labels: labels.map((name) => ({ name })) });

const args = (from, to, value, memo) => bytesToBase64url(encodeMessage([[1, base58Decode(from)], [2, base58Decode(to)], [3, value], [4, new TextEncoder().encode(memo)]]));
const event = (from, to, value) => ({ source: KOIN, name: 'koinos.contracts.token.transfer_event', data: bytesToBase64url(encodeMessage([[1, base58Decode(from)], [2, base58Decode(to)], [3, value]])) });
const pay = (seq, time, value, memo, { reverted = false, delivered = value } = {}) => ({
  seq: BigInt(seq), kind: 'tx', id: `0x1220${String(seq).padStart(64, '0')}`, reverted, time,
  operations: [{ kind: 'call', contract: KOIN, entryPoint: TRANSFER_ENTRY, args: args(PAYER, JAR, value, memo) }],
  events: [event(PAYER, JAR, delivered)],
});

test('booking ids are Pay me ids made from the issue number, one per issue', () => {
  assert.equal(bookingId(1), 'Sponsor11112');
  assert.equal(bookingId(58), 'Sponsor11121');
  assert.match(bookingId(123456), /^Sponsor[1-9A-HJ-NP-Za-km-z]{5}$/);
  assert.notEqual(bookingId(57), bookingId(58));
  assert.throws(() => bookingId(0), /issue/);
  assert.equal(memoFor(bookingId(7)), 'pay:Sponsor11118');
});

test('a booking reads the form; bad answers become a problem, never a spot', () => {
  assert.deepEqual(readBooking(issue(7)), { issue: 7, id: bookingId(7), project: 'Koin Kart', line: 'A racing game on Koinos.', link: 'https://koinkart.example.org/', weeks: 2 });
  assert.match(readBooking(issue(8, { project: 'x'.repeat(41) })).problem, /project name/);
  assert.match(readBooking(issue(9, { link: 'http://plain.example.org' })).problem, /https/);
  assert.match(readBooking(issue(10, { weeks: '9' })).problem, /Weeks/);
  assert.equal(readBooking(issue(11, { line: 'Hidden‮flip' })).line, 'Hidden flip', 'hidden characters become spaces');
});

test('links: https with a real host only, no user names, ports or bare IPs', () => {
  assert.equal(checkLink('https://afewpools.com/?ref=tools'), 'https://afewpools.com/?ref=tools');
  for (const bad of ['http://a.com', 'https://user:pw@a.com', 'https://a.com:8443/', 'https://127.0.0.1/', 'javascript:alert(1)', 'https://localhost/', `https://a.com/${'x'.repeat(200)}`]) {
    assert.equal(checkLink(bad), null, bad);
  }
});

test('payments: KOIN to the tip address with the booking memo, in transactions that did not fail', () => {
  const b = [readBooking(issue(7)), readBooking(issue(12))];
  const items = [
    pay(1, MON + 1000, 5n * K, memoFor(bookingId(7))),
    pay(2, MON + 2000, 9n * K, 'pay:SomethingEls'),
    pay(3, MON + 3000, 4n * K, memoFor(bookingId(12)), { reverted: true }),
    pay(4, MON + 4000, 4n * K, memoFor(bookingId(12)), { delivered: 3n * K }), // a token tax: only what arrived counts
  ];
  const p = bookingPayments(items, b, JAR);
  assert.deepEqual(p[bookingId(7)].map((x) => x.arrived), [5n * K]);
  assert.deepEqual(p[bookingId(12)].map((x) => x.arrived), [3n * K]);
});

test('the queue: paid in full, in order of payment, from the next Monday or when the one before ends', () => {
  const a = readBooking(issue(7)); // 2 weeks
  const c = readBooking(issue(9, { weeks: '1', project: 'Second' }));
  const d = readBooking(issue(10, { weeks: '1', project: 'Short' }));
  const payments = {
    [a.id]: [{ arrived: 10n * K, time: MON + 2 * 86_400_000 }], // Wednesday: paid in full at 5 KOIN a week
    [c.id]: [{ arrived: 2n * K, time: MON + 86_400_000 }, { arrived: 3n * K, time: MON + 3 * 86_400_000 }], // full on Thursday
    [d.id]: [{ arrived: 4n * K, time: MON }], // not enough
  };
  const { spots, waiting } = schedule([a, c, d], payments, { pricePerWeekKoin: 5 });
  assert.deepEqual(spots.map((s) => [s.issue, s.start, s.end]), [[7, MON + WEEK, MON + 3 * WEEK], [9, MON + 3 * WEEK, MON + 4 * WEEK]]);
  assert.deepEqual(waiting, [{ issue: 10, id: d.id, project: 'Short', weeks: 1, paid: (4n * K).toString(), needed: (5n * K).toString() }]);
  // Bookings stay closed while no price is set.
  assert.equal(PRICE_PER_WEEK_KOIN, null);
  assert.deepEqual(schedule([a], payments).spots, []);
  assert.equal(nextMonday(MON), MON + WEEK, 'a payment on Monday starts the Monday after');
  assert.equal(nextMonday(MON - 1), MON);
});

test('the spot shown: the paid one, else our own projects on token pages and nothing on Home', () => {
  const spots = [{ issue: 7, project: 'Koin Kart', line: 'x', link: 'https://k.example.org/', start: MON, end: MON + WEEK }];
  assert.equal(spotAt(spots, MON + 1).project, 'Koin Kart');
  assert.equal(spotAt(spots, MON + 1).sponsored, true);
  const house = spotAt(spots, MON + WEEK);
  assert.equal(house.sponsored, false);
  assert.ok(HOUSE.some((h) => h.project === house.project));
  assert.notEqual(spotAt([], MON).project, spotAt([], MON + WEEK).project, 'our two projects take turns');
  assert.equal(spotAt([], MON, { home: true }), null);
});

test('buildSpots: only approved issues, reads history only with a price, and its file passes the page checks', async () => {
  const issues = [issue(7), issue(8, {}, ['sponsor-request']), { ...issue(9), pull_request: {} }, issue(10, { link: 'nope' })];
  let reads = 0;
  const read = {
    page: async () => { reads += 1; return { items: [pay(1, MON + 1000, 10n * K, memoFor(bookingId(7)))], next: null }; },
    times: async (items) => items,
  };
  const closed = await buildSpots({ issues, payee: JAR, now: MON, read });
  assert.equal(reads, 0, 'no price: nothing is read');
  assert.deepEqual(closed.waiting.map((w) => w.issue), [7]);
  assert.deepEqual(closed.problems.map((p) => p.issue), [10]);
  const open = await buildSpots({ issues, payee: JAR, now: MON + 1, read, pricePerWeekKoin: 5 });
  assert.equal(open.format, FORMAT);
  assert.deepEqual(open.spots.map((s) => [s.issue, s.start]), [[7, MON + WEEK]]);
  const back = JSON.parse(JSON.stringify(open));
  assert.equal(checkSpots(back)[0].project, 'Koin Kart');
  assert.deepEqual(checkWaiting(back), []);
  await assert.rejects(() => buildSpots({ issues, payee: null, read }), /donate address/);
});

test('the page checks refuse a damaged file', () => {
  const ok = { format: FORMAT, spots: [{ issue: 7, project: 'A', line: 'B', link: 'https://a.example.org/', start: 1, end: 2 }], waiting: [] };
  assert.equal(checkSpots(ok).length, 1);
  assert.throws(() => checkSpots({ ...ok, format: 'x' }), /damaged/);
  assert.throws(() => checkSpots({ ...ok, spots: [{ ...ok.spots[0], link: 'javascript:alert(1)' }] }), /damaged/);
  assert.throws(() => checkSpots({ ...ok, spots: [{ ...ok.spots[0], end: 0 }] }), /damaged/);
  assert.throws(() => checkWaiting({ waiting: [{ issue: 7, id: 'SponsorXXXXX', project: 'A', weeks: 1 }] }), /damaged/);
  assert.equal(checkWaiting({ waiting: [{ issue: 7, id: bookingId(7), project: 'A', weeks: 1, paid: '5', needed: null }] })[0].paid, 5n);
});

test('review fix: a payment listed twice (two nodes, overlapping pages) counts once', () => {
  const b = readBooking(issue(7));
  const p = pay(1, MON, 5n * K, memoFor(b.id));
  const got = bookingPayments([p, { ...p }], [b], JAR);
  assert.equal(got[b.id].length, 1);
});

test('review fix: hidden format characters are removed and sponsors cannot sound like us', () => {
  assert.equal(plainLine('Koin​Kart⁦ ­game x', 40), 'Koin Kart game x');
  for (const t of ['Koinos Tools pick', 'KOINOS-TOOLS', 'Official wallet', 'verified token', 'Ｏｆｆｉｃｉａｌ']) assert.equal(soundsOfficial(t), true, t);
  for (const t of ['Koin Kart', 'A racing game on Koinos.', 'Officially fun? no']) assert.equal(soundsOfficial(t), false, t);
  assert.match(readBooking(issue(8, { project: 'Official Koin Kart' })).problem, /cannot sound like Koinos Tools/);
  assert.match(readBooking(issue(9, { line: 'Verified by Koinos Tools.' })).problem, /cannot sound like Koinos Tools/);
});

test('AB-145: sponsor text loses hidden characters, cannot start with "@", and look-alike letters still sound official', async () => {
  const { plainLine, soundsOfficial } = await import('../src/sponsor-spots.js');
  assert.equal(plainLine('Koinㅤ Kart‮', 40), 'Koin Kart');
  for (const t of ['Kоinos Tооls', 'Koinos Tools'.replace('o', 'ο'), 'Officiаl', 'Verífied', 'Vеrified']) assert.equal(soundsOfficial(t), true, t);
  assert.equal(soundsOfficial('A Few Pools'), false);
  assert.match(readBooking(issue(9, { project: '@koinkart' })).problem, /cannot start with "@"/);
});
