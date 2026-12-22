// Egg hunt practice: three eggs hidden in a meadow of twelve spots that lives only in this browser, so anyone can try
// the hunt with no wallet. Nothing is read from a node, signed, sent or won. Pure functions; the page keeps the state.

import { seeded } from '../../spot-the-fake/src/spot-the-fake.js';

export const COLS = 4;
export const ROWS = 3;
export const EGGS = 3;
export const PLANTS = Object.freeze(['🌿', '🌷', '🌻', '🍄', '🌳', '🪨']);

/** A meadow from a seed: { spots: [plant], eggs: [spot numbers], looked: [spot numbers] }. The same seed, the same meadow. */
export function newMeadow(seed) {
  if (!Number.isSafeInteger(seed) || seed < 0) throw new TypeError('a seed is a whole number');
  const random = seeded(seed);
  const spots = Array.from({ length: COLS * ROWS }, () => PLANTS[Math.floor(random() * PLANTS.length)]);
  const eggs = new Set();
  while (eggs.size < EGGS) eggs.add(Math.floor(random() * spots.length));
  return { spots, eggs: [...eggs].sort((a, b) => a - b), looked: [] };
}

/** Steps between two spots, sideways steps included. */
export const stepsApart = (a, b) => Math.max(Math.abs((a % COLS) - (b % COLS)), Math.abs(Math.floor(a / COLS) - Math.floor(b / COLS)));

export const eggsLeft = (m) => m.eggs.filter((e) => !m.looked.includes(e)).length;

/** Looks under one spot. Returns { meadow, egg, done, says }: says is "warm" or "cold" about the nearest egg left. */
export function lookUnder(m, spot) {
  if (!Number.isInteger(spot) || spot < 0 || spot >= m.spots.length) throw new RangeError('no such spot');
  if (m.looked.includes(spot) || !eggsLeft(m)) return { meadow: m, egg: false, done: !eggsLeft(m), says: 'You looked there already.' };
  const meadow = { ...m, looked: [...m.looked, spot] };
  const left = eggsLeft(meadow);
  const egg = m.eggs.includes(spot);
  const looks = meadow.looked.length;
  if (egg) {
    return { meadow, egg, done: left === 0, says: left ? `An egg! ${left} more to find.` : `All ${EGGS} found in ${looks} looks. ${looks <= 5 ? 'Eagle eyes!' : looks <= 8 ? 'Well hunted!' : 'Every egg counts!'}` };
  }
  const near = Math.min(...m.eggs.filter((e) => !m.looked.includes(e)).map((e) => stepsApart(e, spot)));
  return { meadow, egg, done: false, says: near === 1 ? '🔥 Warm! An egg is right next to this one.' : near === 2 ? '🌤️ Getting closer: two steps away.' : '❄️ Cold. Try the other side.' };
}
