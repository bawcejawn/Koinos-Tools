// Streak garden: every rule, including rain days, wilting, broken saved data and the share line.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newGarden, water, look, readGarden, stageOf, weekOf, dayOf, dateOf, weekRow, said, shareLine, STAGES, HISTORY_DAYS, DAY_MS }
  from '../src/streak-garden.js';

// 2026-12-07 is a Monday
const MON = dayOf(Date.UTC(2026, 11, 7));
const run = (g, days) => days.reduce((acc, d) => water(acc.garden, d), { garden: g }).garden;

test('days and weeks: UTC, weeks start Monday', () => {
  assert.equal(dateOf(MON), '2026-12-07');
  assert.equal(new Date(MON * DAY_MS).getUTCDay(), 1);
  assert.equal(weekOf(MON), weekOf(MON + 6));
  assert.equal(weekOf(MON - 1) + 1, weekOf(MON));
  assert.equal(dayOf(Date.UTC(2026, 11, 7, 23, 59, 59)), MON);
  assert.throws(() => dayOf(NaN), TypeError);
});

test('stages grow at 1, 3, 7, 14, 30 and 100 days (the game kit marks are among them)', () => {
  assert.deepEqual(STAGES.map((s) => s.from), [0, 1, 3, 7, 14, 30, 100]);
  for (const mark of [3, 7, 30, 100]) assert.ok(STAGES.some((s) => s.from === mark));
  assert.equal(stageOf(0).name, 'Bare soil');
  assert.equal(stageOf(2).name, 'Seed');
  assert.equal(stageOf(2).toNext, 1);
  assert.equal(stageOf(7).name, 'Seedling');
  assert.equal(stageOf(99).next.name, 'Tree');
  assert.equal(stageOf(500).name, 'Tree');
  assert.equal(stageOf(500).next, null);
});

test('first watering plants a seed; daily watering grows the streak; twice a day changes nothing', () => {
  let r = water(newGarden(), MON);
  assert.equal(r.what, 'first');
  assert.equal(r.garden.streak, 1);
  const again = water(r.garden, MON);
  assert.equal(again.what, 'already');
  assert.equal(again.garden, r.garden);
  r = water(r.garden, MON + 1);
  assert.equal(r.what, 'grew');
  assert.equal(r.garden.streak, 2);
  assert.equal(r.garden.waters, 2);
  assert.equal(look(r.garden, MON + 1).state, 'watered');
  assert.equal(look(r.garden, MON + 2).state, 'thirsty');
  assert.equal(look(r.garden, MON + 2).streak, 2);
});

test('one missed day: the rain day covers it once a week, and counts as a day', () => {
  const g = run(newGarden(), [MON, MON + 1]); // Mon, Tue
  assert.equal(look(g, MON + 3).state, 'rain-saves'); // missed Wed
  const r = water(g, MON + 3);
  assert.equal(r.what, 'rain');
  assert.equal(r.garden.streak, 4);
  assert.equal(r.garden.rainWeek, weekOf(MON + 2));
  assert.deepEqual(r.garden.days.map((d) => d.how), ['water', 'water', 'rain', 'water']);
  assert.equal(look(r.garden, MON + 3).rainFree, false);
  // a second miss in the same week wilts
  assert.equal(look(r.garden, MON + 5).state, 'wilted');
  const w = water(r.garden, MON + 5);
  assert.equal(w.what, 'wilted');
  assert.equal(w.garden.streak, 1);
  assert.equal(w.garden.best, 4);
});

test('the rain belongs to the week of the missed day: next week has a fresh one', () => {
  // water Mon..Fri, miss Sat (rain), water Sun, Mon, miss Tue (next week: fresh rain)
  let g = run(newGarden(), [MON, MON + 1, MON + 2, MON + 3, MON + 4]);
  let r = water(g, MON + 6);
  assert.equal(r.what, 'rain');
  g = run(r.garden, [MON + 7]);
  r = water(g, MON + 9);
  assert.equal(r.what, 'rain');
  assert.equal(r.garden.streak, 10);
  assert.equal(look(r.garden, MON + 9).rainFree, false);
  assert.equal(look(r.garden, MON + 14).rainFree, true);
});

test('missing two or more days wilts the plant; the best streak stays', () => {
  const g = run(newGarden(), [MON, MON + 1, MON + 2]);
  assert.equal(look(g, MON + 5).state, 'wilted');
  assert.equal(look(g, MON + 5).streak, 0);
  const r = water(g, MON + 5);
  assert.equal(r.what, 'wilted');
  assert.equal(r.garden.streak, 1);
  assert.equal(r.garden.best, 3);
});

test('a hundred days in a row makes a tree; history keeps the last 60 days', () => {
  const g = run(newGarden(), Array.from({ length: 100 }, (_, i) => MON + i));
  assert.equal(g.streak, 100);
  assert.equal(look(g, MON + 99).stage.name, 'Tree');
  assert.equal(g.days.length, HISTORY_DAYS);
  assert.equal(g.days.at(-1).day, MON + 99);
});

test('time never runs backwards and days must be day numbers', () => {
  const g = run(newGarden(), [MON]);
  assert.throws(() => water(g, MON - 1), RangeError);
  assert.throws(() => water(g, 1.5), TypeError);
  assert.throws(() => water(g, -1), TypeError);
  assert.throws(() => look(g, 'x'), TypeError);
});

test('saved data: a good garden comes back; anything broken or from the future gives an empty garden', () => {
  const g = run(newGarden(), [MON, MON + 1]);
  assert.deepEqual(readGarden(JSON.stringify(g), MON + 1), g);
  for (const bad of [null, '', 'not json', '[]', '{"v":2}', JSON.stringify({ ...g, streak: -1 }),
    JSON.stringify({ ...g, best: 0 }), JSON.stringify({ ...g, days: [{ day: 1, how: '<img>' }] }),
    JSON.stringify({ ...g, last: 1.5 }), JSON.stringify({ ...g, days: Array(HISTORY_DAYS + 1).fill({ day: 1, how: 'water' }) })]) {
    assert.deepEqual(readGarden(bad, MON + 1), newGarden(), String(bad));
  }
  assert.deepEqual(readGarden(JSON.stringify(g), MON), newGarden(), 'last watering in the future');
  // extra fields are dropped
  assert.equal(readGarden(JSON.stringify({ ...g, extra: 'x' }), MON + 1).extra, undefined);
});

test('the week row shows watered, rain, missed and today', () => {
  const g = water(run(newGarden(), [MON, MON + 1]), MON + 3).garden;
  const row = weekRow(g, MON + 5).map((d) => d.how);
  assert.deepEqual(row, ['none', 'water', 'water', 'rain', 'water', 'missed', 'today']);
  assert.equal(weekRow(newGarden(), MON).at(-1).how, 'today');
});

test('plain words and the share line', () => {
  const g = run(newGarden(), [MON, MON + 1, MON + 2]);
  assert.match(said('grew', g), /3 days/);
  assert.match(said('first', g), /seed/);
  assert.match(said('rain', g), /Rain/);
  assert.match(said('wilted', g), /best streak is kept/);
  assert.match(said('already', g), /midnight UTC/);
  assert.equal(said('?', g), '');
  assert.match(shareLine(g, MON + 2), /^Streak garden: 🌱 Sprout, 3-day streak \(best 3\)\. /);
});
