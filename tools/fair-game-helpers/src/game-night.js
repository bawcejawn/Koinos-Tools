// Game night helpers (roadmap item 162, an upgrade of Fair game helpers): a coin flip, dice, teams or whose turn,
// from a Koinos block nobody knew in advance, so nobody at the table can cheat. No wallet, no crypto needed.
// Every pick uses the same numbers as rollDice/shuffleFromBlock, under its own game name, so anyone with the block
// number, the names and the game name gets the same answer. Runs in Node.js 22+ and the browser.

import { rollDice, shuffleFromBlock, checkDice } from './fair-game-helpers.js';

export const KINDS = Object.freeze(['coin', 'dice', 'teams', 'turns']);
export const MAX_PLAYERS = 100;
const MAX_NAME = 40;

/** Player names, one per line: trimmed, no blanks, no repeats (any case), at most 100 of 40 characters. */
export function readPlayers(text) {
  const names = String(text ?? '').split(/\r?\n/).map((n) => n.trim()).filter(Boolean);
  if (names.length < 2) throw new Error('Type at least two names, one per line.');
  if (names.length > MAX_PLAYERS) throw new Error(`At most ${MAX_PLAYERS} names.`);
  const seen = new Set();
  for (const n of names) {
    if ([...n].length > MAX_NAME) throw new Error(`"${n.slice(0, 20)}…" is longer than ${MAX_NAME} characters.`);
    const key = n.toLowerCase();
    if (seen.has(key)) throw new Error(`"${n}" is in the list twice.`);
    seen.add(key);
  }
  return names;
}

/** The game name each kind of pick uses, so a coin flip and a dice roll from the same block differ. */
export const labelFor = (kind, game = 'game night') => `${String(game).trim() || 'game night'} · ${kind}`;

/** Heads or Tails. */
export async function flipCoin(blockId, game) {
  const [r] = await rollDice(blockId, { sides: 2, count: 1, label: labelFor('coin', game) });
  return r === 1 ? 'Heads' : 'Tails';
}

export async function nightDice(blockId, { sides = 6, count = 2, game } = {}) {
  return rollDice(blockId, checkDice({ sides, count, label: labelFor('dice', game) }));
}

/** Teams: a fair order, then dealt one by one (team 1, team 2, ..., team 1, ...), so team sizes differ by at most 1. */
export async function makeTeams(blockId, names, teams, game) {
  const n = Number(teams);
  if (!Number.isSafeInteger(n) || n < 2 || n > names.length) throw new Error(`Make 2 to ${names.length} teams.`);
  const order = await shuffleFromBlock(blockId, names, { label: labelFor('teams', game) });
  const out = Array.from({ length: n }, () => []);
  order.forEach((name, i) => out[i % n].push(name));
  return out;
}

/** Whose turn: everyone in a fair order. */
export async function turnOrder(blockId, names, game) {
  return shuffleFromBlock(blockId, names, { label: labelFor('turns', game) });
}

/** The link that lets everyone at the table see (and check) the same pick. */
export function nightLink(base, { kind, block, game = '', names = [], teams, sides, count, network }) {
  if (!KINDS.includes(kind)) throw new Error('Pick coin, dice, teams or turns.');
  const u = new URL(base);
  u.search = '';
  u.hash = 'game-night';
  u.searchParams.set('night', kind);
  u.searchParams.set('block', String(block));
  if (game) u.searchParams.set('game', game);
  if (kind === 'teams' || kind === 'turns') u.searchParams.set('names', names.join('\n'));
  if (kind === 'teams') u.searchParams.set('teams', String(teams));
  if (kind === 'dice') { u.searchParams.set('sides', String(sides)); u.searchParams.set('count', String(count)); }
  if (network === 'local') u.searchParams.set('network', 'local');
  return u.href;
}
