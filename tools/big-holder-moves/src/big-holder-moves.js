// Big holder moves (item 137): when big amounts of a token move, who moved them, and whether it looks like a sell.
// Runs in Node.js 22+ and in the browser. READ ONLY: every read goes through the starter kit's client
// (tools/kit/src/chain-read.js), which refuses anything that writes.
//
// The token's own history (account_history) holds every transfer, mint and burn event it sent. This reads the most
// recent part of it (newest first), keeps moves of at least a set share of the total supply, and labels each side
// with the site's lists: a move INTO a swap pool (A Few Pools or a KoinDX pair) is most likely a sell, a move OUT of
// one a buy. Events are decoded with fixed code (readFields), never with an ABI from the chain.

import { addressBytes, base58Encode, base64urlToBytes, readFields, uint64Of } from '../../kit/src/chain-read.js';

export const LIMITS = Object.freeze({ page: 500, step: 2000, times: 25, minShares: [0.001, 0.005, 0.01, 0.05] });
export const ENTRY = Object.freeze({ symbol: 0xb76a7ca1, decimals: 0xee80fd2f, totalSupply: 0xb0da3934 });
export const AFP_POOL = '17JXKTCKbhAemkUnU7414frEXBj2X6DebR';
const KIND = /(?:^|\.)(transfer|mint|burn)_event$/;

const textOf = (bytes) => {
  const v = readFields(bytes)[1]?.[0];
  return v instanceof Uint8Array ? new TextDecoder().decode(v).slice(0, 40) : null;
};
const address = (v) => (v instanceof Uint8Array && v.length === 25 ? base58Encode(v) : null);

/** { symbol, decimals, supply (BigInt) } of a token, read with fixed code. */
export async function readToken(reader, token) {
  await addressBytes(token);
  const supply = uint64Of(await reader.readContract(token, ENTRY.totalSupply));
  const [symbol, decimals] = await Promise.all([
    reader.readContract(token, ENTRY.symbol).then(textOf).catch(() => null),
    reader.readContract(token, ENTRY.decimals).then((b) => Number(uint64Of(b))).catch((e) => {
      if (e?.kind === 'chain') return 0; // the token has no decimals
      throw e; // a read that got lost is not "0 decimals": amounts would show far too big
    }),
  ]);
  return { symbol, decimals: Number.isInteger(decimals) && decimals <= 30 ? decimals : 0, supply };
}

/** The token's moves in some history entries: [{ seq, tx, time, kind, from, to, value (BigInt) }], newest first. */
export function movesOf(values, token) {
  const out = [];
  for (const v of values ?? []) {
    const receipt = v?.trx?.receipt ?? v?.block?.receipt;
    if (!receipt || receipt.reverted) continue;
    const seq = Number(v?.seq_num ?? 0);
    const tx = v?.trx?.transaction?.id ?? null;
    const time = v?.block?.header?.timestamp ? Number(v.block.header.timestamp) : null;
    for (const e of receipt.events ?? []) {
      if (e?.source !== token) continue;
      const kind = KIND.exec(String(e.name ?? ''))?.[1];
      if (!kind) continue;
      let f;
      try {
        f = readFields(base64urlToBytes(String(e.data ?? '')));
      } catch {
        continue;
      }
      const one = (n) => f[n]?.[0];
      if (kind === 'transfer') {
        const from = address(one(1));
        const to = address(one(2));
        const value = typeof one(3) === 'bigint' ? one(3) : 0n;
        if (from && to) out.push({ seq, tx, time, kind, from, to, value });
      } else {
        const who = address(one(1));
        const value = typeof one(2) === 'bigint' ? one(2) : 0n;
        if (who) out.push({ seq, tx, time, kind, from: kind === 'burn' ? who : null, to: kind === 'mint' ? who : null, value });
      }
    }
  }
  return out.sort((a, b) => b.seq - a.seq);
}

/**
 * Reads more of the token's history, newest first. state: { token, next (seq to read below, null = newest), read,
 * done, moves }. Reads up to `step` entries per call. Returns the state.
 */
export async function readMoves(reader, state, { step = LIMITS.step } = {}) {
  let read = 0;
  while (!state.done && read < step) {
    const params = { address: state.token, limit: Math.min(LIMITS.page, step - read), ascending: false, irreversible: false };
    if (state.next !== null) params.seq_num = String(state.next - 1);
    const values = (await reader.call('account_history.get_account_history', params))?.values ?? [];
    if (!values.length) {
      // Entries are numbered down to 0: nothing below entry 0, or a node that left some out.
      if (state.next !== null) throw new Error('The node sent no older history, but there is more. Try again in a minute.');
      state.done = true;
      break;
    }
    state.moves.push(...movesOf(values, state.token));
    const lowest = Math.min(...values.map((v) => Number(v?.seq_num ?? 0)));
    state.next = lowest;
    read += values.length;
    state.read += values.length;
    if (lowest === 0) state.done = true;
  }
  return state;
}

export const newState = (token) => ({ token, next: null, read: 0, done: false, moves: [] });

/** The share of the supply (0..1, exact for big numbers). */
export function shareOf(value, supply) {
  return supply > 0n ? Number((BigInt(value) * 1_000_000n) / BigInt(supply)) / 1_000_000 : 0;
}

/** Moves of at least minShare of the supply, newest first. */
export function bigMoves(moves, supply, minShare = 0.005) {
  return moves.filter((m) => shareOf(m.value, supply) >= minShare);
}

/** The pools a token trades in: A Few Pools' one pool contract, plus every KoinDX pair holding it. */
export function poolsOf(token, koindxPairs) {
  const pools = new Set([AFP_POOL]);
  for (const [pair, tokens] of Object.entries(koindxPairs?.pairs ?? {})) if (Array.isArray(tokens) && tokens.includes(token)) pools.add(pair);
  return pools;
}

/** What a move looks like: 'sell' (into a pool), 'buy' (out of a pool), 'burn', 'mint' or 'move'. */
export function kindOf(move, pools) {
  if (move.kind === 'burn' || move.kind === 'mint') return move.kind;
  if (pools.has(move.to) && !pools.has(move.from)) return 'sell';
  if (pools.has(move.from) && !pools.has(move.to)) return 'buy';
  return 'move';
}

export const KIND_WORDS = Object.freeze({
  sell: 'Into a pool: most likely a sell',
  buy: 'Out of a pool: most likely a buy',
  move: 'Wallet to wallet',
  mint: 'New coins made',
  burn: 'Coins burned',
});

/** A count of each kind, for the summary. */
export function tally(moves, pools) {
  const t = { sell: 0, buy: 0, move: 0, mint: 0, burn: 0 };
  for (const m of moves) t[kindOf(m, pools)] += 1;
  return t;
}

/** Block times for the first few moves that lack one (two reads each). Mutates the moves. */
export async function addTimes(reader, moves, { max = LIMITS.times } = {}) {
  for (const m of moves.filter((x) => x.time === null && x.tx).slice(0, max)) {
    try {
      const t = await reader.call('transaction_store.get_transactions_by_id', { transaction_ids: [m.tx] });
      const blockId = t?.transactions?.[0]?.containing_blocks?.[0];
      if (!blockId) continue;
      const b = await reader.call('block_store.get_blocks_by_id', { block_ids: [blockId], return_block: true, return_receipt: false });
      const time = Number(b?.block_items?.[0]?.block?.header?.timestamp ?? 0);
      if (time > 0) for (const same of moves) if (same.tx === m.tx) same.time = time;
    } catch {
      // a time that can't be read stays empty
    }
  }
  return moves;
}

/** What big holders sold into pools and bought out of them, as shares of the supply (0..1). */
export function soldAndBought(moves, pools, supply) {
  const share = (kind) => moves.filter((m) => kindOf(m, pools) === kind).reduce((sum, m) => sum + shareOf(m.value, supply), 0);
  return { sold: share('sell'), bought: share('buy') };
}

/**
 * The same question for many tokens at once: whose big holders are selling? Reads the newest `step` history entries
 * of each token, two tokens at a time (public nodes refuse bursts), and returns { rows, quiet, failed }:
 * rows = tokens with a big move, most sold (after what was bought) first: { token, symbol, sold, bought, big, last },
 * quiet = how many had none, failed = symbols that could not be read (never counted as quiet).
 */
export async function scanTokens(reader, tokens, { koindxPairs = null, minShare = 0.005, step = 200, onProgress = () => {}, stopped = () => false } = {}) {
  const out = { rows: [], quiet: 0, failed: [] };
  const queue = [...tokens];
  let done = 0;
  const worker = async () => {
    while (queue.length && !stopped()) {
      const t = queue.shift();
      try {
        const info = await readToken(reader, t.address);
        const state = await readMoves(reader, newState(t.address), { step });
        const big = bigMoves(state.moves, info.supply, minShare);
        if (big.length) {
          await addTimes(reader, big.slice(0, 1)).catch(() => {}); // the date is extra
          out.rows.push({ token: t.address, symbol: t.symbol, ...soldAndBought(big, poolsOf(t.address, koindxPairs), info.supply), big: big.length, last: big[0].time ?? null });
        } else out.quiet += 1;
      } catch {
        out.failed.push(t.symbol);
      }
      onProgress(++done, tokens.length);
    }
  };
  await Promise.all([worker(), worker()]);
  out.rows.sort((a, b) => (b.sold - b.bought) - (a.sold - a.bought));
  return out;
}

/** Why sells may be missing from what the page counts, or '' when every pool list was read. */
export const poolsUnread = (onMainnet, koindxPairs) => (onMainnet && !koindxPairs?.pairs
  ? 'The list of KoinDX pools did not load, so a sell or buy there shows as wallet to wallet. Reload the page to count them.' : '');
