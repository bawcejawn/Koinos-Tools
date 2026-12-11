// Holder snapshot at a block (item 88): who held a token at the end of a past block, as a file.
// Works in browsers and in Node.js 22+ (no dependencies). READ ONLY: only the read methods of holders.js.
//
// A node only answers balance_of for now, not for the past. So the snapshot replays the token's own history
// from its first entry up to the block, adding up every transfer, mint and burn event the token sent. Finding where
// the block falls in the history takes a binary search (about 25 reads); the replay reads 500 entries a call.
// Reverted transactions change nothing and are skipped. When the replay reaches the newest entry, the largest
// balances are checked against balance_of: a token that changes balances without events can't be snapshotted, and
// the file says so (`checked.mismatches`).
//
// Big tokens (KOIN has millions of entries) take hours on a public node: run the command line on your own node.

import { base58Encode, base64ToBytes, decodeFields } from '../../upgrade-transparency/src/upgrades.js';
import { LIMITS, STANDARD, isAddress, readBalance, readHistory, rpc, share } from './holders.js';

export const SNAPSHOT_STANDARD = 'koinos-token-holders/1';
export const SNAPSHOT_PROGRESS = 'koinos-token-holders/snapshot-progress';

const seqOf = (v) => Number(v?.seq_num ?? 0);
const KIND = /(?:^|\.)(transfer|mint|burn)_event$/;

function addressField(value) {
  if (!(value instanceof Uint8Array) || value.length !== 25) return null;
  const a = base58Encode(value);
  return isAddress(a) ? a : null;
}

function uintField(value) {
  return typeof value === 'bigint' ? value : value === undefined ? 0n : null;
}

/**
 * One token event as balance changes: [{ address, delta }] (BigInt), [] for events that move nothing,
 * or null when it is a transfer, mint or burn this code can't read (the snapshot then stops with a plain error).
 */
export function eventChanges(event, token) {
  if (event?.source !== token) return [];
  const kind = KIND.exec(String(event.name ?? ''))?.[1];
  if (!kind) return [];
  let fields;
  try {
    fields = decodeFields(base64ToBytes(String(event.data ?? '')));
  } catch {
    return null;
  }
  const f = (n) => fields[n]?.at(-1);
  if (kind === 'transfer') {
    const from = addressField(f(1));
    const to = addressField(f(2));
    const value = uintField(f(3));
    if (!from || !to || value === null) return null;
    return [{ address: from, delta: -value }, { address: to, delta: value }];
  }
  const who = addressField(f(1));
  const value = uintField(f(2));
  if (!who || value === null) return null;
  return [{ address: who, delta: kind === 'mint' ? value : -value }];
}

/** Applies one history entry to the balances (strings in, strings out). Returns how many events were used. */
export function applyEntry(balances, value, token) {
  const receipt = value?.trx?.receipt ?? value?.block?.receipt;
  if (!receipt || receipt.reverted) return 0;
  let used = 0;
  for (const event of receipt.events ?? []) {
    const changes = eventChanges(event, token);
    if (changes === null) throw new Error(`Entry ${seqOf(value)} has a ${event.name} this tool can't read, so a snapshot of this token would be wrong.`);
    for (const { address, delta } of changes) {
      const next = BigInt(balances[address] ?? '0') + delta;
      if (next < 0n) throw new Error(`Replaying the history gives ${address} less than nothing at entry ${seqOf(value)}: this token moves coins without events, so it can't be snapshotted.`);
      if (next === 0n) delete balances[address];
      else balances[address] = next.toString();
    }
    if (changes.length) used += 1;
  }
  return used;
}

/** The block height of one history entry (a block entry has it; a transaction needs two reads). */
export async function entryHeight(url, value, options = {}) {
  const direct = value?.block?.header?.height;
  if (direct !== undefined) return Number(direct);
  const id = value?.trx?.transaction?.id;
  if (!id) throw new Error(`history entry ${seqOf(value)} has no transaction or block`);
  const t = await rpc(url, 'transaction_store.get_transactions_by_id', { transaction_ids: [id] }, options);
  const blockId = t.transactions?.[0]?.containing_blocks?.[0];
  if (!blockId) throw new Error(`the node does not know which block holds ${id}`);
  const b = await rpc(url, 'block_store.get_blocks_by_id', { block_ids: [blockId], return_block: true, return_receipt: false }, options);
  const item = b.block_items?.[0];
  const height = Number(item?.block_height ?? item?.block?.header?.height);
  if (!Number.isSafeInteger(height)) throw new Error(`the node did not give the height of block ${blockId}`);
  return height;
}

async function entryAt(url, token, seq, options) {
  const [v] = await readHistory(url, token, { seq, limit: 1, ascending: true }, options);
  if (!v || seqOf(v) !== seq) throw new Error(`the node has no history entry ${seq} for this token`);
  return v;
}

/**
 * The last history entry (seq) at or before `block`, or -1 when the token had no history yet.
 * `length` is the history's length (holders.js historyLength). About log2(length) reads.
 */
export async function lastEntryAtBlock(url, token, block, length, options = {}) {
  if (!(Number.isSafeInteger(block) && block > 0)) throw new Error('The block must be a whole number above 0.');
  let lo = 0;
  let hi = length - 1;
  let found = -1;
  while (lo <= hi) {
    const mid = Math.floor((lo + hi) / 2);
    const h = await entryHeight(url, await entryAt(url, token, mid, options), options);
    if (h <= block) {
      found = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return found;
}

export function newSnapshot(token, block, lastSeq, chainId = null) {
  if (!isAddress(token)) throw new Error('not a Koinos address');
  return { standard: SNAPSHOT_PROGRESS, token, block, lastSeq, chainId, next: 0, events: 0, balances: {} };
}

export function checkSnapshotProgress(p, token, block) {
  const ok = p?.standard === SNAPSHOT_PROGRESS && p.token === token && p.block === block && Number.isInteger(p.lastSeq)
    && Number.isInteger(p.next) && p.next >= 0 && p.next <= p.lastSeq + 1 && p.balances && typeof p.balances === 'object';
  if (!ok) throw new Error('the saved snapshot progress does not fit this token and block: delete it to start again');
  for (const [a, b] of Object.entries(p.balances)) {
    if (!isAddress(a) || !/^\d{1,40}$/.test(String(b))) throw new Error('the saved snapshot progress has a bad balance: delete it to start again');
  }
  return p;
}

export const snapshotDone = (p) => p.next > p.lastSeq;

/**
 * Replays history entries [next, lastSeq], oldest first, a page at a time.
 *   maxEntries / until / signal: stop early (the progress stays usable, run again to carry on)
 *   onProgress(p): after each page
 */
export async function replay(url, p, { maxEntries = Infinity, until = Infinity, signal, onProgress = () => {}, options = {} } = {}) {
  let read = 0;
  while (!snapshotDone(p) && read < maxEntries && Date.now() < until && !signal?.aborted) {
    const limit = Math.min(LIMITS.page, p.lastSeq - p.next + 1);
    const values = (await readHistory(url, p.token, { seq: p.next, limit, ascending: true }, options)).filter((v) => seqOf(v) >= p.next && seqOf(v) <= p.lastSeq);
    if (!values.length) throw new Error(`the node returned no history from entry ${p.next}: try again, or use another node`);
    values.sort((a, b) => seqOf(a) - seqOf(b));
    for (const v of values) p.events += applyEntry(p.balances, v, p.token);
    p.next = seqOf(values.at(-1)) + 1;
    read += values.length;
    onProgress(p);
  }
  return p;
}

/**
 * Checks the largest balances against balance_of. Only meaningful when the replay reached the token's newest entry
 * (nothing happened after it). Returns { accounts, mismatches: [{ address, replayed, now }] }.
 */
export async function checkAgainstNow(url, p, { top = 20, options = {} } = {}) {
  const rows = Object.entries(p.balances).sort((x, y) => (BigInt(y[1]) > BigInt(x[1]) ? 1 : -1)).slice(0, top);
  const mismatches = [];
  for (const [address, replayed] of rows) {
    const now = await readBalance(url, p.token, address, options);
    if (now.toString() !== replayed) mismatches.push({ address, replayed, now: now.toString() });
  }
  return { accounts: rows.length, mismatches };
}

/** The finished snapshot as a koinos-token-holders/1 file with `atBlock` (holders largest first; all of them). */
export function snapshotFile(p, info, { chainId = null, node = null, readAt = new Date().toISOString(), checked = null } = {}) {
  if (!snapshotDone(p)) throw new Error('the snapshot is not finished yet: run it again to carry on');
  const rows = Object.entries(p.balances).map(([a, b]) => [a, BigInt(b)]).filter(([, b]) => b > 0n)
    .sort((x, y) => (y[1] > x[1] ? 1 : y[1] < x[1] ? -1 : x[0] < y[0] ? -1 : 1));
  const held = rows.reduce((s, [, b]) => s + b, 0n);
  const sumTop = (n) => rows.slice(0, n).reduce((s, [, b]) => s + b, 0n);
  let toHalf = null;
  let running = 0n;
  for (let i = 0; i < rows.length; i += 1) {
    running += rows[i][1];
    if (running * 2n > held) {
      toHalf = i + 1;
      break;
    }
  }
  return {
    standard: STANDARD,
    chainId,
    node,
    readAt,
    token: p.token,
    symbol: info?.symbol ?? null,
    name: info?.name ?? null,
    decimals: info?.decimals ?? 0,
    atBlock: p.block,
    historyEntry: p.lastSeq,
    totalSupply: held.toString(),
    complete: true,
    historyRead: p.lastSeq + 1,
    historyTotal: p.lastSeq + 1,
    activeSince: null,
    holderCount: rows.length,
    heldTotal: held.toString(),
    concentration: { top1: share(sumTop(1), held), top10: share(sumTop(10), held), top100: share(sumTop(100), held), toHalf },
    ...(checked ? { checked } : {}),
    holders: rows.map(([address, b]) => ({ address, balance: b.toString() })),
  };
}

/** The holders as a spreadsheet (CSV): address, balance in whole units, balance in the smallest unit. */
export function snapshotCsv(file) {
  const d = BigInt(file.decimals ?? 0);
  const whole = (b) => {
    const n = BigInt(b);
    const frac = d > 0n ? (n % 10n ** d).toString().padStart(Number(d), '0').replace(/0+$/, '') : '';
    return `${n / 10n ** d}${frac ? `.${frac}` : ''}`;
  };
  return ['address,balance,balance_smallest_unit', ...file.holders.map((h) => `${h.address},${whole(h.balance)},${h.balance}`)].join('\r\n') + '\r\n';
}
