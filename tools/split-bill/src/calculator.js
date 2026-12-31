// Split the bill, plain calculator (roadmap item 166, an upgrade of Split the bill): the same fair sums for any
// money, with no wallet and no link. Amounts are worked out in cents (2 decimals) with whole numbers, so shares
// always add up to the total exactly. Runs in Node.js 22+ and the browser. No network.

import { readPeople, shareAmounts, splitEvenly, LIMITS } from './split.js';

const CENTS = 2;

/** Cents as money text with two decimals: 1234567n -> '12,345.67'. */
export function money(cents) {
  const v = BigInt(cents);
  return `${(v / 100n).toLocaleString('en-US')}.${String(v % 100n).padStart(2, '0')}`;
}
export const MAX_TIP = 100; // percent

/** "4" (just a count) becomes Person 1 to Person 4; anything else is read like the bill's list of people. */
export function peopleFrom(text) {
  const t = String(text ?? '').trim();
  if (/^\d{1,3}$/.test(t)) {
    const n = Number(t);
    if (n < 1 || n > LIMITS.people) throw new Error(`Split between 1 and ${LIMITS.people} people.`);
    return Array.from({ length: n }, (_, i) => ({ who: `Person ${i + 1}`, amount: null }));
  }
  return readPeople(t);
}

/** Tip in percent: '', 0 to 100, up to 2 decimals. Returns hundredths of a percent (BigInt). */
export function tipBasisPoints(text) {
  const t = String(text ?? '').trim().replace(/%$/, '').trim();
  if (!t) return 0n;
  if (!/^\d{1,3}(\.\d{1,2})?$/.test(t) || Number(t) > MAX_TIP) throw new Error(`Tip: a number from 0 to ${MAX_TIP}, like 15.`);
  const [whole, frac = ''] = t.split('.');
  return BigInt(whole) * 100n + BigInt(frac.padEnd(2, '0'));
}

/**
 * The plain split: { subtotal, tip, total, shares: [{ who, amount }] } as text with 2 decimals.
 * People with an amount after their name ("Ana: 50") pay that part of the bill before the tip; the rest is split
 * evenly. The tip is shared in the same proportions. Leftover cents go one at a time to the first people, so the
 * shares always add up to the total exactly.
 */
export function splitPlain({ total, tip = '', people }) {
  const list = peopleFrom(people);
  const { shares, total: subtotal } = shareAmounts(list, total, CENTS);
  if (subtotal <= 0n) throw new Error('Type a total above zero.');
  const bp = tipBasisPoints(tip);
  const tipCents = (subtotal * bp + 5000n) / 10000n; // rounded to the nearest cent
  // People with their own amount pay it plus the same tip rate (rounded down to the cent); everyone else splits
  // what is left evenly, leftover cents to the first of them, so the shares add up to the total exactly.
  const grand = subtotal + tipCents;
  const parts = list.map((p, i) => (p.amount === null ? null : (shares[i] * grand) / subtotal));
  const fixedSum = parts.reduce((a, b) => a + (b ?? 0n), 0n);
  const open = parts.filter((v) => v === null).length;
  if (open > 0) {
    const even = splitEvenly(grand - fixedSum, open);
    let k = 0;
    for (let i = 0; i < parts.length; i += 1) if (parts[i] === null) parts[i] = even[k++];
  } else {
    let left = grand - fixedSum;
    for (let i = 0; left > 0n; i = (i + 1) % parts.length) { parts[i] += 1n; left -= 1n; }
  }
  return {
    subtotal: money(subtotal),
    tip: money(tipCents),
    total: money(subtotal + tipCents),
    shares: list.map((p, i) => ({ who: p.who, amount: money(parts[i]) })),
  };
}

/**
 * Dollar shares as KOIN at a price: { total, shares: [{ who, amount }] } as plain text with 2 decimals.
 * price: dollars for one KOIN. Every share is rounded to the nearest 0.01 KOIN, and the total is their sum.
 */
export function sharesInKoin(split, price) {
  const scaled = Number.isFinite(price) && price > 0 ? BigInt(Math.round(price * 1e12)) : 0n;
  if (scaled <= 0n) throw new Error('The KOIN price could not be read right now. Try again in a minute, or type the KOIN amounts yourself.');
  let total = 0n;
  const plain = (v) => money(v).replace(/,/g, '');
  const shares = split.shares.map((s) => {
    const cents = BigInt(s.amount.replace(/[,.]/g, ''));
    const koin = (cents * 10n ** 12n + scaled / 2n) / scaled;
    const amount = koin > 0n || cents === 0n ? koin : 1n;
    total += amount;
    return { who: s.who, amount: plain(amount) };
  });
  return { total: plain(total), shares };
}

/** The dollars for 1 KOIN that people agreed on, from text ("0.015" or "$0.015"). Throws in plain words. */
export function typedPrice(text) {
  const t = String(text ?? '').trim().replace(/^\$\s*/, '');
  // "0,015" is 0.015 in much of the world and could be read as 15: never guessed.
  if (t.includes(',')) throw new Error('Use a dot in the KOIN price, not a comma, like 1.5.');
  const n = /^(\d{1,6}(\.\d{1,10})?|\.\d{1,10})$/.test(t) ? Number(t) : 0;
  if (!(n > 0)) throw new Error('Type the dollars for 1 KOIN as a number above zero. Agree on it with the people paying.');
  return n;
}

/** A price in plain digits, exactly: 0.0000001, never 1e-7. */
const exact = (n) => n.toFixed(10).replace(/\.?0+$/, '');

/** A typed price said the other way round, so an upside-down one is easy to see: "So $1 is about 66.67 KOIN." */
export function priceBothWays(price) {
  const hundredths = Math.round(100 / price);
  return `So $1 is ${hundredths > 0 ? `about ${money(BigInt(hundredths))}` : 'under 0.01'} KOIN.`;
}

/**
 * What the page says after dollars were changed into KOIN. thin: so little money in the pools that one swap moves the
 * price. typed: the price is the one the person typed, not one we read.
 */
export function koinPriceLine(split, koin, price, { thin = false, typed = false } = {}) {
  const check = thin ? ' Check this price first: little money is in the pools right now, so one swap can move it.' : '';
  return `$${split.total} is about ${koin.total} KOIN at $${typed ? exact(price) : Number(price.toPrecision(3))} per KOIN, ${typed ? 'the price you typed' : 'right now'}. The shares are filled in below: add who gets paid back, then press Split it.${check}`;
}
