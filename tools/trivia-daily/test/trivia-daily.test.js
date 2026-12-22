// Koinos trivia daily: the question bank and the daily pick.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { QUESTIONS, TOPICS, DAILY, dayQuestions, daySeed, result, sourceUrl, todaysQuestions } from '../src/trivia-daily.js';

const root = new URL('../../../', import.meta.url);

test('every question is well formed: unique id, a known topic, 1 right and 3 different wrong answers, a why', () => {
  assert.ok(QUESTIONS.length >= 30, 'enough questions for a month without many repeats');
  const ids = new Set();
  for (const q of QUESTIONS) {
    assert.ok(!ids.has(q.id), `duplicate id ${q.id}`);
    ids.add(q.id);
    assert.ok(TOPICS.includes(q.topic), q.id);
    assert.match(q.question, /\S/);
    assert.equal(q.wrong.length, 3, q.id);
    const all = [q.right, ...q.wrong].map((s) => s.toLowerCase());
    assert.equal(new Set(all).size, 4, `${q.id}: answers must differ`);
    assert.ok(q.why.length > 20 && q.why.length < 200, q.id);
  }
});

test('every source exists: a file in this repo, or a public https page', () => {
  for (const q of QUESTIONS) {
    if (q.source.startsWith('https://')) continue;
    assert.ok(existsSync(new URL(q.source, root)), `${q.id}: ${q.source} is missing`);
  }
  assert.equal(sourceUrl('README.md'), 'https://github.com/bawcejawn/Koinos-Tools/blob/main/README.md');
  assert.equal(sourceUrl('https://github.com/koinos/koinos-mempool'), 'https://github.com/koinos/koinos-mempool');
});

test('facts that other files state match those files', () => {
  const byId = Object.fromEntries(QUESTIONS.map((q) => [q.id, q]));
  assert.equal(byId.decimals.right, '8');
  assert.equal(byId['pending-limit'].right, '10');
  assert.match(byId['mana-refill'].right, /5 days/);
  assert.match(byId['contracts-count'].why, /1,739/);
});

test('dayQuestions: the same seed gives the same five; 5 different questions, 4 shuffled options, 1 right', () => {
  const a = dayQuestions(20261208);
  assert.deepEqual(a, dayQuestions(20261208));
  assert.equal(a.length, DAILY);
  assert.equal(new Set(a.map((q) => q.id)).size, DAILY);
  for (const q of a) {
    assert.equal(q.options.length, 4);
    assert.equal(q.options.filter((o) => o.right).length, 1);
  }
  assert.notDeepEqual(a.map((q) => q.id), dayQuestions(20261209).map((q) => q.id));
  // the right answer is not always in the same spot
  const spots = new Set();
  for (let s = 0; s < 40; s += 1) for (const q of dayQuestions(s)) spots.add(q.options.findIndex((o) => o.right));
  assert.equal(spots.size, 4);
});

test('the right answer cannot be guessed by its length', () => {
  const longest = QUESTIONS.filter((q) => q.right.length > Math.max(...q.wrong.map((w) => w.length)));
  assert.ok(longest.length <= QUESTIONS.length / 4, `longest in ${longest.length} of ${QUESTIONS.length}: ${longest.map((q) => q.id).join(', ')}`);
  for (const q of longest) assert.ok(q.right.length < 1.5 * Math.max(...q.wrong.map((w) => w.length)), q.id);
});

test('dayQuestions refuses bad seeds and counts', () => {
  assert.throws(() => dayQuestions(-1), /seed/);
  assert.throws(() => dayQuestions(1.5), /seed/);
  assert.throws(() => dayQuestions('1'), /seed/);
  assert.throws(() => dayQuestions(1, { count: 0 }), /count/);
  assert.throws(() => dayQuestions(1, { count: QUESTIONS.length + 1 }), /count/);
  assert.equal(dayQuestions(1, { count: QUESTIONS.length }).length, QUESTIONS.length);
});

test('daySeed is the UTC date', () => {
  assert.equal(daySeed(new Date('2026-12-08T23:59:00Z')), 20261208);
});

test('result: score, words and share text with a date or a set number', () => {
  const r = result([true, true, false, true, true], { seed: 20261208 });
  assert.equal(r.right, 4);
  assert.equal(r.total, 5);
  assert.match(r.words, /One more/);
  assert.equal(r.share, 'Koinos trivia (2026-12-08): 4/5\n🟩🟩🟥🟩🟩\nhttps://koinos-tools.pages.dev/trivia-daily/');
  assert.match(result([true, true, true, true, true], { seed: 5 }).share, /^Koinos trivia \(set 5\): 5\/5/);
  assert.match(result([true, true, true, true, true]).words, /Perfect/);
  assert.match(result([false, false, false, false, false]).words, /A start/);
});

test('today\'s five: no question comes back until every other one had its day, and everyone gets the same', () => {
  const DAY_MS = 86_400_000;
  const deals = Math.floor(QUESTIONS.length / DAILY);
  const cycle = Math.ceil(20_000 / deals) * deals; // the first day of a fresh shuffle
  const ids = [];
  for (let d = 0; d < deals; d += 1) {
    const five = todaysQuestions((cycle + d) * DAY_MS + 5000);
    assert.equal(five.length, DAILY);
    for (const q of five) assert.equal(q.options.filter((o) => o.right).length, 1);
    ids.push(...five.map((q) => q.id));
  }
  assert.equal(new Set(ids).size, deals * DAILY, 'no repeats inside one deal');
  assert.deepEqual(todaysQuestions(cycle * DAY_MS), todaysQuestions((cycle + 1) * DAY_MS - 1), 'the same all day');
  assert.notDeepEqual(todaysQuestions((cycle + deals) * DAY_MS).map((q) => q.id), ids.slice(0, DAILY), 'then shuffled again');
  assert.throws(() => todaysQuestions(NaN), /time/);
});
