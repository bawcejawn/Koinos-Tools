// Bracket maker (roadmap item 165, a mode of the raffle). Knockout brackets for sports, games and office pools,
// seeded fairly from Koinos blocks. No wallet, nothing sent anywhere.
//
//   1. The organizer types the players and locks them: fingerprint = SHA-256("koinos-bracket v1\n" + the sorted
//      names, one per line) and a start block about 3 minutes ahead. They post both before that block exists.
//   2. Once the 5 blocks from the start block are irreversible, the seeding is a shuffle of the players with the
//      raffle's unbiased number stream (WinFairly v1 stream, see draw.js), seeded from the fingerprint and those
//      block ids: seed 1 is the first name, and so on. Nobody can pick who meets whom.
//   3. Players go into the usual knockout layout (1 v 16, 8 v 9, ...), so when the count is not a power of two the
//      top seeds get the byes. Winners are ticked by hand; the share link carries the players, the start block and
//      the winners so far, after # (never sent to a server).

import { canonicalize, checkBlockIds, checkIds, pickIndex, sha256 } from './draw.js';

export const BRACKET_SPEC = 'koinos-bracket v1';
export const MIN_PLAYERS = 2;
export const MAX_PLAYERS = 128;
export const MAX_NAME = 60;
export const START_DELAY = 60;
export const BYE = null;

const utf8 = (s) => new TextEncoder().encode(s);
const hex = (bytes) => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');

/** Players from a text box: one per line, trimmed. Refuses too few, too many, repeats and hidden characters. */
export function readPlayers(text) {
  const names = String(text ?? '').split(/\r?\n/).map((s) => s.trim().replace(/\s+/g, ' ')).filter(Boolean);
  if (names.length < MIN_PLAYERS) throw new Error(`A bracket needs at least ${MIN_PLAYERS} players.`);
  if (names.length > MAX_PLAYERS) throw new Error(`At most ${MAX_PLAYERS} players in one bracket.`);
  const seen = new Set();
  for (const n of names) {
    if (n.length > MAX_NAME) throw new Error(`A name is longer than ${MAX_NAME} characters: shorten it.`);
    // eslint-disable-next-line no-control-regex
    if (/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/.test(n)) throw new Error('A name has a hidden or control character in it.');
    if (seen.has(n.toLowerCase())) throw new Error(`"${n}" is on the list twice.`);
    seen.add(n.toLowerCase());
  }
  return checkIds(names);
}

/** The fingerprint the organizer posts before the start block. */
export async function lockBracket(players) {
  const canonical = canonicalize(readPlayers(players.join('\n')));
  return { canonical, fingerprint: hex(await sha256(utf8(`${BRACKET_SPEC}\n${canonical}`))) };
}

export function bracketStart(headHeight) {
  const h = Number(headHeight);
  if (!Number.isSafeInteger(h) || h < 0) throw new Error('Bad block height.');
  return h + START_DELAY;
}

/** The seeding: every player in seed order (seed 1 first), from the 5 deciding block ids. */
export async function seedPlayers(players, blockIds) {
  const { canonical, fingerprint } = await lockBracket(players);
  checkBlockIds(blockIds);
  const seed = await sha256(utf8(`${BRACKET_SPEC}\nfingerprint:${fingerprint}\nblock_ids:\n${blockIds.join('\n')}\n`));
  const left = canonical.slice(0, -1).split('\n');
  const order = [];
  let counter = 0;
  while (left.length) {
    const { index, next } = await pickIndex(seed, left.length, counter);
    counter = next;
    order.push(left.splice(index, 1)[0]);
  }
  return { fingerprint, seeds: order };
}

/** The usual knockout order of seed numbers for a bracket of `size` (a power of two): 1, size, ..., 2. */
export function slotOrder(size) {
  if (!Number.isInteger(size) || size < 2 || (size & (size - 1)) !== 0) throw new Error('Bad bracket size.');
  let order = [1, 2];
  while (order.length < size) {
    const n = order.length * 2 + 1;
    order = order.flatMap((s) => [s, n - s]);
  }
  return order;
}

/** Bracket size: the next power of two at or above the number of players. */
const sizeFor = (count) => 2 ** Math.ceil(Math.log2(Math.max(2, count)));

// Walks the bracket. Byes only happen in round 1 (the usual seeding gives them to the top seeds, never two byes
// in one match); in later rounds null means "not known yet". strict: a winner that is not in its match throws
// (a damaged link); otherwise it is dropped (a result that a changed earlier tick made impossible).
function walk(seeds, winners, strict) {
  if (!Array.isArray(seeds) || seeds.length < MIN_PLAYERS) throw new Error('A bracket needs at least 2 players.');
  let players = slotOrder(sizeFor(seeds.length)).map((s) => seeds[s - 1] ?? BYE);
  const rounds = [];
  let w = 0;
  while (players.length > 1) {
    const first = rounds.length === 0;
    const round = [];
    const next = [];
    for (let i = 0; i < players.length; i += 2) {
      const a = players[i];
      const b = players[i + 1];
      const bye = first && (a === BYE || b === BYE);
      let winner = null;
      if (bye) winner = a === BYE ? b : a;
      else if (a !== null && b !== null) {
        const picked = winners[w] ?? null;
        if (picked === a || picked === b) winner = picked;
        else if (picked !== null && strict) throw new Error('A winner in this link is not in that match.');
      }
      round.push({ a, b, winner, bye });
      next.push(winner);
      w += 1;
    }
    rounds.push(round);
    players = next;
  }
  return { rounds, champion: players[0] ?? null };
}

/**
 * The rounds of a bracket. seeds: players in seed order. winners: the names ticked so far (a flat list in match
 * order: round 1's matches, then round 2's, ...; null for a match not played yet or a bye).
 * Returns { rounds: [[{ a, b, winner, bye }]], champion }. A bye (b === null in round 1) sends a through by itself.
 */
export const buildRounds = (seeds, winners = []) => walk(seeds, winners, true);

/** The flat list of winners to keep in a link (one per match, in match order; null for byes). */
export const winnersOf = (rounds) => rounds.flat().map((m) => (m.bye ? null : m.winner));

/**
 * Ticks a winner (or takes the tick back with winner = null). Later results that depended on the old result are
 * cleared, so the bracket never shows a player who did not get there.
 */
export function setWinner(seeds, winners, roundIndex, matchIndex, winner) {
  const { rounds } = buildRounds(seeds, winners);
  const match = rounds[roundIndex]?.[matchIndex];
  if (!match) throw new Error('No such match.');
  if (match.bye) throw new Error('This is a bye: nobody plays it.');
  if (match.a === null || match.b === null) throw new Error('This match is not ready yet.');
  if (winner !== null && winner !== match.a && winner !== match.b) throw new Error('That player is not in this match.');
  match.winner = winner;
  // One pass is enough: walk() goes round by round, so a dropped result clears everything that came from it.
  return winnersOf(walk(seeds, winnersOf(rounds), false).rounds);
}

// ---------- links ----------

function b64url(text) {
  let bin = '';
  for (const b of utf8(text)) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function unb64url(s) {
  if (!/^[A-Za-z0-9_-]{1,30000}$/.test(s)) throw new Error('damaged');
  const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/'));
  return new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
}

/** The share link: players, start block and winners so far, after #. */
export function bracketLink(pageUrl, { players, start, winners = [] }) {
  const s = Number(start);
  if (!Number.isSafeInteger(s) || s < 1) throw new Error('Bad start block.');
  const body = JSON.stringify({ v: 1, players: readPlayers(players.join('\n')), start: s, w: winners });
  return `${String(pageUrl).split('#')[0].split('?')[0]}?bracket=1#bracket=${b64url(body)}`;
}

/** Reads a share link's # part. Returns null when it holds no bracket. */
export function readBracketHash(hash) {
  const m = /(?:^#|&)bracket=([^&]*)/.exec(String(hash ?? ''));
  if (!m) return null;
  let data;
  try {
    data = JSON.parse(unb64url(m[1]));
  } catch {
    throw new Error('This bracket link is damaged. Ask for it again.');
  }
  if (!data || data.v !== 1) throw new Error('This bracket link is from a newer version of this page.');
  if (!Array.isArray(data.players) || !Array.isArray(data.w ?? [])) throw new Error('This bracket link is damaged.');
  const players = readPlayers(data.players.join('\n'));
  const start = Number(data.start);
  if (!Number.isSafeInteger(start) || start < 1) throw new Error('This bracket link is damaged.');
  const winners = (data.w ?? []).map((x) => (x === null ? null : String(x)));
  if (winners.length > 2 * MAX_PLAYERS) throw new Error('This bracket link is damaged.');
  return { players, start, winners };
}

export function lockMessage({ fingerprint, start, count }) {
  return [
    `Bracket for ${count} players, seeded fairly from Koinos blocks.`,
    `Fingerprint: ${fingerprint}`,
    `Start block: ${start}`,
    'Nobody can pick who meets whom: the seeding comes from blocks that do not exist yet.',
    'Posted after that block already exists? Then ask for a new draw.',
  ].join('\n');
}
