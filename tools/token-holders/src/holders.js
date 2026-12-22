// Token holders and supply: who holds a Koinos token, how much, and how concentrated it is.
// Works in browsers and in Node.js 22+ (plain fetch, no dependencies). READ ONLY: it can only call
// the read methods in READ_METHODS; nothing is signed or sent.
//
// Koinos has no "list every holder" call. So, like an explorer does, this reads the token
// contract's own history (account_history), notes every account its events touched (transfers,
// mints, burns), then asks the token for each account's balance. A token with a long history is
// read newest first, a part at a time: the result says how much of the history has been read, and
// the accounts found so far are the ones active most recently.
//
// The method (read the token's history newest first in pages, keep two read ranges so new activity
// and older history can both continue later, re-read failed balances) comes from A Few Pools
// (bawcejawn/A-Few-Pools at commit b8b3564, scripts/token-holders.mjs and js/holders-live.js).
// Carl, the copyright holder, released those parts under MIT for this repo. Rewritten here as a
// small library with no A Few Pools token list, branding or addresses.

import { addressBytes, base64ToBytes, bytesToBase64url, decodeFields, encodeField1, mapLimit } from '../../upgrade-transparency/src/upgrades.js';
import { tokenText } from '../../kit/src/text.js';

export const STANDARD = 'koinos-token-holders/1';
export const MAINNET_CHAIN_ID = 'EiBZK_GGVP0H_fXVAM3j6EAuz3-B-l3ejxRSewi7qIBfSA==';
export const KOINOS_ADDRESS = /^1[1-9A-HJ-NP-Za-km-z]{25,34}$/;
export const isAddress = (text) => typeof text === 'string' && KOINOS_ADDRESS.test(text);

// The only node methods this file may call. None of them changes anything.
export const READ_METHODS = Object.freeze([
  'chain.get_chain_id',
  'chain.read_contract',
  'account_history.get_account_history',
  'transaction_store.get_transactions_by_id',
  'block_store.get_blocks_by_id',
]);

// KCS-1/KCS-4 token entry points (the same numbers koilib's tokenAbi uses).
export const ENTRY_POINTS = Object.freeze({
  name: 0x82a3537f,
  symbol: 0xb76a7ca1,
  decimals: 0xee80fd2f,
  totalSupply: 0xb0da3934,
  balanceOf: 0x5c721497,
});

export const LIMITS = Object.freeze({
  page: 500, // history entries per call (the node's own limit)
  balanceCalls: 8, // balance reads at a time (be kind to public nodes)
  flushEvery: 20, // pages read between balance reads (and saves)
  top: 1000, // holders kept in a published file
  timeoutMs: 15_000,
});

// ---------- reading a node ----------

// One read call, with a time limit. A node that says "too many requests" (HTTP 429) is asked again
// after a pause (its Retry-After, at most 10 s, or 1, 2, then 4 s).
export async function rpc(url, method, params, { fetchFn = globalThis.fetch, timeoutMs = LIMITS.timeoutMs, retries = 3, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
  if (!READ_METHODS.includes(method)) throw new Error(`not a read call: ${method}`);
  for (let attempt = 0; ; attempt += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetchFn(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
        signal: controller.signal,
      });
      if (res.status === 429 && attempt < retries) {
        const after = Number(res.headers?.get?.('retry-after'));
        await sleep(Number.isFinite(after) && after > 0 ? Math.min(after, 10) * 1000 : 1000 * 2 ** attempt);
        continue;
      }
      if (!res.ok) throw new Error(`the node answered HTTP ${res.status}`);
      const body = await res.json();
      if (body?.error) throw new Error(`the node said: ${String(body.error.message ?? body.error.data ?? 'error').slice(0, 200)}`);
      if (!body || typeof body !== 'object' || !('result' in body)) throw new Error('the node sent an answer with no result'); // not "empty": a lost answer must never read as 0
      return body.result ?? {};
    } catch (e) {
      if (e?.name === 'AbortError') throw new Error(`no answer from the node within ${timeoutMs / 1000} seconds`);
      throw e;
    } finally {
      clearTimeout(timer);
    }
  }
}

export async function readChainId(url, options) {
  return String((await rpc(url, 'chain.get_chain_id', {}, options)).chain_id ?? '');
}

async function readEntry(url, token, entry, args, options) {
  const result = await rpc(url, 'chain.read_contract', { contract_id: token, entry_point: ENTRY_POINTS[entry], args: bytesToBase64url(args) }, options);
  return decodeFields(base64ToBytes(result.result ?? ''));
}

// Field 1 of an answer as a whole number (protobuf leaves 0 out, so missing means 0).
const numberField = (fields) => {
  const v = fields[1]?.at(-1);
  return typeof v === 'bigint' ? v : 0n;
};
const textField = (fields) => {
  const v = fields[1]?.at(-1);
  return v instanceof Uint8Array ? new TextDecoder().decode(v) : '';
};

// { symbol, name, decimals, totalSupply } of a token. A strange contract that does not answer a
// field gets null there (the page then shows the address instead).
export async function readToken(url, token, options = {}) {
  await addressBytes(token);
  const empty = new Uint8Array(0);
  let supplyError = null;
  let decimalsError = null;
  const safe = async (entry, pick) => {
    try {
      return pick(await readEntry(url, token, entry, empty, options));
    } catch (e) {
      if (entry === 'totalSupply') supplyError = e;
      // Only the token itself may answer "no decimals". A read that got lost must not count as 0: every amount
      // would show 100,000,000 times too big.
      if (entry === 'decimals' && !/^the node said/.test(String(e?.message))) decimalsError = e;
      return null;
    }
  };
  const [symbol, name, decimals, totalSupply] = await Promise.all([
    safe('symbol', textField),
    safe('name', textField),
    safe('decimals', (f) => Number(numberField(f))),
    safe('totalSupply', numberField),
  ]);
  // Some system tokens (the old KOIN contract 15DJN4…) refuse total_supply to a read ("user code
  // cannot access system space", mainnet 2026-12-16) but answer their name and symbol: still a
  // token, with the supply counted from the holders found.
  if (supplyError && !symbol && !name) {
    const error = new Error(`this address did not answer as a token (${supplyError.message})`);
    error.lostRead = !/^the node said/.test(String(supplyError.message)); // a busy node, not proof that it is no token
    throw error;
  }
  if (decimalsError) {
    const error = new Error(`the token's decimals could not be read, so amounts would be wrong (${decimalsError.message}). Try again`);
    error.lostRead = true;
    throw error;
  }
  const info = { symbol: tokenText(symbol), name: tokenText(name), decimals: Number.isInteger(decimals) && decimals <= 30 ? decimals : 0, totalSupply };
  // Hidden characters are never shown, but a look-alike check needs the symbol as the chain gave it.
  if (info.symbol !== symbol) info.saidSymbol = symbol;
  return info;
}

export async function readBalance(url, token, owner, options = {}) {
  const args = encodeField1(await addressBytes(owner));
  return numberField(await readEntry(url, token, 'balanceOf', args, options));
}

// One page of a token's history: newest first from `seq` (inclusive), or oldest first.
export async function readHistory(url, token, { seq, limit = LIMITS.page, ascending = false }, options = {}) {
  const params = { address: token, limit, ascending, irreversible: false };
  if (seq !== undefined && seq !== null) params.seq_num = String(seq);
  const result = await rpc(url, 'account_history.get_account_history', params, options);
  return Array.isArray(result.values) ? result.values : [];
}

// How many history entries the token has (the newest entry's number + 1, or 0).
export async function historyLength(url, token, options = {}) {
  const [newest] = await readHistory(url, token, { limit: 1, ascending: false }, options);
  return newest ? Number(newest.seq_num ?? 0) + 1 : 0;
}

const seqOf = (value) => Number(value?.seq_num ?? 0);

// Every account the token's own events touched in some history entries (the token itself left out).
export function touchedAccounts(values, token) {
  const out = new Set();
  for (const v of values ?? []) {
    const events = [...(v?.trx?.receipt?.events ?? []), ...(v?.block?.receipt?.events ?? [])];
    for (const e of events) {
      if (e?.source !== token) continue;
      for (const a of e.impacted ?? []) if (a !== token && isAddress(a)) out.add(a);
    }
  }
  return out;
}

// ---------- reading progress (a plain object, saved as JSON between runs) ----------
//
// Read so far: entries [0, lo) and [hi, top). A new reading has lo = 0 and hi = top = the history's
// length. Each step first reads anything new since `top`, then reads backwards from `hi` until
// hi <= lo: then the whole history has been read.

export function newProgress(token, chainId = null) {
  if (!isAddress(token)) throw new Error('not a Koinos address');
  return { standard: `${STANDARD}#progress`, token, chainId, lo: 0, hi: null, top: null, balances: {}, failed: [], oldestRef: null };
}

export const isComplete = (p) => p.hi !== null && p.hi <= p.lo;
export const entriesRead = (p) => (p.top === null ? 0 : p.top - p.hi + p.lo);

// Checks a saved progress file before using it (it could be old, cut off or edited by hand).
export function checkProgress(p, token) {
  const ok = p && typeof p === 'object' && p.token === token && p.balances && typeof p.balances === 'object'
    && Number.isInteger(p.lo) && p.lo >= 0 && (p.hi === null || (Number.isInteger(p.hi) && Number.isInteger(p.top) && p.hi <= p.top))
    && Array.isArray(p.failed ?? []);
  if (!ok) throw new Error('the saved progress file does not fit this token: delete it to start again');
  for (const [a, b] of Object.entries(p.balances)) {
    if (!isAddress(a) || !/^\d{1,40}$/.test(String(b))) throw new Error('the saved progress file has a bad balance: delete it to start again');
  }
  p.failed = (p.failed ?? []).filter(isAddress);
  return p;
}

// Reads more of the token's history, then the balance of every account it found.
//   maxEntries: stop going back after reading about this many older entries (new ones are always read)
//   until:      a time (ms) to stop going back
//   onProgress: called with the progress after each page
//   signal:     an AbortSignal to stop early (the progress so far stays usable)
// Returns { progress, newEntries, olderEntries, accounts } (accounts whose balance was read).
export async function readMore(url, progress, { maxEntries = Infinity, until = Infinity, onProgress = () => {}, signal, options = {} } = {}) {
  const p = progress;
  const token = p.token;
  const end = await historyLength(url, token, options);
  if (p.top === null) {
    p.top = end;
    p.hi = end;
  }
  if (end < p.top) throw new Error('the node knows less history than the saved progress: use the same node, or start again');
  let touched = new Set();
  let pages = 0;
  let newEntries = 0;
  let olderEntries = 0;
  let accounts = 0;
  const flush = async () => {
    const list = [...new Set([...touched, ...p.failed])];
    touched = new Set();
    p.failed = [];
    await mapLimit(list, LIMITS.balanceCalls, async (a) => {
      try {
        const b = await readBalance(url, token, a, options);
        if (b > 0n) p.balances[a] = b.toString();
        else delete p.balances[a];
        accounts += 1;
      } catch {
        p.failed.push(a);
      }
    });
    onProgress(p);
  };
  const note = (values) => {
    for (const a of touchedAccounts(values, token)) touched.add(a);
    pages += 1;
  };
  const stopped = () => signal?.aborted;
  // Entries are numbered without gaps, so an empty page here means the node left some out. Calling the list whole
  // would miss holders (an airdrop to them would skip people): keep what was read and say so.
  const gap = async (seq) => {
    await flush();
    throw new Error(`the node sent nothing for history entry ${seq}, so the holder list would not be whole: try again, or use another node`);
  };

  // (1) anything new since the last reading, oldest first
  while (p.top < end && !stopped()) {
    const values = (await readHistory(url, token, { seq: p.top, ascending: true }, options)).filter((v) => seqOf(v) >= p.top);
    if (!values.length) await gap(p.top);
    note(values);
    newEntries += values.length;
    p.top = seqOf(values.at(-1)) + 1;
    if (pages % LIMITS.flushEvery === 0) await flush();
  }
  // (2) older history, newest first
  while (p.hi > p.lo && olderEntries < maxEntries && Date.now() < until && !stopped()) {
    const limit = Math.min(LIMITS.page, p.hi - p.lo, Math.max(1, maxEntries - olderEntries));
    const values = (await readHistory(url, token, { seq: p.hi - 1, limit, ascending: false }, options)).filter((v) => seqOf(v) >= p.lo && seqOf(v) < p.hi);
    if (!values.length) await gap(p.hi - 1);
    note(values);
    olderEntries += values.length;
    p.hi = Math.min(...values.map(seqOf));
    const oldest = values.reduce((a, b) => (seqOf(a) <= seqOf(b) ? a : b));
    p.oldestRef = oldest?.trx?.transaction?.id ? { tx: oldest.trx.transaction.id } : { time: Number(oldest?.block?.header?.timestamp ?? 0) || null };
    if (pages % LIMITS.flushEvery === 0) await flush();
  }
  if (isComplete(p)) {
    p.hi = 0;
    p.lo = 0;
  }
  await flush();
  return { progress: p, newEntries, olderEntries, accounts };
}

// When the oldest entry read so far happened (ms), so a partial list can say "accounts active
// since ...". Null when the node cannot say. One or two extra reads.
export async function oldestReadTime(url, progress, options = {}) {
  const ref = progress.oldestRef;
  if (!ref) return null;
  if (ref.time) return ref.time;
  if (!ref.tx) return null;
  const t = await rpc(url, 'transaction_store.get_transactions_by_id', { transaction_ids: [ref.tx] }, options);
  const blockId = t.transactions?.[0]?.containing_blocks?.[0];
  if (!blockId) return null;
  const b = await rpc(url, 'block_store.get_blocks_by_id', { block_ids: [blockId], return_block: true, return_receipt: false }, options);
  const time = Number(b.block_items?.[0]?.block?.header?.timestamp ?? 0);
  return time > 0 ? time : null;
}

// ---------- the numbers ----------

const byBalance = (x, y) => (y[1] > x[1] ? 1 : y[1] < x[1] ? -1 : x[0] < y[0] ? -1 : 1);

// A share as a plain number between 0 and 1 (exact for big amounts: BigInt math first).
export function share(part, whole) {
  const p = BigInt(part);
  const w = BigInt(whole);
  if (w <= 0n) return 0;
  return Number((p * 10n ** 12n + w / 2n) / w) / 1e12;
}

// Holders sorted, with supply, shares and how concentrated the token is.
//   info: { symbol, name, decimals, totalSupply }
// concentration: top1/top10/top100 = share of the supply held by the largest 1, 10, 100 holders;
// toHalf = how few holders together hold more than half the supply (null if the holders found so
// far do not reach half, which happens while a long history is still being read).
export function summarize(progress, info, { top = LIMITS.top } = {}) {
  const rows = Object.entries(progress.balances).map(([a, b]) => [a, BigInt(b)]).filter(([, b]) => b > 0n).sort(byBalance);
  const held = rows.reduce((s, [, b]) => s + b, 0n);
  const supply = info.totalSupply !== null && info.totalSupply !== undefined ? BigInt(info.totalSupply) : held;
  const base = supply > 0n ? supply : held;
  const sumTop = (n) => rows.slice(0, n).reduce((s, [, b]) => s + b, 0n);
  let toHalf = null;
  let running = 0n;
  for (let i = 0; i < rows.length; i += 1) {
    running += rows[i][1];
    if (running * 2n > base) {
      toHalf = i + 1;
      break;
    }
  }
  return {
    token: progress.token,
    symbol: info.symbol,
    name: info.name,
    decimals: info.decimals,
    totalSupply: supply.toString(),
    complete: isComplete(progress),
    // Shares are only shown once the holders found own most of the supply (UX fix 10); see ENOUGH_HELD.
    enough: isComplete(progress) || share(held, base) >= ENOUGH_HELD,
    historyRead: entriesRead(progress),
    historyTotal: progress.top ?? 0,
    holderCount: rows.length,
    heldTotal: held.toString(),
    heldShare: share(held, base),
    concentration: {
      top1: share(sumTop(1), base),
      top10: share(sumTop(10), base),
      top100: share(sumTop(100), base),
      toHalf,
    },
    holders: rows.slice(0, top).map(([address, b]) => ({ address, balance: b.toString(), share: share(b, base) })),
  };
}

// A plain-words line about concentration, for people who do not read percentages.
/** Holders found must own at least this share of the supply before concentration numbers are shown. */
export const ENOUGH_HELD = 0.9;

export function concentrationWords(summary) {
  const c = summary.concentration;
  if (!summary.holderCount) return 'No holders found yet.';
  if (c.top1 > 0.5) return 'Very concentrated: one account holds more than half of the supply.';
  if (c.toHalf !== null && c.toHalf <= 5) return `Very concentrated: ${c.toHalf} accounts together hold more than half of the supply.`;
  if (c.top10 > 0.5) return 'Concentrated: the 10 largest accounts hold more than half of the supply.';
  // The lines above stay true as more is read (shares only grow). "Spread out" needs most of the supply found.
  if (summary.enough === false) return 'Not enough read yet to say how spread out it is: press Read further back.';
  if (c.toHalf !== null) return `Spread out: it takes ${c.toHalf} accounts to hold more than half of the supply.`;
  return 'The accounts found so far hold less than half of the supply: read further back for a full picture.';
}

// 150000000n, 8 -> "1.5"; with thousands separators: 123456700000000n, 8 -> "1,234,567".
export function formatAmount(value, decimals = 0, { maxFraction = 4 } = {}) {
  const n = BigInt(value);
  const neg = n < 0n;
  const abs = neg ? -n : n;
  const d = BigInt(decimals);
  const whole = (abs / 10n ** d).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const frac = decimals > 0 ? (abs % 10n ** d).toString().padStart(decimals, '0').slice(0, maxFraction).replace(/0+$/, '') : '';
  const text = frac ? `${whole}.${frac}` : whole;
  if (abs > 0n && text === '0') return `${neg ? '-' : ''}<0.${'0'.repeat(Math.max(0, maxFraction - 1))}1`;
  return `${neg ? '-' : ''}${text}`;
}

export function formatShare(x) {
  if (!(x > 0)) return '0%';
  if (x < 0.0001) return '<0.01%';
  return `${(x * 100).toFixed(x >= 0.1 ? 1 : 2)}%`;
}

// ---------- the published file (koinos-token-holders/1) ----------

export function toFile(summary, { chainId = null, readAt = new Date().toISOString(), node = null, activeSince = null } = {}) {
  return {
    standard: STANDARD,
    chainId,
    node,
    readAt,
    token: summary.token,
    symbol: summary.symbol,
    name: summary.name,
    decimals: summary.decimals,
    totalSupply: summary.totalSupply,
    complete: summary.complete,
    historyRead: summary.historyRead,
    historyTotal: summary.historyTotal,
    activeSince: summary.complete ? null : activeSince,
    holderCount: summary.holderCount,
    heldTotal: summary.heldTotal,
    concentration: summary.concentration,
    holders: summary.holders.map(({ address, balance }) => ({ address, balance })),
  };
}

// Checks a holders file (yours or someone else's). Returns a list of problems (empty when fine).
export function validateFile(file) {
  const errors = [];
  const amount = (v) => typeof v === 'string' && /^\d{1,40}$/.test(v);
  if (file?.standard !== STANDARD) errors.push(`standard must be "${STANDARD}"`);
  if (!isAddress(file?.token)) errors.push('token must be a Koinos address');
  if (!Number.isInteger(file?.decimals) || file.decimals < 0 || file.decimals > 30) errors.push('decimals must be 0 to 30');
  if (!amount(file?.totalSupply)) errors.push('totalSupply must be a whole number in a string');
  if (typeof file?.complete !== 'boolean') errors.push('complete must be true or false');
  if (Number.isNaN(Date.parse(file?.readAt))) errors.push('readAt must be a date');
  if (!Array.isArray(file?.holders)) errors.push('holders must be a list');
  else {
    let last = null;
    file.holders.forEach((h, i) => {
      if (!isAddress(h?.address)) errors.push(`holders[${i}].address is not a Koinos address`);
      if (!amount(h?.balance) || h.balance === '0') errors.push(`holders[${i}].balance must be a whole number above 0`);
      else {
        if (last !== null && BigInt(h.balance) > last) errors.push(`holders[${i}] is out of order (largest first)`);
        last = BigInt(h.balance);
      }
    });
  }
  return errors;
}

/**
 * Upgrade pass (2026-12-11): where one wallet stands among the holders read so far.
 * Returns { rank (1 = largest), of (holders found), balance (text), share } or null when it holds none.
 */
export function rankOf(progress, info, address) {
  const rows = Object.entries(progress.balances).map(([a, b]) => [a, BigInt(b)]).filter(([, b]) => b > 0n).sort(byBalance);
  const i = rows.findIndex(([a]) => a === String(address ?? '').trim());
  if (i < 0) return null;
  const held = rows.reduce((s, [, b]) => s + b, 0n);
  const supply = info.totalSupply !== null && info.totalSupply !== undefined ? BigInt(info.totalSupply) : held;
  return { rank: i + 1, of: rows.length, balance: rows[i][1].toString(), share: share(rows[i][1], supply > 0n ? supply : held) };
}
