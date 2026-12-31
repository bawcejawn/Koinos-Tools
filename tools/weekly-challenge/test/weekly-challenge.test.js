// Weekly challenge: goals, counting, the weekly target, the saved file and the CLI.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  AFP_BASKETS, AFP_POOL, DAY_MS, GOALS, KEEP_RESULTS, KOINDX_SWAP, NICKNAMES, STANDARD, comingUp, daysOf, goalById, goalFor,
  niceTarget, progress, readChallenge, said, setChallenge, shareLine, weekDates, weekOf, paceOf,
} from '../src/weekly-challenge.js';
import { run } from '../src/cli.js';

const NOW = Date.parse('2026-12-09T09:00:00Z'); // a Wednesday
const WEEK = weekOf(NOW);
const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const addr = (i) => `1${String(i).padStart(4, '1').split('').map((c) => B58[Number(c) + 1]).join('')}${'A'.repeat(29)}`;
const OTHER = addr(9999);

/** A week.json with `perDay(date)` -> { tx, payers, calls } for each date. */
function weekFile(dates, perDay, cursorAt = '2026-12-09T08:50:00.000Z') {
  const days = {};
  for (const d of dates) days[d] = { blocks: 28800, ...perDay(d) };
  return { standard: 'koinos-this-week/1', cursor: 1, cursorAt, days, system: [], labels: {}, koindx: [], fund: null };
}
const LAST = weekDates(WEEK - 1);
const THIS = weekDates(WEEK);

test('weeks: Monday to Sunday, UTC', () => {
  assert.deepEqual(THIS, ['2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11', '2026-12-12', '2026-12-13']);
  assert.equal(weekOf(Date.parse('2026-12-07T00:00:00Z')), WEEK);
  assert.equal(weekOf(Date.parse('2026-12-06T23:59:59Z')), WEEK - 1);
});

test('goals take turns, and every goal has plain words, a floor and ways to help', () => {
  const ids = Array.from({ length: GOALS.length }, (_, i) => goalFor(WEEK + i).id);
  assert.equal(new Set(ids).size, GOALS.length);
  assert.equal(goalFor(WEEK + GOALS.length), goalFor(WEEK));
  assert.equal(goalFor(-1), GOALS[GOALS.length - 1]);
  for (const g of GOALS) {
    assert.ok(g.title && g.says && g.unit && g.icon && g.floor >= 1, g.id);
    assert.ok(g.help.length >= 1);
    for (const h of g.help) assert.match(h.href, /^(\.\.\/[a-z-]+\/|https:\/\/(afewpools\.com|koindx\.com)\/)/, h.href);
    assert.equal(goalById(g.id), g);
  }
  assert.equal(goalById('nope'), null);
  // A Few Pools comes before KoinDX (Carl: AFP first)
  assert.ok(GOALS.findIndex((g) => g.id === 'afp') < GOALS.findIndex((g) => g.id === 'koindx'));
});

test('counting a week: each goal from week.json, only this week\'s days, damaged entries count as nothing', () => {
  const file = weekFile([...LAST.slice(5), ...THIS.slice(0, 3)], (d) => ({
    tx: 100,
    payers: d === '2026-12-08' ? [addr(1), addr(2), 'bad'] : [addr(1), addr(3)],
    calls: { [AFP_POOL]: 5, [AFP_BASKETS]: 1, [KOINDX_SWAP]: 2, [NICKNAMES]: 3, [OTHER]: 7, nope: 4 },
  }));
  file.days['2026-12-09'].tx = -5; // damaged: counts 0
  const days = daysOf(file, WEEK);
  assert.deepEqual(days.map((d) => d.date), THIS.slice(0, 3));
  const count = (id) => goalById(id).count(days);
  assert.equal(count('tx'), 200);
  assert.equal(count('wallets'), 3);
  assert.equal(count('afp'), 18);
  assert.equal(count('koindx'), 6);
  assert.equal(count('names'), 9);
  assert.equal(count('contracts'), 5);
  assert.deepEqual(daysOf(null, WEEK), []);
  assert.deepEqual(daysOf({ days: { [THIS[0]]: null, ['__proto__']: { tx: 9 } } }, WEEK), []);
});

test('targets: 10% more than the base, rounded to two leading digits, never below the floor', () => {
  assert.equal(niceTarget(0, 100), 100);
  assert.equal(niceTarget(50, 100), 100);
  assert.equal(niceTarget(1000, 100), 1100);
  assert.equal(niceTarget(1234, 10), 1400);
  assert.equal(niceTarget(87, 10), 96);
  assert.equal(niceTarget(9, 1), 10);
  assert.equal(niceTarget(123456, 1), 140000);
});

test('setChallenge: a new week sets its target from last week; the same week keeps it; the next saves the result', () => {
  const file = weekFile([...LAST, ...THIS.slice(0, 3)], () => ({ tx: 1000, payers: [addr(1)], calls: { [AFP_POOL]: 10 } }));
  const first = setChallenge({ previous: null, weekFile: file, now: NOW });
  const goal = goalFor(WEEK);
  assert.equal(first.standard, STANDARD);
  assert.equal(first.week, WEEK);
  assert.equal(first.goal, goal.id);
  assert.equal(first.basis.days, 7);
  assert.equal(first.basis.total, goal.count(daysOf(file, WEEK - 1)));
  assert.deepEqual(first.results, []);
  // later in the same week, with different counts: nothing moves
  const busier = weekFile([...LAST.slice(3), ...THIS], () => ({ tx: 99999, payers: [addr(1), addr(2)], calls: { [AFP_POOL]: 999 } }));
  assert.deepEqual(setChallenge({ previous: first, weekFile: busier, now: NOW + 3 * DAY_MS }), first);
  // next Monday: last week's result is saved, a new goal starts
  const next = setChallenge({ previous: JSON.stringify(first), weekFile: busier, now: NOW + 5 * DAY_MS });
  assert.equal(next.week, WEEK + 1);
  assert.equal(next.goal, goalFor(WEEK + 1).id);
  const total = goal.count(daysOf(busier, WEEK));
  assert.deepEqual(next.results, [{ week: WEEK, goal: goal.id, target: first.target, total, met: total >= first.target }]);
});

test('setChallenge: the tx goal scales a part week up to 7 days; no days gives the floor', () => {
  const week = [...Array(12).keys()].map((i) => WEEK + i).find((w) => goalFor(w).id === 'tx');
  const last = weekDates(week - 1);
  const now = Date.parse(`${weekDates(week)[0]}T01:00:00Z`);
  const part = weekFile(last.slice(4), () => ({ tx: 2000, payers: [], calls: {} })); // 3 days of 2,000
  const c = setChallenge({ previous: null, weekFile: part, now });
  assert.equal(c.basis.days, 3);
  assert.equal(c.target, niceTarget(14000, goalById('tx').floor)); // 2,000 a day x 7
  const none = setChallenge({ previous: null, weekFile: null, now });
  assert.equal(none.target, goalById('tx').floor);
  assert.equal(none.basis.days, 0);
});

test('readChallenge: damaged files are refused; results keep only good, older weeks', () => {
  const good = setChallenge({ previous: null, weekFile: null, now: NOW });
  assert.deepEqual(readChallenge(JSON.stringify(good)), good);
  for (const bad of [null, '{', 'null', { ...good, standard: 'x' }, { ...good, goal: 'gm' }, { ...good, target: 0 }, { ...good, target: 1.5 },
    { ...good, week: 'x' }, { ...good, results: 'x' }, { ...good, results: Array(KEEP_RESULTS + 2).fill({}) }]) {
    assert.equal(readChallenge(bad), null, JSON.stringify(bad)?.slice(0, 60));
  }
  const mixed = { ...good, results: [
    { week: WEEK - 2, goal: 'tx', target: 10, total: 12, met: false }, // met is worked out again
    { week: WEEK, goal: 'tx', target: 10, total: 1 }, // not older than the file
    { week: WEEK - 1, goal: 'gm', target: 10, total: 1 },
    { week: WEEK - 1, goal: 'tx', target: -1, total: 1 },
  ] };
  assert.deepEqual(readChallenge(mixed).results, [{ week: WEEK - 2, goal: 'tx', target: 10, total: 12, met: true }]);
  // results are capped
  let c = good;
  for (let i = 1; i <= KEEP_RESULTS + 3; i += 1) c = setChallenge({ previous: c, weekFile: null, now: NOW + i * 7 * DAY_MS });
  assert.equal(c.results.length, KEEP_RESULTS);
});

test('progress, said and the share line', () => {
  const goal = goalFor(WEEK);
  const challenge = { ...setChallenge({ previous: null, weekFile: null, now: NOW }), target: 200 };
  const file = weekFile(THIS.slice(0, 3), (d) => ({ tx: 50, payers: [addr(d.charCodeAt(9))], calls: { [AFP_POOL]: 20, [NICKNAMES]: 20, [KOINDX_SWAP]: 20, [OTHER]: 1 } }));
  const p = progress({ challenge, weekFile: file, now: NOW });
  assert.equal(p.total, goal.count(daysOf(file, WEEK)));
  assert.equal(p.daysLeft, 5); // Wednesday 09:00 to Monday 00:00
  assert.equal(p.counted, '2026-12-09T08:50:00.000Z');
  assert.equal(p.stale, false);
  assert.equal(p.wrongWeek, false);
  assert.equal(p.met, p.total >= 200);
  assert.match(said(p), new RegExp(`^${p.total} of 200 ${goal.unit}: ${200 - p.total} to go, 5 days left\\.$`));
  const met = progress({ challenge: { ...challenge, target: 1 }, weekFile: file, now: NOW });
  assert.ok(met.met && met.share === 1);
  assert.match(said(met), /^Done!/);
  assert.match(shareLine(met), /(?:🟩){10} 100%/u);
  const half = { ...p, share: 0.5, total: 100, target: 200 };
  assert.equal(shareLine(half), `Koinos weekly challenge: ${goal.title} ${goal.icon}\n🟩🟩🟩🟩🟩⬜⬜⬜⬜⬜ 50% (100 of 200 ${goal.unit})\nhttps://koinos-tools.pages.dev/weekly-challenge/`);
  // the pace mark: Wednesday 08:50 is 2.37 days into the week
  const pace = paceOf({ ...p, share: 0.2 });
  assert.ok(pace.due > 0.33 && pace.due < 0.35, String(pace.due));
  assert.match(pace.says, /behind/);
  assert.match(paceOf({ ...p, share: 0.6 }).says, /Ahead/);
  assert.equal(paceOf(met), null, 'no pace once the goal is met');
  assert.equal(paceOf({ ...p, counted: null }), null);
  assert.equal(paceOf({ ...p, counted: '2026-12-01T00:00:00Z' }), null, 'counts that stop before this week say nothing');
  // old counts, the last day, and a file still on last week
  assert.equal(progress({ challenge, weekFile: { ...file, cursorAt: '2026-12-08T00:00:00Z' }, now: NOW }).stale, true);
  assert.equal(progress({ challenge, weekFile: { days: {} }, now: NOW }).stale, true);
  assert.match(said(progress({ challenge, weekFile: null, now: Date.parse('2026-12-13T12:00:00Z') })), /1 day left/);
  assert.equal(progress({ challenge, weekFile: file, now: NOW + 7 * DAY_MS }).wrongWeek, true);
  assert.throws(() => progress({ challenge: null, weekFile: file, now: NOW }), /did not load/);
});

test('the CLI: no file yet, then the same week kept, a damaged earlier file, and print only without --out', () => {
  const dir = mkdtempSync(join(tmpdir(), 'weekly-challenge-'));
  const weekPath = join(dir, 'week.json');
  writeFileSync(weekPath, JSON.stringify(weekFile([...LAST, ...THIS.slice(0, 2)], () => ({ tx: 500, payers: [addr(1)], calls: { [AFP_POOL]: 4 } }))));
  const logs = [];
  const log = (l) => logs.push(l);
  const out = join(dir, 'out');
  const first = run(['--week', weekPath, '--previous', join(dir, 'missing.json'), '--out', out], { now: NOW, log });
  const saved = JSON.parse(readFileSync(join(out, 'challenge.json'), 'utf8'));
  assert.deepEqual(saved, first);
  assert.ok(logs.some((l) => /No earlier challenge file/.test(l)));
  const again = run(['--week', weekPath, '--previous', join(out, 'challenge.json'), '--out', out], { now: NOW + DAY_MS, log });
  assert.deepEqual(again, first);
  writeFileSync(join(dir, 'damaged.json'), '{"standard":"koinos-weekly-challenge/1"}');
  run(['--week', weekPath, '--previous', join(dir, 'damaged.json')], { now: NOW, log });
  assert.ok(logs.some((l) => /did not pass its checks/.test(l)));
  writeFileSync(join(dir, 'broken.json'), '{');
  run(['--week', join(dir, 'broken.json')], { now: NOW, log });
  assert.ok(logs.some((l) => /This week on Koinos file is damaged/.test(l)));
});

test('coming up: the next weeks, in turn, each starting on its Monday', () => {
  const next = comingUp(WEEK);
  assert.deepEqual(next.map((c) => c.starts), ['2026-12-14', '2026-12-21', '2026-12-28']);
  for (const c of next) assert.equal(c.goal, goalFor(c.week));
});

test('Name week counts the contract the names tool makes @names in', async () => {
  const { NICKNAMES_MAINNET } = await import('../../names/src/names.js');
  assert.equal(NICKNAMES, NICKNAMES_MAINNET, 'the button sends people there, so the bar must count it');
});
