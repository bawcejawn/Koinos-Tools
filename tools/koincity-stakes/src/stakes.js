// KoinCity stakes viewer: what one Koinos address has in KoinCity's staking pools and token locks,
// read from the chain itself, with reward tokens that are not on the verified token list flagged.
//
//  - Stakes: KoinCity's staking contract lists every pool with this address's part in it
//    (getStakes, newest pool first). We keep the pools where the address has tokens staked,
//    rewards waiting, or has claimed before.
//  - Locks: KoinCity's token lock contract lists the locks of an address (getMyTokenLocks). It lists a
//    lock under its receiver AND under its token, so we keep only locks whose receiver is this address.
//  - Reward tokens: checked against this site's verified token list (look-alikes in red).
//
// READ ONLY. Nothing here signs or sends anything, and no key is ever used or asked for. Only
// chain.get_chain_id and chain.read_contract are called (the wallet scanner's read-only rpc).
//
// The message layouts below were read from the two contracts' own ABIs on mainnet (2026-12-06) and
// written here by hand: this file never builds a decoder from an ABI the chain hands back. No koilib,
// no dependencies: runs in Node 22+ and in the browser. Everything read from the chain (titles, names,
// symbols) is data: pages show it with textContent only.

import { encodeMessage, argsBase64, rpc, readChainId, MAINNET_CHAIN_ID, formatAmount } from '../../wallet-scanner/src/scanner.js';
import { addressBytes, base58Encode, base64ToBytes, decodeFields } from '../../upgrade-transparency/src/upgrades.js';
import { checkToken, validateList } from '../../token-list/src/token-list.js';
import { plainText } from '../../kit/src/text.js';

export { MAINNET_CHAIN_ID, formatAmount, readChainId };

// KoinCity's contracts on Koinos mainnet (read from the chain, 2026-12-06).
export const MAINNET = Object.freeze({
  staking: '1JpcbhG3PtPyDS8yumjoBC4EPHnN9tQVwQ',
  locks: '1FT1D2jLKeeEFcfG5Zo7WKfYNHH9MMeK5N',
});

// KOIN's earlier contract address. Many KoinCity pools name KOIN by it. On mainnet it no longer answers
// balance_of ("user code cannot access system space", checked 2026-12-06), while the staking contract
// itself holds real KOIN (19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK). The token list calls it a look-alike, which
// is right for wallets, but here it is KoinCity's own name for KOIN, so we say that instead.
export const OLD_KOIN = '15DJN4a8SgrbGhhGksSBASiSYjGnMU8dGL';

// Entry points (from the contracts' ABIs on mainnet).
export const ENTRY = Object.freeze({
  getTotalStakes: 0x79410ec4, // () -> { value uint32 = 1 }
  getStakes: 0x889f1a80, // { start uint32 = 1, limit uint32 = 2, user address = 3 } -> stake_info_list
  getMyTokenLocksCount: 0x12b328fe, // { value address = 1 } -> { value uint32 = 1 }
  getMyTokenLocks: 0xbb7998de, // { address = 1, start uint32 = 2, limit int32 = 3, direction = 4 } -> list_locks
});

export const LIMITS = Object.freeze({
  stakePage: 8, // pools per getStakes call (a page of 48 runs out of compute on mainnet)
  maxPools: 500, // pools looked at, at most
  lockPage: 10,
  maxLocks: 300,
});

const KOINOS_ADDRESS = /^1[1-9A-HJ-NP-Za-km-z]{25,34}$/;
const U64 = 2n ** 64n - 1n;

/** Checks a typed address. Returns it, or throws a plain message. */
export async function checkAddress(text) {
  const a = String(text ?? '').trim();
  if (!a) throw new Error('Paste a wallet address (it starts with 1).');
  try {
    await addressBytes(a);
  } catch {
    throw new Error(`"${a.slice(0, 40)}" is not a valid Koinos address (check for a typo).`);
  }
  return a;
}

// ---- decoding (by hand, from the field numbers above) ----

const one = (fields, n) => {
  const v = fields[n];
  return v === undefined ? undefined : v[v.length - 1];
};
function num(fields, n) {
  const v = one(fields, n);
  if (v === undefined) return 0n;
  if (typeof v !== 'bigint' || v > U64) throw new Error('bad number in the node\'s answer');
  return v;
}
function text(fields, n, max = 200) {
  const v = one(fields, n);
  if (!(v instanceof Uint8Array)) return '';
  return plainText(new TextDecoder().decode(v)).slice(0, max); // AB-145: no bidi or invisible characters from chain
}
function address(fields, n) {
  const v = one(fields, n);
  if (!(v instanceof Uint8Array) || v.length !== 25) return null;
  const a = base58Encode(v);
  return KOINOS_ADDRESS.test(a) ? a : null;
}
const sub = (fields, n) => {
  const v = one(fields, n);
  return v instanceof Uint8Array ? decodeFields(v) : {};
};
function tokenInfo(fields) {
  const decimals = Number(num(fields, 3));
  return {
    name: text(fields, 1, 60),
    symbol: text(fields, 2, 16) || '?',
    decimals: Number.isInteger(decimals) && decimals <= 18 ? decimals : null,
  };
}

/** One getStakes entry -> a pool with this address's part in it. */
export function decodeStakeEntry(bytes) {
  const f = decodeFields(bytes);
  const pool = sub(f, 1);
  const create = sub(pool, 1);
  const user = sub(f, 2);
  const [upcoming, active, ended] = [3, 4, 5].map((n) => num(f, n) === 1n);
  return {
    id: Number(num(f, 6)),
    title: text(create, 2, 80),
    description: text(create, 3, 300),
    creator: address(create, 1),
    stakingToken: { address: address(create, 4), ...tokenInfo(sub(pool, 2)) },
    rewardsToken: { address: address(create, 5), ...tokenInfo(sub(pool, 3)) },
    rewardsStart: Number(num(create, 6)),
    rewardsEnd: Number(num(create, 7)),
    totalRewards: num(create, 8),
    rewardsLeft: num(pool, 4),
    totalStaked: num(pool, 6),
    status: ended ? 'ended' : active ? 'active' : upcoming ? 'upcoming' : 'unknown',
    staked: num(user, 1),
    rewards: num(user, 2),
    claimed: num(user, 3),
  };
}

/** A getStakes answer -> { blockTime, entries }. */
export function decodeStakeList(bytes) {
  const f = decodeFields(bytes);
  return { blockTime: Number(num(f, 1)), entries: (f[2] ?? []).map((e) => decodeStakeEntry(e)) };
}

/** One getMyTokenLocks row -> a lock. */
export function decodeLock(bytes) {
  const f = decodeFields(bytes);
  const params = sub(f, 2);
  const item = sub(params, 1);
  return {
    id: Number(num(f, 1)),
    token: { address: address(item, 1), ...tokenInfo(sub(f, 3)) },
    owner: address(item, 2),
    receiver: address(item, 3),
    start: Number(num(item, 4)),
    end: Number(num(item, 5)),
    amount: num(item, 6),
    description: text(item, 7, 120),
    claimed: num(item, 8) !== 0n,
  };
}

/** A getMyTokenLocks answer -> [lock]. */
export function decodeLockList(bytes) {
  return (decodeFields(bytes)[1] ?? []).map((row) => decodeLock(row));
}

// ---- reading ----

async function read(url, contract, entry, args, options) {
  const result = await rpc(url, 'chain.read_contract', { contract_id: contract, entry_point: entry, args: argsBase64(args) }, options);
  return base64ToBytes(result.result ?? '');
}

const hasPart = (e) => e.staked > 0n || e.rewards > 0n || e.claimed > 0n;

/**
 * The pools where owner has a part. Reads every pool, newest first, a page at a time.
 * Returns { blockTime, total, stakes: [pool] }.
 */
export async function readStakes(url, owner, { staking = MAINNET.staking, pageSize = LIMITS.stakePage, onProgress = () => {}, ...options } = {}) {
  const user = await addressBytes(owner);
  const total = Number(num(decodeFields(await read(url, staking, ENTRY.getTotalStakes, new Uint8Array(0), options)), 1));
  // Audit AB-146: a huge count loses precision as a JS number, so "start -= pageSize" stops moving and the loop
  // never ends. Refuse a count no real pool list has, and never read more than maxPools.
  if (!Number.isSafeInteger(total) || total < 0) throw new Error('The node gave a strange number of pools. Try another node.');
  const stakes = [];
  let blockTime = 0;
  const last = Math.max(0, total - LIMITS.maxPools);
  for (let start = total, pages = 0; start > last && pages * pageSize < LIMITS.maxPools; start -= pageSize, pages += 1) {
    const limit = Math.min(pageSize, start - last);
    onProgress({ step: 'stakes', done: total - start, total });
    const page = decodeStakeList(await read(url, staking, ENTRY.getStakes, encodeMessage([[1, start], [2, limit], [3, user]]), options));
    blockTime = page.blockTime || blockTime;
    for (const e of page.entries) if (hasPart(e)) stakes.push(e);
  }
  return { blockTime, total, capped: total > LIMITS.maxPools, stakes };
}

/** Locks owner will get (or got): only locks whose receiver is owner. Returns { total, locks }. */
export async function readLocks(url, owner, { locks = MAINNET.locks, pageSize = LIMITS.lockPage, ...options } = {}) {
  const who = await addressBytes(owner);
  const total = Number(num(decodeFields(await read(url, locks, ENTRY.getMyTokenLocksCount, encodeMessage([[1, who]]), options)), 1));
  const found = [];
  const upTo = Math.min(total, LIMITS.maxLocks);
  for (let start = 1; start <= upTo; start += pageSize) {
    const limit = Math.min(pageSize, upTo - start + 1);
    const page = decodeLockList(await read(url, locks, ENTRY.getMyTokenLocks, encodeMessage([[1, who], [2, start], [3, limit], [4, 0]]), options));
    if (!page.length) break;
    found.push(...page);
  }
  const seen = new Set();
  const mine = found.filter((l) => l.receiver === owner && !seen.has(l.id) && seen.add(l.id));
  return { total, capped: total > LIMITS.maxLocks, locks: mine };
}

// ---- plain words ----

/** How a token stands on the verified list: { level: ok|info|danger, text }. */
export function tokenFlag(list, token) {
  if (token?.address === OLD_KOIN) return { level: 'info', text: 'KoinCity names KOIN here by its old address (15DJN…). A claim pays from the KOIN the staking contract holds.' };
  if (!list || !token?.address) return { level: 'info', text: 'Not checked (the token list could not be read).' };
  const c = checkToken(list, { address: token.address, symbol: token.symbol });
  if (c.status === 'verified') return { level: 'ok', text: 'On the verified token list.' };
  if (c.status === 'known-lookalike' || c.status === 'lookalike') {
    return { level: 'danger', text: `A copy of ${c.real?.symbol ?? 'a real token'}, not the real one: these rewards are likely worthless.` };
  }
  if (c.status === 'listed') return { level: 'info', text: 'Listed, but not verified: check this token before you count on it.' };
  return { level: 'info', text: 'Not on the verified token list: check this token before you count on it.' };
}

const amount = (raw, token) => (token.decimals === null ? `${raw} units` : `${formatAmount(raw, token.decimals)} ${token.symbol}`);
const day = (ms) => (ms > 0 ? new Date(ms).toISOString().slice(0, 10) : 'unknown');

/** One pool in plain words: { title, lines, flag }. */
export function describeStake(s, list, now = Date.now()) {
  const lines = [];
  if (s.staked > 0n) lines.push(`Staked: ${amount(s.staked, s.stakingToken)}.`);
  if (s.rewards > 0n) lines.push(`Rewards waiting to claim: ${amount(s.rewards, s.rewardsToken)}.`);
  if (s.claimed > 0n) lines.push(`Rewards claimed so far: ${amount(s.claimed, s.rewardsToken)}.`);
  if (s.status === 'ended') lines.push(`Rewards ended on ${day(s.rewardsEnd)}.${s.staked > 0n ? ' Your tokens are still staked: you can take them out.' : ''}`);
  else if (s.status === 'upcoming') lines.push(`Rewards start on ${day(s.rewardsStart)}.`);
  else lines.push(`Rewards run until ${day(s.rewardsEnd)}${s.rewardsEnd > now ? '' : ' (past)'}.`);
  return { title: s.title || `Pool ${s.id}`, lines, flag: tokenFlag(list, s.rewardsToken) };
}

/** One lock in plain words: { title, lines, state: claimed|claimable|locked }. */
export function describeLock(l, now = Date.now()) {
  const state = l.claimed ? 'claimed' : l.end <= now ? 'claimable' : 'locked';
  const lines = [`Amount: ${amount(l.amount, l.token)}.`];
  if (state === 'claimed') lines.push('Already claimed.');
  else if (state === 'claimable') lines.push(`Unlocked on ${day(l.end)}: it can be claimed now.`);
  else lines.push(`Locked until ${day(l.end)}.`);
  if (l.owner && l.owner !== l.receiver) lines.push(`Locked for you by ${l.owner}.`);
  return { title: l.description || `Lock ${l.id}`, lines, state };
}

/** Checks a token list file; returns it, or null when it cannot be used. */
export function usableList(list) {
  try {
    return list && validateList(list).length === 0 ? list : null;
  } catch {
    return null;
  }
}

/**
 * Everything for one address. contracts = { staking, locks } (KoinCity's mainnet ones by default).
 * Returns { owner, stakes, locks, blockTime, notes }.
 */
export async function readKoinCity({ url, owner, contracts = MAINNET, tokenList = null, onProgress = () => {}, fetchFn = globalThis.fetch, timeoutMs = 15_000 }) {
  const who = await checkAddress(owner);
  const options = { fetchFn, timeoutMs };
  const list = usableList(tokenList);
  const notes = [];
  if (!list) notes.push('The verified token list could not be read, so reward tokens were not checked.');
  const s = await readStakes(url, who, { staking: contracts.staking, onProgress, ...options });
  onProgress({ step: 'locks' });
  const l = await readLocks(url, who, { locks: contracts.locks, ...options });
  if (s.capped) notes.push(`Only the newest ${LIMITS.maxPools} pools were checked.`);
  if (l.capped) notes.push(`Only the first ${LIMITS.maxLocks} locks were checked.`);
  const now = s.blockTime || Date.now();
  return {
    owner: who,
    blockTime: s.blockTime,
    poolsChecked: Math.min(s.total, LIMITS.maxPools),
    stakes: s.stakes.map((x) => ({ ...x, words: describeStake(x, list, now) })),
    locks: l.locks.map((x) => ({ ...x, words: describeLock(x, now) })),
    notes,
  };
}
