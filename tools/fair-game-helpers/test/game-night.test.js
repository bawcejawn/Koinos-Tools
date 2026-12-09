// Game night helpers (item 162): coin, dice, teams and turns from a block, the same for everyone.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { readPlayers, flipCoin, nightDice, makeTeams, turnOrder, nightLink, labelFor } from '../src/game-night.js';
import { rollDice, shuffleFromBlock } from '../src/fair-game-helpers.js';

const BLOCK = `0x1220${'cd'.repeat(32)}`;
const OTHER = `0x1220${'ab'.repeat(32)}`;
const NAMES = ['Sam', 'Lee', 'Ana', 'Jo', 'Mo'];

test('the same block and game name give the same answer; each kind has its own numbers', async () => {
  assert.equal(await flipCoin(BLOCK, 'Fri'), await flipCoin(BLOCK, 'Fri'));
  assert.ok(['Heads', 'Tails'].includes(await flipCoin(BLOCK, 'Fri')));
  assert.deepEqual(await nightDice(BLOCK, { game: 'Fri' }), await rollDice(BLOCK, { sides: 6, count: 2, label: labelFor('dice', 'Fri') }));
  assert.deepEqual(await turnOrder(BLOCK, NAMES, 'Fri'), await shuffleFromBlock(BLOCK, NAMES, { label: 'Fri · turns' }));
  assert.equal(labelFor('coin', '  '), 'game night · coin');
});

test('a coin is fair over many blocks', async () => {
  let heads = 0;
  for (let i = 0; i < 400; i += 1) if (await flipCoin(`0x1220${i.toString(16).padStart(64, '0')}`, 'x') === 'Heads') heads += 1;
  assert.ok(heads > 150 && heads < 250, `${heads} heads of 400`);
});

test('teams use everyone once, sizes differ by at most one', async () => {
  for (const teams of [2, 3, 5]) {
    const t = await makeTeams(OTHER, NAMES, teams, 'Fri');
    assert.equal(t.length, teams);
    assert.deepEqual(t.flat().sort(), [...NAMES].sort());
    const sizes = t.map((x) => x.length);
    assert.ok(Math.max(...sizes) - Math.min(...sizes) <= 1);
  }
  await assert.rejects(makeTeams(BLOCK, NAMES, 1, 'x'), /Make 2 to 5 teams/);
  await assert.rejects(makeTeams(BLOCK, NAMES, 6, 'x'), /Make 2 to 5 teams/);
});

test('players: trimmed, at least two, no repeats, not too long', () => {
  assert.deepEqual(readPlayers(' Sam \r\n\nLee\n'), ['Sam', 'Lee']);
  assert.throws(() => readPlayers('Sam'), /at least two/);
  assert.throws(() => readPlayers('Sam\nsam'), /twice/);
  assert.throws(() => readPlayers(`Sam\n${'x'.repeat(41)}`), /longer than 40/);
  assert.throws(() => readPlayers(Array.from({ length: 101 }, (_, i) => `p${i}`).join('\n')), /At most 100/);
});

test('the shared link carries just what the pick needs', () => {
  const base = 'https://bawcejawn.github.io/Koinos-Tools/fair-game-helpers/?old=1#x';
  assert.equal(nightLink(base, { kind: 'coin', block: 7, game: 'Fri' }), 'https://bawcejawn.github.io/Koinos-Tools/fair-game-helpers/?night=coin&block=7&game=Fri#game-night');
  assert.match(nightLink(base, { kind: 'dice', block: 7, sides: 20, count: 1 }), /night=dice&block=7&sides=20&count=1#/);
  assert.match(nightLink(base, { kind: 'teams', block: 7, names: ['A', 'B'], teams: 2, network: 'local' }), /names=A%0AB&teams=2&network=local#/);
  assert.throws(() => nightLink(base, { kind: 'poker', block: 7 }), /coin, dice, teams or turns/);
});

test('the page part shows text only and signs or stores nothing', () => {
  const part = readFileSync(new URL('../../../site/fair-game-helpers/game-night.js', import.meta.url), 'utf8').replace(/\/\/.*$/gm, '');
  assert.doesNotMatch(part, /innerHTML|insertAdjacentHTML|localStorage|sessionStorage|kondor|walletSigner|sendTransaction/);
  assert.match(part, /createReader\(/);
});
