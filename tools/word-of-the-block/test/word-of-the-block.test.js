// Word of the block: the word list, the pick, the colours, finding the day's block, the game and the streak.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  ANSWERS, DAY_MS, PICK, TRIES, WORDS, answerFor, dateOf, dayOf, findDayBlock, liveStreak, newGame, play, readGuess, readRecord, record,
  score, shareLine, keyMarks, winCounts,
} from '../src/word-of-the-block.js';

const DAY = dayOf(Date.UTC(2026, 11, 9));
const idOf = (h) => `0x1220${createHash('sha256').update(`block ${h}`).digest('hex')}`;

// A pretend chain: block h made at T0 + h * 3 s (a little jitter), head and last irreversible block as given.
function fakeReader({ headHeight, lib, t0 = DAY * DAY_MS - 50_000 * 3000, jitter = (h) => (h * 37) % 900 } = {}) {
  const time = (h) => t0 + h * 3000 + jitter(h);
  const calls = [];
  return {
    calls,
    time,
    async headInfo() { return { height: headHeight, id: idOf(headHeight), time: time(headHeight), lastIrreversible: lib ?? headHeight - 60 }; },
    async call(method, p) {
      calls.push([method, p.ancestor_start_height]);
      assert.equal(method, 'block_store.get_blocks_by_height');
      assert.equal(p.head_block_id, idOf(headHeight));
      const h = p.ancestor_start_height;
      if (h < 1 || h > headHeight) throw new Error('no such block');
      return { block_items: [{ block_id: idOf(h), block_height: String(h), block: { id: idOf(h), header: { height: String(h), timestamp: String(time(h)), previous: idOf(h - 1) } } }] };
    },
  };
}

test('the word list: plain five-letter words, none twice, no rude words', () => {
  assert.ok(WORDS.length >= 200);
  assert.equal(ANSWERS, WORDS);
  for (const w of WORDS) assert.match(w, /^[a-z]{5}$/, w);
  assert.equal(new Set(WORDS).size, WORDS.length);
  for (const bad of ['drunk', 'blood', 'knife', 'skull', 'crash', 'bombs']) assert.ok(!WORDS.includes(bad), bad);
});

test('the pick: sha256("koinos-word v1" ++ block id), first 4 bytes, mod the list; anyone can check it', async () => {
  const id = idOf(123);
  const d = createHash('sha256').update(Buffer.concat([Buffer.from(PICK), Buffer.from(id.slice(2), 'hex')])).digest();
  assert.equal(await answerFor(id), ANSWERS[d.readUInt32BE(0) % ANSWERS.length]);
  assert.equal(await answerFor(id.slice(2)), await answerFor(id));
  const seen = new Set();
  for (let h = 0; h < 300; h += 1) seen.add(await answerFor(idOf(h)));
  assert.ok(seen.size > 100, 'spread over the list');
  await assert.rejects(answerFor('xyz'), /hex/);
});

test('colours: right, near and no, with repeated letters counted once each', () => {
  assert.deepEqual(score('bread', 'bread'), ['right', 'right', 'right', 'right', 'right']);
  assert.deepEqual(score('debar', 'bread'), ['near', 'near', 'near', 'right', 'near']);
  assert.deepEqual(score('stamp', 'bread'), ['no', 'no', 'near', 'no', 'no']);
  // two Es guessed, one E in the answer: only one is coloured
  assert.deepEqual(score('geese', 'bread'), ['no', 'no', 'right', 'no', 'no']);
  assert.deepEqual(score('eerie', 'bread'), ['near', 'no', 'near', 'no', 'no']);
  assert.deepEqual(score('APPLE', 'apple'), ['right', 'right', 'right', 'right', 'right']);
  assert.throws(() => score('four', 'bread'), TypeError);
});

test('typed guesses: five letters A to Z only', () => {
  assert.equal(readGuess(' Bread '), 'bread');
  assert.match(readGuess('brea').message, /Five letters/);
  assert.match(readGuess('bre4d').message, /A to Z/);
  assert.match(readGuess('<img>').message, /A to Z/);
});

test('finding the day\'s block: the last block before midnight UTC, found in a few reads', async () => {
  const r = fakeReader({ headHeight: 60_000 });
  const found = await findDayBlock(r, DAY);
  assert.equal(found.ready, true);
  const start = DAY * DAY_MS;
  assert.ok(r.time(found.seed.height) < start);
  assert.ok(r.time(found.seed.height + 1) >= start);
  assert.equal(found.first.height, found.seed.height + 1);
  assert.equal(found.seed.id, idOf(found.seed.height));
  assert.ok(r.calls.length <= 30, `${r.calls.length} reads`);
  // a guess far off (blocks slower than 3 s) still finds it
  const slow = fakeReader({ headHeight: 60_000, t0: DAY * DAY_MS - 45_000 * 3000, jitter: (h) => h * 400 });
  const f2 = await findDayBlock(slow, DAY);
  assert.ok(slow.time(f2.seed.height) < start && slow.time(f2.seed.height + 1) >= start);
});

test('not ready: today has not started on the chain, or its first block is not irreversible yet', async () => {
  assert.deepEqual(await findDayBlock(fakeReader({ headHeight: 49_000 }), DAY), { ready: false, why: 'not-started' });
  const locking = await findDayBlock(fakeReader({ headHeight: 50_010, lib: 49_990 }), DAY);
  assert.equal(locking.ready, false);
  assert.equal(locking.why, 'locking');
});

test('blocks that don\'t fit together are refused', async () => {
  const r = fakeReader({ headHeight: 60_000 });
  const orig = r.call;
  r.call = async (m, p) => {
    const a = await orig(m, p);
    a.block_items[0].block.header.previous = '0x1220ff';
    return a;
  };
  await assert.rejects(findDayBlock(r, DAY), /don't fit together/);
  const bad = fakeReader({ headHeight: 60_000 });
  bad.call = async () => ({ block_items: [{ block_id: 'x' }] });
  await assert.rejects(findDayBlock(bad, DAY), /cannot read/);
});

test('a day\'s game: six tries, no repeats, a win ends it', () => {
  let g = newGame(DAY);
  let r = play(g, 'stamp', 'bread');
  assert.equal(r.error, null);
  g = r.game;
  assert.match(play(g, 'stamp', 'bread').error, /already/);
  assert.match(play(g, 'xx', 'bread').error, /Five letters/);
  r = play(g, 'BREAD', 'bread');
  assert.equal(r.game.won, true);
  assert.equal(r.game.done, true);
  assert.match(play(r.game, 'apple', 'bread').error, /over/);
  g = newGame(DAY);
  for (const w of ['apple', 'baker', 'beach', 'brick', 'brush', 'candy']) g = play(g, w, 'bread').game;
  assert.equal(g.guesses.length, TRIES);
  assert.equal(g.done, true);
  assert.equal(g.won, false);
});

test('the streak: wins on days in a row; a loss or a missed day starts again; the best stays', () => {
  const win = (day) => ({ ...newGame(day), guesses: ['bread'], done: true, won: true });
  let rec = readRecord(null);
  rec = record(rec, win(DAY));
  rec = record(rec, win(DAY + 1));
  assert.equal(rec.streak, 2);
  assert.equal(liveStreak(rec, DAY + 2), 2);
  assert.equal(liveStreak(rec, DAY + 3), 0);
  // the same day again changes nothing
  assert.equal(record(rec, win(DAY + 1)).streak, 2);
  rec = record(rec, { ...newGame(DAY + 2), guesses: Array(6).fill('apple'), done: true, won: false });
  assert.equal(rec.streak, 0);
  assert.equal(rec.best, 2);
  rec = record(rec, win(DAY + 5));
  assert.equal(rec.streak, 1);
  // an unfinished game is kept but doesn't count yet
  const half = record(rec, { ...newGame(DAY + 6), guesses: ['apple'] });
  assert.equal(half.lastDay, DAY + 5);
  assert.deepEqual(half.games[DAY + 6].guesses, ['apple']);
  // only the last 14 days are kept
  let many = readRecord(null);
  for (let d = 0; d < 20; d += 1) many = record(many, win(DAY + d));
  assert.equal(Object.keys(many.games).length, 14);
  assert.equal(many.streak, 20);
});

test('saved data: a good record comes back; broken data gives an empty record', () => {
  const rec = record(readRecord(null), { ...newGame(DAY), guesses: ['bread'], done: true, won: true });
  assert.deepEqual(readRecord(JSON.stringify(rec)), rec);
  for (const bad of [null, 'x', '[]', '{"v":2}', JSON.stringify({ ...rec, streak: -1 }), JSON.stringify({ ...rec, best: 0, streak: 1 })]) {
    assert.deepEqual(readRecord(bad), readRecord(null), String(bad));
  }
  const odd = readRecord(JSON.stringify({ ...rec, games: { [DAY]: { guesses: ['<img>'] }, x: { guesses: [] } } }));
  assert.deepEqual(odd.games, {});
});

test('the share line: squares only, never letters', () => {
  const g = { ...newGame(DAY), guesses: ['stamp', 'bread'], done: true, won: true };
  const line = shareLine(g, 'bread');
  assert.equal(line, `Word of the block ${dateOf(DAY)}: 2/6\n⬜⬜🟨⬜⬜\n🟩🟩🟩🟩🟩\nhttps://koinos-tools.pages.dev/word-of-the-block/`);
  assert.doesNotMatch(line.split('\n').slice(1, -1).join(''), /[a-z]/i);
  assert.match(shareLine({ ...g, won: false, guesses: ['stamp'] }, 'bread'), /: X\/6/);
});

test('the letter keys show the best mark each letter has had', () => {
  assert.deepEqual(keyMarks([], 'bread'), {});
  assert.deepEqual(keyMarks(['stamp'], 'bread'), { s: 'no', t: 'no', a: 'near', m: 'no', p: 'no' });
  assert.equal(keyMarks(['stamp', 'bread'], 'bread').a, 'right');
  assert.equal(keyMarks(['bread', 'stamp'], 'bread').a, 'right', 'a later, weaker mark never replaces it');
});

test('wins by number of guesses: losses and open games are not counted', () => {
  const g = (guesses, won, done = true) => ({ guesses, won, done });
  const five = Array(6).fill('stamp');
  assert.deepEqual(winCounts({ games: { 1: g(['bread'], true), 2: g(['stamp', 'bread'], true), 3: g(['stamp', 'bread'], true), 4: g(five, false), 5: g(['stamp'], false, false) } }), [1, 2, 0, 0, 0, 0]);
});
