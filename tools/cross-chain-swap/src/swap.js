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
//
// The secret is never kept in the browser's storage: the maker saves a swap backup (a file or a copied code) before
// locking, and loads it again to claim. A claim reveals the secret even when it fails, so the maker claims only
// with CLAIM_SAFETY_HOURS left, and anyone can refund any lock once its deadline passes.

import { CHAINS, chainByKey, lockRulesOf } from './chains.js';
import { NATIVE, checkEvmAddress, sameAddress } from './evm.js';
import { isKoinosAddress } from '../../kit/src/address.js';

export const MAKER_HOURS = 48;
export const TAKER_HOURS = 24;
export const MARGIN_HOURS = 12; // the taker's deadline is at least this long before the maker's
// The maker won't claim a lock that ends in less than this: a claim that lands after the deadline fails but still
// shows the secret (it is in the transaction), and the taker could then claim the maker's coins. 3 hours covers a
// busy chain, a stuck low-fee transaction the wallet has to speed up, and a slow person.
export const CLAIM_SAFETY_HOURS = 3;
export const CLAIM_SAFETY_MIN = CLAIM_SAFETY_HOURS * 60;
// The taker won't lock for less than this, so the maker always has hours to claim safely after the taker locks.
export const MIN_TAKER_HOURS = CLAIM_SAFETY_HOURS + 5;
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
  const chain = chainByKey(chainKey);
  if (!chain) throw new Error('Unknown chain.');
  const a = String(text ?? '').trim();
  if (chain.kind === 'koinos') {
    if (!KOINOS_ADDRESS.test(a)) throw new Error(`The ${what} must be a Koinos address (it starts with 1).`);
    if (!isKoinosAddress(a)) throw new Error(`The ${what} has a typo (its checksum does not match). Copy it again.`);
    return a;
  }
  return checkEvmAddress(a, what);
}

export function checkTokenFor(chainKey, text) {
  const chain = chainByKey(chainKey);
  const t = String(text ?? '').trim();
  if (chain?.kind === 'evm' && (t === '' || /^0x0{40}$/.test(t) || t.toLowerCase() === 'native')) return NATIVE;
  return checkAddressFor(chainKey, t, 'token address');
}

const known = (key) => Boolean(chainByKey(key)); // AB-154: never a proto key such as 'constructor'
const same = (chainKey, a, b) => (known(chainKey) && CHAINS[chainKey].kind === 'evm' ? sameAddress(a, b) : String(a) === String(b));

// ---------- the offer link ----------

function side(x, what) {
  if (!x || typeof x !== 'object') throw new Error(`The offer has no ${what} side.`);
  const chain = String(x.chain ?? '');
  if (!known(chain)) throw new Error(`The offer's ${what} chain is not one this page knows.`);
  if (!DIGITS.test(String(x.amount ?? '')) || BigInt(x.amount) === 0n) throw new Error(`The offer's ${what} amount is not a whole number above 0.`);
  return {
    chain,
    contract: checkAddressFor(chain, x.contract, `${what} swap contract`),
    token: checkTokenFor(chain, x.token),
    amount: String(BigInt(x.amount)),
  };
}

/** Checks and normalizes an offer (from a link: untrusted). Throws in plain words. deployments: for tests only. */
export function checkOffer(o, opts = {}) {
  const { deployments } = lockRulesOf(opts);
  if (!o || typeof o !== 'object' || o.v !== 1) throw new Error('This is not a swap offer this page understands.');
  const give = side(o.give, 'give');
  const want = side(o.want, 'want');
  if (give.chain === want.chain) throw new Error('Both sides are on the same chain: use the escrow for that.');
  const network = CHAINS[give.chain].network;
  if (CHAINS[want.chain].network !== network) throw new Error('One side is on a test network and the other on a mainnet: both must be the same kind.');
  if (network === 'mainnet') {
    for (const [x, what] of [[give, 'give'], [want, 'want']]) {
      const listed = deployments[x.chain];
      if (!listed || !same(x.chain, listed, x.contract)) throw new Error(`The offer's ${what} swap contract is not the one listed for ${CHAINS[x.chain].label}.`);
      if (!knownToken(x.chain, x.token)) throw new Error(`The offer's ${what} token is not one this page allows on mainnet (only each chain's own coin, USDC, and KOIN).`);
    }
  }
  const hashlock = String(o.hashlock ?? '').toLowerCase();
  if (!HEX32.test(hashlock)) throw new Error('The offer\'s hashlock is not 64 characters 0-9 and a-f.');
  if (!DIGITS.test(String(o.makerLock ?? '')) || BigInt(o.makerLock) === 0n) throw new Error('The offer has no lock number.');
  const makerDeadline = Number(o.makerDeadline);
  if (!Number.isSafeInteger(makerDeadline) || makerDeadline <= 0) throw new Error('The offer has no deadline.');
  const makerReceive = checkAddressFor(want.chain, o.makerReceive, 'maker\'s receiving address');
  const takerReceive = checkAddressFor(give.chain, o.takerReceive, 'taker\'s receiving address');
  // both sides on EVM chains: the same address on both would pay the taker's lock to the taker (a pasting mistake)
  if (CHAINS[give.chain].kind === 'evm' && CHAINS[want.chain].kind === 'evm' && sameAddress(makerReceive, takerReceive)) {
    throw new Error('The maker\'s and the taker\'s receiving addresses are the same: each side needs its own.');
  }
  return {
    v: 1,
    give,
    want,
    makerReceive,
    takerReceive,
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

/**
 * The taker's deadline: 24 hours from now, but at least 12 hours before the maker's, and at least MIN_TAKER_HOURS
 * away (so the maker can claim with CLAIM_SAFETY_HOURS to spare). Throws if too little time is left.
 */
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

export const TOO_LATE = `The taker's lock ends in less than ${CLAIM_SAFETY_HOURS} hours: too soon to claim safely.`;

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
  if (retry ? lock.deadline <= now : lock.deadline < now + CLAIM_SAFETY_MIN * 60_000) p.push(TOO_LATE);
  return p;
}

/** The taker, before claiming on chain A: the secret must be public (from the claimed lock on B) and match. */
export async function secretFromTakerLock(offer, lock) {
  if (!lock || lock.state !== 2 || !lock.secret) return null;
  return (await secretMatches(lock.secret, offer.hashlock)) ? lock.secret : null;
}

// ---------- the maker's swap backup (never in the browser's storage) ----------

export const BACKUP_PREFIX = 'koinos-swap-backup-1:';

/**
 * The maker's swap backup: the secret and the terms the maker made, as one line of text to save in a file or copy.
 * It is made BEFORE the coins are locked. Anyone who has it can finish the swap early, so it stays private.
 */
export async function encodeBackup({ secret, offer }) {
  const terms = checkOffer({ makerLock: '1', makerDeadline: 1, ...offer });
  if (!(await secretMatches(secret, terms.hashlock))) throw new Error('The secret does not match the offer.');
  const { makerLock, makerDeadline, ...rest } = offer;
  const keep = { ...rest, ...(makerLock !== undefined ? { makerLock: terms.makerLock } : {}), ...(makerDeadline !== undefined ? { makerDeadline: terms.makerDeadline } : {}) };
  return `${BACKUP_PREFIX}${b64url(JSON.stringify({ v: 1, secret: String(secret).toLowerCase(), offer: keep }))}`;
}

/** Reads a swap backup (pasted, or from its file). Throws in plain words. Returns { secret, offer }. */
export async function decodeBackup(text) {
  const t = String(text ?? '').trim();
  const body = t.startsWith(BACKUP_PREFIX) ? t.slice(BACKUP_PREFIX.length) : '';
  if (!body || body.length > 6000 || !/^[A-Za-z0-9_-]+$/.test(body)) throw new Error('This is not a swap backup (it starts with koinos-swap-backup-1:).');
  let b;
  try {
    b = JSON.parse(unb64url(body));
  } catch {
    throw new Error('This swap backup is broken: check you copied all of it.');
  }
  if (!b || b.v !== 1 || typeof b.secret !== 'string' || !b.offer || typeof b.offer !== 'object') throw new Error('This swap backup is broken: check you copied all of it.');
  checkOffer({ makerLock: '1', makerDeadline: 1, ...b.offer });
  if (!(await secretMatches(b.secret, b.offer.hashlock))) throw new Error('This swap backup is broken: its secret does not match its offer.');
  return { secret: b.secret.toLowerCase(), offer: b.offer };
}

export const backupFileName = (hashlock) => `koinos-swap-backup-${String(hashlock).slice(0, 8)}.txt`;

// ---------- what each person can do now ----------

/**
 * What the page offers now, decided from the chains alone. s: { role: 'maker' (the backup is loaded) | 'taker' |
 * 'viewer', offer, makerLock, takerLock (null: none yet), giveNow, wantNow (each chain's time, ms), claimTried (this
 * page's wallet sent a claim, or the person ticked that one was sent), takerProblems (the taker's checks before
 * locking, from the page), canLock (false: no new lock, the mainnet switch is off), takerLockSent (true or a note:
 * this taker already sent a lock with this hashlock, AB-149) }.
 * Returns { actions: [{ id, label, secondary? }], warnings: [text], next: text }.
 * - Anyone may refund an open lock once its deadline passed (it can only go back to its sender), so there is
 *   always a way back, even for a maker who lost the backup.
 * - The maker claims only with CLAIM_SAFETY_HOURS left, unless the secret may already be public: a claim was tried,
 *   or the maker's own lock was claimed (then the maker must claim at once, whatever time is left).
 * - A claimed lock whose payment waits (a frozen or paused token) gets "Retry the payment".
 */
/**
 * The maker's secret may already be public: a claim was sent, or a lock with THIS hashlock was claimed (the contract
 * checked SHA-256(secret) = hashlock at the claim, so the secret is on that chain). A link can point at any lock
 * number, so the hashlock must match: another claimed lock proves nothing.
 */
export const secretMayBePublic = (s) => s.claimTried === true
  || (s.makerLock?.state === 2 && String(s.makerLock.hashlock).toLowerCase() === String(s.offer?.hashlock).toLowerCase()
    // the maker's page knows the secret: a node that only SAYS the lock was claimed can't show it (review of AB-148)
    && (!s.secret || String(s.makerLock.secret ?? '').toLowerCase().replace(/^0x/, '') === String(s.secret).toLowerCase().replace(/^0x/, '')));

export function planActions(s) {
  const actions = [];
  const warnings = [];
  const { offer, makerLock: m, takerLock: t } = s;
  const makerOpen = m?.state === 1;
  const takerOpen = t?.state === 1;
  const add = (id, label, secondary = false) => actions.push({ id, label, ...(secondary ? { secondary: true } : {}) });
  if (s.role === 'taker' && !t && makerOpen) {
    // AB-149: this taker's lock for this hashlock was sent before (the page found it on the chain, or kept a note
    // when it sent one): never offer a second lock, the maker could claim both with one secret
    if (s.takerLockSent) warnings.push(`You already sent your lock for this offer${typeof s.takerLockSent === 'string' ? ` (${s.takerLockSent})` : ''}. Don't lock again: wait a minute and open the link again to see it, then send the reply link to the maker.`);
    else if (s.canLock === false) warnings.push('Mainnet swaps are switched off for now: no new lock can be made. Claims and refunds still work.');
    else if (s.takerProblems?.length) warnings.push(`Don't lock: ${s.takerProblems.join(' ')}`);
    else add('take', 'Lock my side');
  }
  if (s.role === 'maker' && takerOpen) {
    const secretPublic = secretMayBePublic(s);
    const p = checkTakerLock(offer, t, s.wantNow, { retry: secretPublic });
    if (m?.state === 2 && secretPublic && !s.claimTried && !p.length) warnings.push('Your own lock was already claimed, so your secret is public: claim now.');
    if (!p.length) add('claim-want', 'Claim');
    else if (p.length === 1 && p[0] === TOO_LATE) {
      warnings.push(`Don't claim: ${TOO_LATE} A claim that arrives late still shows your secret, and the taker could take both sides. `
        + `Wait instead: your own lock comes back to you after its deadline (${timeLeft(m.deadline - s.giveNow)}), and theirs goes back to them.`);
    } else warnings.push(`Don't claim: ${p.join(' ')}`);
  }
  if (t?.state === 2 && makerOpen && s.giveNow < m.deadline && s.role !== 'maker') add('claim-give', s.role === 'taker' ? 'Claim' : 'Claim for the taker');
  if (t?.state === 2 && makerOpen && s.role === 'taker' && m.deadline - s.giveNow < 2 * HOUR) warnings.push('Claim now: the maker\'s lock ends soon.');
  for (const [lock, id, now, whose] of [[t, 'want', s.wantNow, 'taker'], [m, 'give', s.giveNow, 'maker']]) {
    if (lock?.payout === 2) add(`payout-${id}`, `Retry the ${whose}'s waiting payment`);
  }
  const refundable = (lock, now) => lock?.state === 1 && now >= lock.deadline;
  if (refundable(t, s.wantNow) && s.role !== 'maker') add('refund-want', s.role === 'taker' ? 'Refund my lock' : 'Refund the taker\'s lock', true);
  if (refundable(m, s.giveNow) && s.role !== 'taker') add('refund-give', s.role === 'maker' ? 'Refund my lock' : 'Refund the maker\'s lock', true);

  let next = 'Nothing to do right now.';
  if (m?.state === 2 && t?.state === 2) next = 'The swap is complete: both sides were claimed.';
  else if (!t && makerOpen && s.role === 'maker') next = 'Waiting for the taker to lock and send you the reply link. Open it above.';
  else if (!t && makerOpen && s.role === 'viewer') next = 'Waiting for the taker. If this is your offer, load your swap backup above to claim later.';
  else if (takerOpen && s.role === 'taker') next = 'Waiting for the maker to claim. Then open this link again and press Claim.';
  else if (takerOpen && s.role === 'viewer') next = 'If you made this offer, load your swap backup above to claim. Without it, wait: both locks go back to their senders after their deadlines.';
  for (const [lock, now] of [[m, s.giveNow], [t, s.wantNow]]) {
    if (lock?.state === 1 && now < lock.deadline && !actions.some((a) => a.id.startsWith('claim') || a.id === 'take') && warnings.length) {
      next = `Refunds open when each lock's deadline passes (maker: ${timeLeft(m.deadline - s.giveNow)}${t ? `, taker: ${timeLeft(t.deadline - s.wantNow)}` : ''}).`;
    }
  }
  return { actions, warnings, next };
}

// ---------- comparing a link with the maker's backup ----------

/**
 * True when a link's offer has exactly the terms the maker made (from the swap backup). A reply link comes from the taker, so the
 * maker's page must never trust its amounts, tokens or addresses: it compares them with the stored offer.
 * stored may lack makerLock/makerDeadline (the backup is made before the lock).
 */
export function sameTerms(stored, linked, opts) {
  const a = checkOffer({ makerLock: '1', makerDeadline: 1, ...stored }, opts);
  const b = checkOffer(linked, opts);
  const sides = ['give', 'want'].every((k) => a[k].chain === b[k].chain && same(a[k].chain, a[k].contract, b[k].contract)
    && same(a[k].chain, a[k].token, b[k].token) && a[k].amount === b[k].amount);
  return sides && a.hashlock === b.hashlock && same(a.want.chain, a.makerReceive, b.makerReceive) && same(a.give.chain, a.takerReceive, b.takerReceive)
    && (stored.makerLock === undefined || a.makerLock === b.makerLock)
    && (stored.makerDeadline === undefined || a.makerDeadline === b.makerDeadline);
}

/** A token this page knows: the chain's own coin, or one listed for the chain (Circle's test USDC). */
export function knownToken(chainKey, token) {
  const chain = chainByKey(chainKey);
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
