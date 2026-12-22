import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  BRACKET_SPEC, MAX_PLAYERS, bracketLink, bracketStart, buildRounds, lockBracket, lockMessage, readBracketHash,
  readPlayers, seedPlayers, setWinner, slotOrder, winnersOf,
} from '../src/bracket.js';

const BLOCKS = ['0x1220aa01', '0x1220bb02', '0x1220cc03', '0x1220dd04', '0x1220ee05'];
const PAGE = 'https://koinos-tools.pages.dev/raffle/';
const b64 = (t) => btoa(t).replace(/=+$/, '');
const EIGHT = ['Ana', 'Ben', 'Cleo', 'Dev', 'Eli', 'Fay', 'Gus', 'Hal'];

test('players: one per line, trimmed; refuses too few, too many, repeats and hidden characters', () => {
  assert.deepEqual(readPlayers(' Ana \n\nBen\r\nCleo  Rose\n'), ['Ana', 'Ben', 'Cleo Rose']);
  assert.throws(() => readPlayers('Ana'), /at least 2/);
  assert.throws(() => readPlayers('Ana\nANA'), /twice/);
  assert.throws(() => readPlayers('Ana\nB‮en'), /hidden or control/);
  assert.throws(() => readPlayers('Ana\nB​en'), /hidden or control/);
  assert.throws(() => readPlayers(`Ana\n${'x'.repeat(61)}`), /longer than 60/);
  assert.throws(() => readPlayers(Array.from({ length: MAX_PLAYERS + 1 }, (_, i) => `p${i}`).join('\n')), /At most/);
});

test('the fingerprint fixes the list in any typed order; a start block is 60 ahead (about 3 minutes, time to post it)', async () => {
  const a = await lockBracket(EIGHT);
  assert.equal(a.fingerprint, (await lockBracket([...EIGHT].reverse())).fingerprint);
  assert.notEqual(a.fingerprint, (await lockBracket([...EIGHT, 'Ivy'])).fingerprint);
  assert.match(a.fingerprint, /^[0-9a-f]{64}$/);
  assert.equal(bracketStart(100), 160);
  assert.throws(() => bracketStart(-1), /Bad block/);
  assert.equal(BRACKET_SPEC, 'koinos-bracket v1');
});

test('seeding: everyone once, same blocks same order, other blocks another order, needs exactly 5 blocks', async () => {
  const one = await seedPlayers(EIGHT, BLOCKS);
  assert.deepEqual([...one.seeds].sort(), [...EIGHT].sort());
  assert.deepEqual((await seedPlayers([...EIGHT].reverse(), BLOCKS)).seeds, one.seeds, 'typed order does not matter');
  const other = await seedPlayers(EIGHT, [...BLOCKS.slice(0, 4), '0x1220ff06']);
  assert.notDeepEqual(other.seeds, one.seeds);
  await assert.rejects(() => seedPlayers(EIGHT, BLOCKS.slice(0, 4)), /exactly 5 block/);
});

test('the usual knockout order: 1 meets the last seed, 1 and 2 only in the final', () => {
  assert.deepEqual(slotOrder(2), [1, 2]);
  assert.deepEqual(slotOrder(4), [1, 4, 2, 3]);
  assert.deepEqual(slotOrder(8), [1, 8, 4, 5, 2, 7, 3, 6]);
  assert.equal(slotOrder(16).length, 16);
  assert.throws(() => slotOrder(6), /size/);
});

test('byes go to the top seeds and send them through by themselves', () => {
  const seeds = ['S1', 'S2', 'S3', 'S4', 'S5', 'S6'];
  const { rounds } = buildRounds(seeds);
  assert.equal(rounds.length, 3);
  const byes = rounds[0].filter((m) => m.bye);
  assert.deepEqual(byes.map((m) => m.winner).sort(), ['S1', 'S2']);
  assert.ok(rounds[0].every((m) => !(m.a === null && m.b === null)), 'never two byes in one match');
  // Round 2 already shows the bye winners, waiting for their opponents.
  assert.equal(rounds[1][0].a, 'S1');
  assert.equal(rounds[1][0].b, null);
  assert.equal(rounds[1][0].winner, null, 'a match waiting for a player is not a bye');
});

test('ticking winners runs to a champion; changing an early result clears what came from it', () => {
  const seeds = ['S1', 'S2', 'S3', 'S4'];
  let w = [];
  w = setWinner(seeds, w, 0, 0, 'S1');
  w = setWinner(seeds, w, 0, 1, 'S3');
  w = setWinner(seeds, w, 1, 0, 'S3');
  assert.equal(buildRounds(seeds, w).champion, 'S3');
  // S2 beat S3 after all: the final (S3's win) is cleared.
  w = setWinner(seeds, w, 0, 1, 'S2');
  const after = buildRounds(seeds, w);
  assert.equal(after.champion, null);
  assert.deepEqual([after.rounds[1][0].a, after.rounds[1][0].b], ['S1', 'S2']);
  // Taking a tick back works too.
  w = setWinner(seeds, w, 0, 0, null);
  assert.equal(buildRounds(seeds, w).rounds[1][0].a, null);
  assert.throws(() => setWinner(seeds, w, 1, 0, 'S2'), /not ready/);
  assert.throws(() => setWinner(seeds, w, 0, 1, 'S1'), /not in this match/);
  assert.throws(() => setWinner(seeds, w, 5, 0, 'S1'), /No such match/);
  assert.throws(() => setWinner(['S1', 'S2', 'S3'], [], 0, 0, 'S1'), /bye/);
});

test('a damaged winners list is refused, and winnersOf keeps byes empty', () => {
  assert.throws(() => buildRounds(['S1', 'S2'], ['Zed']), /not in that match/);
  const { rounds } = buildRounds(['S1', 'S2', 'S3'], [null, 'S2']);
  assert.deepEqual(winnersOf(rounds), [null, 'S2', null]);
});

test('share links round trip, live after #, and damaged ones are refused plainly', () => {
  const link = bracketLink(`${PAGE}?x=1#old`, { players: EIGHT, start: 120, winners: ['Ana', null] });
  assert.ok(link.startsWith(`${PAGE}?bracket=1#bracket=`));
  const back = readBracketHash(new URL(link).hash);
  assert.deepEqual(back, { players: EIGHT, start: 120, winners: ['Ana', null] });
  assert.equal(readBracketHash('#santa=abc'), null);
  assert.throws(() => readBracketHash('#bracket=!!!'), /damaged/);
  assert.throws(() => readBracketHash(`#bracket=${b64('{"v":2}')}`), /newer version/);
  assert.throws(() => readBracketHash(`#bracket=${b64('{"v":1,"players":["A"],"start":5}')}`), /at least 2/);
  assert.throws(() => bracketLink(PAGE, { players: EIGHT, start: 0 }), /start block/);
});

test('the lock message names the fingerprint and the start block', () => {
  const text = lockMessage({ fingerprint: 'ab'.repeat(32), start: 120, count: 8 });
  assert.match(text, /Posted after that block already exists\? Then ask for a new draw/);
  assert.match(text, /8 players/);
  assert.match(text, /Start block: 120/);
  assert.match(text, new RegExp(`Fingerprint: ${'ab'.repeat(32)}`));
});
