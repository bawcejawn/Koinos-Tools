// Mana budget (item 110): one call an app makes to tell a player how many actions their Mana allows now, and when
// more come. Runs in Node.js 22+ and the browser. READ ONLY: it reads the KOIN balance and the Mana through the
// starter kit's read-only client (tools/kit/src/chain-read.js) and does the math with the Mana calculator's rules
// (tools/mana-calculator/src/mana.js): Mana = up to your KOIN, used Mana comes back evenly over 5 days.
//
//   import { createReader } from './tools/kit/src/chain-read.js';
//   import { manaBudget, budgetText } from './tools/mana-budget/src/mana-budget.js';
//   const b = await manaBudget(createReader(), player, { cost: 3_000_000n }); // 0.03 Mana a move
//   show(budgetText(b, { action: 'move' }));  // "You can make 41 more moves now. 1 more every 3 min."

import { addressBytes } from '../../kit/src/chain-read.js';
import { gauge, manaAfter, timesNow, timesPerDay, koinFor, formatAmount, formatWait, RC_PER_MANA, REGEN_MS } from '../../mana-calculator/src/mana.js';

export { formatWait };
// A cost must be more than 0 and below 1,000 Mana (no game action costs that much: a typo guard).
const MAX_COST = 1_000n * RC_PER_MANA;

function checkCost(cost) {
  let c;
  try {
    c = typeof cost === 'bigint' ? cost : BigInt(cost);
  } catch {
    throw new TypeError('cost must be a whole number of rc (100,000,000 rc = 1 Mana)');
  }
  if (c <= 0n || c > MAX_COST) throw new RangeError('cost must be more than 0 and at most 1,000 Mana');
  return c;
}

/**
 * The budget from numbers you already have (no reads): koin = KOIN balance, mana = Mana now, both in rc
 * (1 KOIN = 100,000,000), cost = rc one action uses. Returns:
 *   { left, perDay, nextInMs, fullInMs, max, now, cost, enough }
 * left: actions now (a Number); perDay: actions a day for ever from the refill alone; nextInMs: wait for the next
 * action (0 when one is free now, null when one action costs more than the account's most Mana); fullInMs: until full.
 */
export function budgetFrom({ koin, mana, reserved = 0n }, cost) {
  const c = checkCost(cost);
  const g = gauge({ koin, mana, reserved });
  const left = Number(timesNow(g.available, c));
  let nextInMs = 0;
  if (left === 0) {
    if (c > g.max) nextInMs = null;
    else {
      // Smallest wait after which the free Mana covers one action (refill is linear, so solve directly).
      const short = c - g.available;
      nextInMs = Number((short * REGEN_MS + g.max - 1n) / g.max);
    }
  }
  return {
    left,
    perDay: g.max === 0n ? 0 : Number(timesPerDay(g.max, c)),
    nextInMs,
    fullInMs: g.msToFull,
    max: g.max,
    now: g.now,
    cost: c,
    enough: left > 0,
  };
}

/** Reads the player's KOIN and Mana and works out the budget. reader: createReader(...) from the kit. */
export async function manaBudget(reader, address, { cost } = {}) {
  checkCost(cost);
  await addressBytes(address); // a plain-words error for a typo, before any request
  if (!reader.koin) throw new Error('This network has no KOIN contract set: pass koin to createReader.');
  const [koin, mana] = await Promise.all([reader.balanceOf(reader.koin, address), reader.accountRc(address)]);
  return { address: String(address).trim(), ...budgetFrom({ koin, mana }, cost) };
}

/** How long one more action takes to come back at the steady refill rate (ms), or null with no KOIN. */
export function refillEveryMs(budget) {
  if (budget.max === 0n) return null;
  return Number((budget.cost * REGEN_MS + budget.max - 1n) / budget.max);
}

/** Mana after waiting, for a progress bar: { now, max } in rc after `ms`. */
export const budgetAfter = (budget, ms) => ({ now: manaAfter({ now: budget.now, max: budget.max }, ms), max: budget.max });

/** KOIN (rc) a player needs to do `count` actions a day for ever. */
export const koinForDaily = (cost, count) => koinFor(checkCost(cost), count);

const plural = (n, word) => `${n.toLocaleString('en-US')} ${word}${n === 1 ? '' : 's'}`;

/** The plain sentence a game shows its player. action: one word, like 'move' or 'play'. */
export function budgetText(budget, { action = 'action' } = {}) {
  const word = String(action).replace(/[^a-z -]/gi, '').slice(0, 20) || 'action';
  if (budget.max === 0n) return `You need some KOIN in this wallet for Mana before you can ${word}.`;
  if (budget.nextInMs === null) {
    return `One ${word} needs ${formatAmount(budget.cost, { digits: 4 })} Mana, more than this wallet can ever hold. Add KOIN to play.`;
  }
  const every = refillEveryMs(budget);
  const rate = every <= 60_000 ? `1 more about every minute` : `1 more every ${formatWait(every)}`;
  if (budget.left > 0) return `You can make ${plural(budget.left, word)} now. ${rate}.`;
  return `Out of Mana for now. Your next ${word} is ready in ${formatWait(budget.nextInMs)}.`;
}
