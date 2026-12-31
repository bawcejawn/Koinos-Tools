// What a round of digging finds. Every number comes from the round's locked list, the pots and one Koinos block, so
// anyone can work a round out again and get the same answer (src/checker.js does).
import { createHash } from 'node:crypto';
import { curveTokens } from './curve.js';

export const ROUND_MS = 30_000; // about 10 Koinos blocks
export const BAG = 8;           // rocks a player can bring to one round
export const FULL_ROCKS = 320;  // rocks at full worth per player per day (20 minutes); after that a tenth
export const SLOW_DAYS = 14;    // finds start at a quarter and grow to normal over the game's first 14 days
export const SLOW_START = 0.25;
const DAY_MS = 86_400_000;
const ROUNDS = DAY_MS / ROUND_MS;
const FULL_PLAYERS = 300;       // players a day needed before a whole day's tokens come out
const CATCHUP = 180 * ROUNDS;   // tokens nobody found come back over about 180 days
const SPLIT = { small: 0.5, gem: 0.2, chest: 0.15, lode: 0.15 };
const MOST = { chest: 3 / 24, lode: 3 }; // a chest or the mother lode pays at most this many days' worth
export const TIERS = [[0.25, 0], [0.45, 1], [0.22, 3], [0.07, 10], [0.01, 50]]; // chance, weight
const EW = TIERS.reduce((s, [p, w]) => s + p * w, 0);
export const GEM_ODDS = 1 / 800;
const NEED = (FULL_PLAYERS * FULL_ROCKS) / ROUNDS;

export const slow = (ms) => Math.min(1, SLOW_START + ((1 - SLOW_START) * ms) / (SLOW_DAYS * DAY_MS));
export const emptyPots = () => ({ small: 0, gem: 0, chest: 0, lode: 0, at: 0 });

// New tokens go into four pots every round, and every find is paid out of its pot, so more than the curve can never
// leave. ms: the round's time since the start. worth: rocks in the round (a tired rock counts a tenth).
function openPots(pots, ms, worth) {
  if (ms < pots.at) throw new Error('rounds go forward only');
  const into = Math.max(0, curveTokens(ms) - curveTokens(pots.at));
  const part = Math.min(1, (ms - pots.at) / ROUND_MS); // a short round pays a part, a long gap pays one round
  const day = curveTokens(ms + DAY_MS) - curveTokens(ms);
  const s = slow(ms);
  const o = worth > 0 && part > 0 ? Math.min(1, worth / (NEED * part)) : 0;
  const per = (k) => ((SPLIT[k] * day * part) / ROUNDS + (pots[k] * part) / CATCHUP) * o * s;
  const p = { crumb: worth ? per('small') / (EW * worth) : 0, gem: worth ? per('gem') / (worth * GEM_ODDS) : 0 };
  for (const k of Object.keys(SPLIT)) pots[k] += SPLIT[k] * into;
  pots.at = ms;
  p.chest = Math.min(pots.chest, day * SPLIT.chest * MOST.chest) * s;
  p.chestOdds = (o * part * 24) / ROUNDS;
  p.lode = Math.min(pots.lode, day * SPLIT.lode * MOST.lode) * s;
  p.lodeOdds = (o * part) / ROUNDS;
  return p;
}

// Pay from a pot, never more than it holds: returns the share (1 = in full) everyone in the round gets.
function pay(pots, k, want) {
  const f = want > pots[k] ? pots[k] / want : 1;
  pots[k] = Math.max(0, pots[k] - want * f);
  return f;
}

export const sha = (...parts) => {
  const h = createHash('sha256');
  for (const p of parts) h.update(p);
  return h.digest();
};
const fair = (b, at) => b.readUIntBE(at, 6) / 2 ** 48; // a fair number from 0 to 1
const units = (tokens) => BigInt(Math.floor(tokens * 1e8));

function rockOf(u, g) {
  let a = 0;
  let weight = TIERS[TIERS.length - 1][1];
  for (const [chance, w] of TIERS) {
    a += chance;
    if (u < a) { weight = w; break; }
  }
  return { weight, gem: g < GEM_ODDS };
}

const isRow = (e) => Array.isArray(e) && e.length === 3 && typeof e[0] === 'string' && /^[1-9A-HJ-NP-Za-km-z]{1,40}$/.test(e[0])
  && Number.isInteger(e[1]) && e[1] >= 1 && e[1] <= BAG && (e[2] === 10 || e[2] === 1);

/** Is it a list at all: whole numbers, every player once and in order, no more rocks than a bag holds? */
export const isRound = (r) => Number.isSafeInteger(r?.n) && r.n > 0 && Number.isSafeInteger(r.ms) && r.ms >= 0 && Array.isArray(r.list)
  && r.list.every((e, i) => isRow(e) && (i === 0 || e[0] > r.list[i - 1][0]));

/** The fingerprint of a round's list, written on the chain before the block that opens it exists. Lists only, so two can't look alike. */
export function listRoot(round) {
  if (!isRound(round)) throw new Error('that is not a round\'s list');
  return createHash('sha256').update(JSON.stringify(['big-dig-list', round.n, round.ms, round.list])).digest('hex');
}

/**
 * Opens a locked list with its block's seed. round: { n, ms, list: [[address, rocks, tenths], ...] }.
 * Changes pots. Returns { got: Map(address -> units), rocks: Map(address -> [[weight, gem, units], ...]), big }.
 */
export function openRound(pots, round, seed) {
  const { list } = round;
  const worth = list.reduce((s, [, rocks, tenths]) => s + (rocks * tenths) / 10, 0);
  const p = openPots(pots, round.ms, worth);
  const rows = [];
  let w = 0;
  let g = 0;
  for (const [who, rocks, tenths] of list) {
    for (let i = 0; i < rocks; i += 1) {
      const h = sha(seed, `rock:${round.n}:${who}:${i}`);
      const k = rockOf(fair(h, 0), fair(h, 6));
      w += (k.weight * tenths) / 10;
      g += (k.gem * tenths) / 10;
      rows.push([who, k, tenths / 10]);
    }
  }
  const smallShare = pay(pots, 'small', w * p.crumb);
  const gemShare = pay(pots, 'gem', g * p.gem);
  const got = new Map();
  const rocks = new Map();
  for (const [who, k, m] of rows) {
    const u = units((k.weight * p.crumb * smallShare + (k.gem ? p.gem * gemShare : 0)) * m);
    got.set(who, (got.get(who) ?? 0n) + u);
    if (!rocks.has(who)) rocks.set(who, []);
    rocks.get(who).push([k.weight, k.gem, u]);
  }
  const big = [];
  for (const kind of ['chest', 'lode']) {
    const h = sha(seed, `${kind}:${round.n}`);
    if (!worth || fair(h, 0) >= p[`${kind}Odds`]) continue;
    let at = fair(h, 6) * worth;
    const [who] = list.find(([, n, tenths]) => (at -= (n * tenths) / 10) < 0) ?? list[list.length - 1];
    pots[kind] = Math.max(0, pots[kind] - p[kind]);
    const u = units(p[kind]);
    got.set(who, (got.get(who) ?? 0n) + u);
    big.push({ kind, who, units: u });
  }
  return { got, rocks, big, crumb: p.crumb, gem: p.gem };
}

/** What 20 minutes of ordinary digging finds at these prices, in tokens: shop prices follow it. */
export const usualDay = (opened) => FULL_ROCKS * (EW * opened.crumb + GEM_ODDS * opened.gem);
