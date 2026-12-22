// The example game on the page plays by the contract's rules.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { board, checkIn, newPractice, postScore, sleep } from '../src/practice.js';
import { STREAK_MARKS } from '../src/game-kit.js';

test('check-ins: once a day, the next day grows the streak, a gap restarts it, badges stay', () => {
  let g = checkIn(newPractice());
  assert.equal(g.streak, 1);
  assert.match(g.says, /1 day\. 2 more for the 3-day badge/);
  g = checkIn(g);
  assert.equal(g.checkins, 1);
  assert.match(g.says, /Already checked in today/);
  g = checkIn(sleep(checkIn(sleep(g))));
  assert.equal(g.streak, 3);
  assert.deepEqual(g.badges, [3]);
  assert.match(g.says, /earned the 3-day badge/);
  g = sleep(g, 2);
  assert.equal(g.streak, 0);
  assert.match(g.says, /missed a day/);
  g = checkIn(g);
  assert.deepEqual([g.streak, g.best, g.badges], [1, 3, [3]]);
  for (let i = 0; i < 100; i += 1) g = checkIn(sleep(g));
  assert.deepEqual(g.badges, [...STREAK_MARKS]);
  // a second 3-day streak does not give the badge again
  g = checkIn(sleep(checkIn(sleep(checkIn(sleep(g, 2))))));
  assert.deepEqual(g.badges, [...STREAK_MARKS]);
});

test('the board: only a better score counts, best first, ties keep the earlier one ahead, ten at most', () => {
  const others = Array.from({ length: 10 }, (_, i) => ({ name: `P${i}`, score: 100 - i }));
  let g = postScore(newPractice(others), 50);
  assert.match(g.says, /Not in the top 10 yet/);
  assert.equal(board(g).length, 10);
  g = postScore(g, 100);
  assert.deepEqual(board(g).slice(0, 2).map((e) => e.name), ['P0', 'You']);
  assert.match(g.says, /number 2/);
  assert.equal(postScore(g, 99).me, 100);
  for (const bad of [0, 1.5, NaN]) assert.equal(postScore(g, bad).me, 100);
  assert.equal(others.length, 10);
});
