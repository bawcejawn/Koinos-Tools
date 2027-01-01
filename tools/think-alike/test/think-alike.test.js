import test from 'node:test';
import assert from 'node:assert/strict';
import { rng, dareHash, readDare } from '../../../site/assets/dare.js';
import { QUESTIONS, SETS, idsOf } from '../src/questions.js';
import * as T from '../src/think-alike.js';

const GAME = '0abcde';
const some = [0, 1, 2, 0, 0, 1, 1, 0, 1, 0];
const all = (p) => Array(10).fill(p);
const codes = (n) => Array.from({ length: n }, (_, i) => T.gameCode((i * 104729).toString(36).padStart(5, '0').slice(-5)));

test('questions: every side has a picture, a short name, short words and a kind', () => {
  assert.ok(SETS.every((set) => set.upTo <= QUESTIONS.length));
  assert.deepEqual(SETS.slice(0, 5).map((set) => [set.kind, idsOf(set).length]), [['mix', 139], ['food', 33], ['dream', 32], ['silly', 26], ['duo', 24]], 'sets never change');
  const pics = QUESTIONS.flat().map((s) => s.pic), names = QUESTIONS.flat().map((s) => s.name);
  assert.equal(new Set(names).size, names.length, 'a name is used twice');
  assert.equal(new Set(pics).size, pics.length, 'a picture is used twice');
  for (const s of QUESTIONS.flat()) {
    assert.ok(s.pic && s.name && s.name.length <= 21 && s.says && s.says.length <= 24 && 'cbsn'.includes(s.kind), JSON.stringify(s));
  }
  for (const [a, b] of QUESTIONS) assert.notEqual(a.kind, b.kind, a.name);
});

test('a game: ten different questions, the same on every phone, for good', () => {
  const q = T.questionsOf(GAME, rng);
  assert.equal(new Set(q.map((x) => x.id)).size, 10);
  // Written down on purpose: if these change, links people already sent change too.
  assert.deepEqual(q.map((x) => x.sides[0].name), PINNED);
  assert.throws(() => T.questionsOf('zzzzzz', rng));
});

test('every kind of game asks its own questions, and the offer goes round all of them', () => {
  for (const kind of ['mix', 'food', 'dream', 'silly', 'duo']) {
    const game = T.gameCode('abcde', kind);
    assert.equal(T.kindOf(game), kind);
    const own = idsOf(SETS[parseInt(game[0], 36)]);
    assert.ok(T.questionsOf(game, rng).every((q) => own.includes(q.id)));
  }
  assert.throws(() => T.gameCode('abcde', 'nope'));
  const round = ['mix'];
  while (round.length < 6) round.push(T.nextKind(round.at(-1)));
  assert.equal(new Set(round).size, 5);
  assert.equal(round[5], 'mix');
});

test('it speeds up, but never past the time a person needs', () => {
  const s = Array.from({ length: 10 }, (_, i) => T.secondsFor(i));
  assert.equal(s[0], Infinity);
  assert.ok(s.every((x, i) => !i || (x <= s[i - 1] && x >= 3.5)), String(s));
});

test('matches in a row', () => {
  assert.equal(T.runOf([]), 0);
  assert.equal(T.runOf([true, true]), 2);
  assert.equal(T.runOf([true, false, true]), 1);
  assert.equal(T.runOf([true, false]), 0);
});

test('freshest: avoids questions seen lately', () => {
  const games = codes(20).map((c) => T.questionsOf(c, rng));
  const seen = games[0].map((q) => q.id);
  const repeats = (g) => g.filter((q) => seen.includes(q.id)).length;
  const at = T.freshest(games, seen);
  assert.notEqual(at, 0);
  assert.equal(repeats(games[at]), Math.min(...games.map(repeats)));
});

test('links: every kind of pick comes back, for one and two people', () => {
  for (const picks of [some, all(0), all(1), all(2)]) {
    assert.deepEqual(T.readFields(readDare(dareHash(...T.fieldsOf(GAME, picks)))), { game: GAME, first: picks, second: null });
    assert.deepEqual(T.readFields(readDare(dareHash(...T.fieldsOf(GAME, some, picks)))), { game: GAME, first: some, second: picks });
  }
});

test('links: anything else is not a game', () => {
  for (const bad of [null, [], [GAME], [GAME, 'zzzz'], [GAME, '000'], [GAME, '0000', 'zzzz'], [GAME, '0000', '0000', '0000'], ['zabcde', '0000'], ['0ABCDE', '0000'], ['abcde', '12']]) {
    assert.equal(T.readFields(bad), null, String(bad));
  }
  assert.throws(() => T.writePicks([0, 1]));
});

test('matches: too slow is never a match', () => {
  assert.equal(T.count(T.matches(some, some)), 9);
  assert.equal(T.count(T.matches(all(0), all(1))), 0);
});

test('every score has a headline and every set of picks has a card', () => {
  assert.equal(new Set(Array.from({ length: 11 }, (_, n) => T.levelOf(n).title)).size, 7);
  assert.equal(T.cardOf(T.questionsOf(GAME, rng), all(2)).name, 'Sleepy Snail');
  const names = new Set(codes(3000).map((c, i) => T.cardOf(T.questionsOf(c, rng), some.map((_, k) => (i >> k) & 1)).name));
  assert.equal(names.size, 12, 'some cards can never come up');
});

test('the result message shows the score as squares', () => {
  assert.equal(T.resultWords(T.matches(some, some)), 'We matched 9 of 10 on Think Alike\n🟩🟩⬜🟩🟩🟩🟩🟩🟩🟩\n');
});

const PINNED = ['Burrito', 'Watch ahead', 'Slide everywhere', 'Night in', 'Bake it', 'Skate everywhere', 'Flowers', 'Penguin', 'Guitar', 'Be a wolf'];
