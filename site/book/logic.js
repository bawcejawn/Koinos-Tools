// The little rules behind the book's "try it" toys. Pure functions (no page, no network), so the
// tests can check each one. These are pretend versions that teach the idea; the real tools do the
// real thing.

export const MANA_MAX = 100;

// Spend (negative) or refill (positive) pretend Mana. Mana never goes below 0 or above the top.
// Returns the new amount, or null when there is not enough Mana for the action.
export function manaAfter(mana, change) {
  const next = mana + change;
  if (next < 0) return null;
  return Math.min(MANA_MAX, next);
}

// Letters people use to make copies of a name look real: zero for O, small L or one for I, and so on.
const LOOK_ALIKE = { 0: 'O', 1: 'I', L: 'I', '|': 'I', 5: 'S', 8: 'B', '$': 'S', VV: 'W' };

// What a name looks like to a person reading fast.
export function skeleton(name) {
  let s = String(name).normalize('NFKC');
  s = s.replace(/VV/g, 'W');
  return [...s].map((c) => {
    if (c === 'l') return 'I';
    const up = c.toUpperCase();
    return LOOK_ALIKE[c] ?? LOOK_ALIKE[up] ?? up;
  }).join('');
}

// True when `name` is not `real` but looks the same at a glance: a copy to stay away from.
export function isLookAlike(name, real) {
  return name !== real && skeleton(name) === skeleton(real);
}

// Escrow: both people put in, then the swap happens. If the deadline comes first, everyone gets
// back what they put in. Actions: 'a' (first person puts in), 'b' (second person puts in), 'timeout'.
export function escrowStep(state, action) {
  const s = { a: false, b: false, done: null, ...state };
  if (s.done) return s;
  if (action === 'a') s.a = true;
  else if (action === 'b') s.b = true;
  else if (action === 'timeout') s.done = 'refunded';
  if (s.a && s.b) s.done = 'swapped';
  return s;
}

// Fair sale: the price of the next token is set by a public rule. It starts at 1 and goes up by 1
// for every token already sold, so everyone can see what the next one costs.
export function fairPrice(sold) {
  if (!Number.isInteger(sold) || sold < 0) throw new Error('sold must be a whole number, 0 or more');
  return 1 + sold;
}

// Multisig: the shared wallet sends only when at least 2 of its 3 keys agreed.
export const MULTISIG_OWNERS = ['Sam', 'Ana', 'Lee'];
export function multisigReady(approvals) {
  const valid = new Set([...approvals].filter((who) => MULTISIG_OWNERS.includes(who)));
  return valid.size >= 2;
}

// Raffle: a block nobody knew yet picks the winner. Take the last 4 characters of the block's id
// as a number, divide by how many people entered, and the remainder is the winner's place in the
// list (0 is the first). Anyone can do the same sum and get the same winner.
export function raffleWinner(blockId, entries) {
  if (!/^[0-9a-f]{4,}$/i.test(blockId)) throw new Error('block id must be hex');
  if (!Array.isArray(entries) || entries.length === 0) throw new Error('nobody entered');
  const number = parseInt(blockId.slice(-4), 16);
  const index = number % entries.length;
  return { number, index, winner: entries[index] };
}

// How many words a line of the story has (the book keeps pages short).
export function wordCount(text) {
  return String(text).trim().split(/\s+/).filter(Boolean).length;
}
