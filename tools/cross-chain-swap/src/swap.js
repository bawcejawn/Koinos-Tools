// A cross-chain swap, step by step, as pure functions (tested on their own). Works in Node.js and the browser.
//
// Two people, the MAKER and the TAKER. The maker gives coins on chain A and wants coins on chain B.
//  1. The maker makes a random 32-byte SECRET (it stays in the maker's browser) and locks the coins on chain A for
//     the taker's chain-A address, with hashlock = SHA-256(secret) and a long deadline (48 hours by default).
//     The maker sends the taker an offer link.
//  2. The taker opens the link. The page reads the maker's lock on chain A and checks it matches the offer. The
//     taker locks the wanted coins on chain B for the maker's chain-B address, with the SAME hashlock and a
//     SHORTER deadline (at least 12 hours before the maker's). The taker sends a reply link back.
//  3. The maker checks the taker's lock and claims it on chain B with the secret. That makes the secret public.
//  4. The taker's page reads the secret from chain B and claims the maker's lock on chain A.
// If anyone stops, nothing is lost: each lock goes back to its sender after its deadline. The taker's deadline is
// earlier, so the taker always has at least 12 hours after the secret is public to claim on chain A.

import { CHAINS } from './chains.js';
import { NATIVE, checkEvmAddress, sameAddress } from './evm.js';

export const MAKER_HOURS = 48;
export const TAKER_HOURS = 24;
export const MARGIN_HOURS = 12; // the taker's deadline is at least this long before the maker's
export const MIN_TAKER_HOURS = 2; // the taker won't lock for less than this
// The maker won't claim a lock that ends in less than this: a claim that lands after the deadline fails but still
// shows the secret (it is in the transaction), and the taker could then claim the maker's coins.
export const CLAIM_SAFETY_MIN = 60;
const HOUR = 3600_000;
const KOINOS_ADDRESS = /^1[1-9A-HJ-NP-Za-km-z]{25,34}$/;
const HEX32 = /^[0-9a-f]{64}$/;
const DIGITS = /^\d{1,78}$/;

const bytesToHex = (b) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
const hexToBytes = (h) => Uint8Array.from(h.match(/../g), (x) => parseInt(x, 16));

export function newSecret() {
  return bytesToHex(globalThis.crypto.getRandomValues(new Uint8Array(32)));
}

export async function hashOf(secretHex) {
  const s = String(secretHex ?? '').toLowerCase().replace(/^0x/, '');
  if (!HEX32.test(s)) throw new Error('The secret must be 64 characters 0-9 and a-f.');
  return bytesToHex(new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', hexToBytes(s))));
}

export async function secretMatches(secretHex, hashlock) {
  try {
    return (await hashOf(secretHex)) === String(hashlock).toLowerCase().replace(/^0x/, '');
  } catch {
    return false;
  }
}

/** An address for a chain, checked (EVM: checksum form). Throws in plain words. */
export function checkAddressFor(chainKey, text, what = 'address') {
  const chain = CHAINS[chainKey];
  if (!chain) throw new Error('Unknown chain.');
  const a = String(text ?? '').trim();
  if (chain.kind === 'koinos') {
    if (!KOINOS_ADDRESS.test(a)) throw new Error(`The ${what} must be a Koinos address (it starts with 1).`);
    return a;
  }
  return checkEvmAddress(a, what);
}

export function checkTokenFor(chainKey, text) {
  const chain = CHAINS[chainKey];
  const t = String(text ?? '').trim();
  if (chain?.kind === 'evm' && (t === '' || /^0x0{40}$/.test(t) || t.toLowerCase() === 'native')) return NATIVE;
  return checkAddressFor(chainKey, t, 'token address');
}

const same = (chainKey, a, b) => (CHAINS[chainKey]?.kind === 'evm' ? sameAddress(a, b) : String(a) === String(b));

// ---------- the offer link ----------

function side(x, what) {
  if (!x || typeof x !== 'object') throw new Error(`The offer has no ${what} side.`);
  const chain = String(x.chain ?? '');
  if (!CHAINS[chain]) throw new Error(`The offer's ${what} chain is not one this page knows.`);
  if (!DIGITS.test(String(x.amount ?? '')) || BigInt(x.amount) === 0n) throw new Error(`The offer's ${what} amount is not a whole number above 0.`);
  return {
    chain,
    contract: checkAddressFor(chain, x.contract, `${what} swap contract`),
    token: checkTokenFor(chain, x.token),
    amount: String(BigInt(x.amount)),
  };
}

/** Checks and normalizes an offer (from a link: untrusted). Throws in plain words. */
export function checkOffer(o) {
  if (!o || typeof o !== 'object' || o.v !== 1) throw new Error('This is not a swap offer this page understands.');
  const give = side(o.give, 'give');
  const want = side(o.want, 'want');
  if (give.chain === want.chain) throw new Error('Both sides are on the same chain: use the escrow for that.');
  const hashlock = String(o.hashlock ?? '').toLowerCase();
  if (!HEX32.test(hashlock)) throw new Error('The offer\'s hashlock is not 64 characters 0-9 and a-f.');
  if (!DIGITS.test(String(o.makerLock ?? '')) || BigInt(o.makerLock) === 0n) throw new Error('The offer has no lock number.');
  const makerDeadline = Number(o.makerDeadline);
  if (!Number.isSafeInteger(makerDeadline) || makerDeadline <= 0) throw new Error('The offer has no deadline.');
  return {
    v: 1,
    give,
    want,
    makerReceive: checkAddressFor(want.chain, o.makerReceive, 'maker\'s receiving address'),
    takerReceive: checkAddressFor(give.chain, o.takerReceive, 'taker\'s receiving address'),
    hashlock,
    makerLock: String(BigInt(o.makerLock)),
    makerDeadline,
  };
}

const b64url = (text) => btoa(String.fromCharCode(...new TextEncoder().encode(text))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64url = (text) => new TextDecoder().decode(Uint8Array.from(atob(String(text).replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0)));

export function encodeOffer(offer) {
  return b64url(JSON.stringify(checkOffer(offer)));
}

export function decodeOffer(text) {
  if (typeof text !== 'string' || text.length > 4000 || !/^[A-Za-z0-9_-]+$/.test(text)) throw new Error('This offer link is broken.');
  let o;
  try {
    o = JSON.parse(unb64url(text));
  } catch {
    throw new Error('This offer link is broken.');
  }
  return checkOffer(o);
}

// ---------- deadlines ----------

export const makerDeadlineFrom = (now, hours = MAKER_HOURS) => now + hours * HOUR;

/** The taker's deadline: 24 hours from now, but at least 12 hours before the maker's. Throws if too little time is left. */
export function takerDeadline(makerDeadline, now) {
  const d = Math.min(now + TAKER_HOURS * HOUR, makerDeadline - MARGIN_HOURS * HOUR);
  if (d < now + MIN_TAKER_HOURS * HOUR) throw new Error('The maker\'s lock ends too soon to swap safely. Ask the maker to refund it after its deadline and make a new offer. Nothing was sent.');
  return d;
}

// ---------- the checks before each step ----------

/**
 * The taker, before locking: the maker's lock on chain A must be exactly what the offer says. lock: as read from
 * the chain now. Returns a list of problems (empty = fine).
 */
export function checkMakerLock(offer, lock, now) {
  const p = [];
  const c = offer.give.chain;
  if (!lock || lock.id === 0n) return ['The maker\'s lock was not found on the chain.'];
  if (lock.state !== 1) p.push(lock.state === 2 ? 'The maker\'s lock was already claimed.' : 'The maker\'s lock was refunded or closed.');
  if (!same(c, lock.receiver, offer.takerReceive)) p.push('The maker\'s lock pays someone else, not your receiving address.');
  if (!same(c, lock.token, offer.give.token)) p.push('The maker locked another token than the offer says.');
  if (String(lock.amount) !== offer.give.amount) p.push('The maker locked another amount than the offer says.');
  if (lock.hashlock !== offer.hashlock) p.push('The maker\'s lock has another hashlock than the offer.');
  if (lock.deadline !== offer.makerDeadline) p.push('The maker\'s lock has another deadline than the offer.');
  if (!p.length) {
    try {
      takerDeadline(lock.deadline, now);
    } catch (e) {
      p.push(e.message.replace(' Nothing was sent.', ''));
    }
  }
  return p;
}

/**
 * The maker, before claiming: the taker's lock on chain B must pay the maker what the offer asks.
 * retry: the maker already tried to claim (the secret may be public now), so any time before the deadline will do.
 */
export function checkTakerLock(offer, lock, now, { retry = false } = {}) {
  const p = [];
  const c = offer.want.chain;
  if (!lock || lock.id === 0n) return ['The taker\'s lock was not found on the chain.'];
  if (lock.state !== 1) p.push(lock.state === 2 ? 'The taker\'s lock was already claimed.' : 'The taker\'s lock was refunded or closed.');
  if (!same(c, lock.receiver, offer.makerReceive)) p.push('The taker\'s lock pays someone else, not your receiving address.');
  if (!same(c, lock.token, offer.want.token)) p.push('The taker locked another token than you asked for.');
  if (String(lock.amount) !== offer.want.amount) p.push('The taker locked another amount than you asked for.');
  if (lock.hashlock !== offer.hashlock) p.push('The taker\'s lock has another hashlock: your secret can\'t open it.');
  if (retry ? lock.deadline <= now : lock.deadline < now + CLAIM_SAFETY_MIN * 60_000) p.push('The taker\'s lock ends too soon to claim safely.');
  return p;
}

/** The taker, before claiming on chain A: the secret must be public (from the claimed lock on B) and match. */
export async function secretFromTakerLock(offer, lock) {
  if (!lock || lock.state !== 2 || !lock.secret) return null;
  return (await secretMatches(lock.secret, offer.hashlock)) ? lock.secret : null;
}

// ---------- what the maker made (kept in the maker's browser) ----------

/**
 * True when a link's offer has exactly the terms the maker made. A reply link comes from the taker, so the
 * maker's page must never trust its amounts, tokens or addresses: it compares them with the stored offer.
 * stored may lack makerLock/makerDeadline (saved before the lock was read back).
 */
export function sameTerms(stored, linked) {
  const a = checkOffer({ makerLock: '1', makerDeadline: 1, ...stored });
  const b = checkOffer(linked);
  const sides = ['give', 'want'].every((k) => a[k].chain === b[k].chain && same(a[k].chain, a[k].contract, b[k].contract)
    && same(a[k].chain, a[k].token, b[k].token) && a[k].amount === b[k].amount);
  return sides && a.hashlock === b.hashlock && same(a.want.chain, a.makerReceive, b.makerReceive) && same(a.give.chain, a.takerReceive, b.takerReceive)
    && (stored.makerLock === undefined || a.makerLock === b.makerLock)
    && (stored.makerDeadline === undefined || a.makerDeadline === b.makerDeadline);
}

/** A token this page knows: the chain's own coin, or one listed for the chain (Circle's test USDC). */
export function knownToken(chainKey, token) {
  const chain = CHAINS[chainKey];
  if (!chain) return false;
  if (chain.kind === 'evm' && sameAddress(token, NATIVE)) return true;
  return Object.values(chain.tokens ?? {}).some((t) => same(chainKey, t, token));
}

export function timeLeft(ms) {
  if (ms <= 0) return 'ended';
  const h = Math.floor(ms / HOUR);
  const m = Math.floor((ms % HOUR) / 60_000);
  return h >= 1 ? `${h} h ${m} min` : `${m} min`;
}
