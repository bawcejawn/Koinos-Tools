// Boss raid practice (Play pass, 2026-12-21): the same damage rule as the real raid, against a boss that lives only in
// this browser. No wallet, no chain, nothing sent: two random numbers made here stand in for the two block ids.
// Pure functions; the page keeps the state (STORE_KEY).

import { rollDamage } from './boss-raid.js';

export const STORE_KEY = 'koinos-tools.boss-raid.practice.v1';
export const HITS_A_DAY = 3; // a real raid gives one
export const MAX_HIT = 10_000;
export const LOG_SIZE = 5;
// The address of nobody (25 zero bytes with its checksum): the damage rule needs a wallet, and practice has none.
export const NOBODY = '1111111111111111111114oLvT2';

export const BOSSES = Object.freeze([
  { icon: '🐲', name: 'Mana Muncher', health: 20_000 },
  { icon: '🦑', name: 'Captain Slippage', health: 25_000 },
  { icon: '👹', name: 'The Phisher King', health: 30_000 },
  { icon: '🧟', name: 'Stuck Transaction', health: 35_000 },
  { icon: '🦖', name: 'Rug Rex', health: 40_000 },
  { icon: '🐙', name: 'Drainer Octopus', health: 45_000 },
]);

/** Boss number n (1, 2, ...): they take turns, and each full round makes them tougher. */
export function bossAt(n) {
  const i = (n - 1) % BOSSES.length;
  const lap = Math.floor((n - 1) / BOSSES.length);
  return { ...BOSSES[i], health: BOSSES[i].health * (lap + 1) };
}

export const newPractice = () => ({ v: 1, round: 1, left: bossAt(1).health, day: null, used: 0, best: 0, log: [] });

const whole = (n, max) => Number.isSafeInteger(n) && n >= 0 && n <= max;

/** The saved practice from text (localStorage). Anything broken starts over, never an error. */
export function readPractice(text) {
  let p;
  try { p = JSON.parse(text); } catch { return newPractice(); }
  if (!p || typeof p !== 'object' || p.v !== 1 || !whole(p.round, 1e6) || p.round < 1 || !whole(p.left, bossAt(p.round).health) || p.left < 1
    || !(p.day === null || whole(p.day, 1e6)) || !whole(p.used, HITS_A_DAY) || !whole(p.best, MAX_HIT)
    || !Array.isArray(p.log) || !p.log.every((x) => whole(x, MAX_HIT))) return newPractice();
  return { v: 1, round: p.round, left: p.left, day: p.day, used: p.used, best: p.best, log: p.log.slice(0, LOG_SIZE) };
}

/** Hits left on `day` (UTC day number). */
export const hitsLeft = (p, day) => (p.day === day ? HITS_A_DAY - p.used : HITS_A_DAY);

/**
 * One practice hit. aimId and hitId: 32 random bytes each, as hex (the page makes them with crypto.getRandomValues).
 * Returns { practice, damage, slain }: slain is the boss that fell, or null; the next boss is then already there.
 */
export async function practiceHit(p, day, aimId, hitId) {
  const left = hitsLeft(p, day);
  if (left < 1) throw new Error('No practice hits left today. Come back tomorrow.');
  if (!/^[0-9a-f]{64}$/i.test(aimId) || !/^[0-9a-f]{64}$/i.test(hitId)) throw new TypeError('an id is 64 hex characters');
  const roll = Number(await rollDamage(`${aimId}${hitId}`, NOBODY, day, MAX_HIT));
  const damage = Math.min(roll, p.left);
  const slain = damage === p.left ? bossAt(p.round) : null;
  const round = slain ? p.round + 1 : p.round;
  return {
    practice: {
      v: 1, round, left: slain ? bossAt(round).health : p.left - damage, day, used: HITS_A_DAY - left + 1,
      best: Math.max(p.best, damage), log: [damage, ...p.log].slice(0, LOG_SIZE),
    },
    damage,
    slain,
  };
}

/** The bosses beaten before round `round`, newest last: { icons, more } (the last 12, and how many came before them). */
export function trophies(round) {
  const beaten = round - 1;
  const from = Math.max(1, beaten - 11);
  return { icons: Array.from({ length: Math.max(0, beaten - from + 1) }, (_, i) => bossAt(from + i).icon).join(''), more: Math.max(0, beaten - 12) };
}

/** A line to share: the boss being fought and the best hit. Always says it is practice. */
export function shareLine(p) {
  const boss = bossAt(p.round);
  const beaten = p.round - 1;
  return `Boss raid practice: fighting ${boss.icon} ${boss.name}, best hit ${p.best.toLocaleString('en-US')}${beaten ? `, ${beaten} boss${beaten === 1 ? '' : 'es'} beaten` : ''}\nhttps://koinos-tools.pages.dev/boss-raid/`;
}
