// Liquidity positions: an address's share of A Few Pools and KoinDX pools, read from the chain, with
// "your share now" next to "if you had just held" what you put in.
//
//  - A Few Pools: one pool contract holds every pair. get_pool gives a pair's reserves and total shares,
//    get_shares gives this address's shares.
//  - KoinDX: each pair is its own contract and its pool shares are a token (LP token): balance_of,
//    total_supply, get_tokens (token order) and get_reserves.
//  - Which pairs: the main pairs of both venues, plus every pair the address's history shows it adding to
//    or taking from.
//  - "If you had just held": what the history says went in, minus what came out, priced at today's pool
//    price, next to what the share is worth now at the same price. The difference is the fees earned minus
//    the loss from the price moving ("impermanent loss"). It is shown only when the history explains every
//    share the address holds now; otherwise the page says why it can't compare.
//
// READ ONLY. Nothing here signs or sends anything, and no key is ever used or asked for. Node calls:
// chain.get_chain_id, chain.read_contract and account_history.get_account_history, all through the wallet
// scanner's and wallet history's read-only helpers. Message layouts are written in by hand (from the
// contracts' ABIs and events on mainnet, 2026-12-06): no ABI from the chain is turned into code. No koilib,
// no dependencies: runs in Node 22+ and in the browser. Symbols read from the chain are shown as text only.

import { argsBase64, encodeMessage, formatAmount, MAINNET_CHAIN_ID, readChainId, readTokenInfo, rpc } from '../../wallet-scanner/src/scanner.js';
import { readHistoryPage } from '../../wallet-history/src/history.js';
import { addressBytes, base58Encode, base64ToBytes, decodeFields, mapLimit } from '../../upgrade-transparency/src/upgrades.js';
import { AFP_POOL_CONTRACT } from '../../twap-price/src/sources.js';

export { MAINNET_CHAIN_ID, formatAmount, readChainId };

const KOIN = '19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK';
const VHP = '12Y5vW6gk8GceH53YfRkRre2Rrcsgw7Naq';
const VUSDT = '12VoHz41a4HtfiyhTWbg9RXqGMRbYk6pXh';
const VUSDC = '1N8iYrYEJdCVK1rhbqv3qZUzHcpoeKmFnj';
const VETH = '1Tf1QKv3gVYLjq34yURSHw5ErTYbFjqTG';

// Mainnet facts (read from the chain: A Few Pools' pairs from its own site settings, KoinDX pairs from
// its periphery's get_pair, 2026-12-05).
export const MAINNET = Object.freeze({
  afp: Object.freeze({
    contract: AFP_POOL_CONTRACT,
    pairs: Object.freeze([[KOIN, VUSDT], [KOIN, VUSDC], [KOIN, VETH], [VETH, VUSDT], [VETH, VUSDC], [VUSDT, VUSDC]]),
  }),
  koindx: Object.freeze({
    pairs: Object.freeze([
      '1NqLghiFRwkXZR7NBFHHiCJkF5gLHyJap1', // KOIN/VHP
      '1E8AjPZxKLJGFouXtNNkPcYxAgsTh4AUTN', // KOIN/vUSDT
      '19ygpmxRiM9zU7yiVc9wnbtHEK4Aa6s2gL', // KOIN/vUSDC
      '1PWto4ZxqG9HMiBLzesRUiBULuzosKexsg', // KOIN/vETH
      '1PdbUNgKRZBzqGVco92RAKDJWXbWqjwA2Z', // vUSDT/vUSDC
    ]),
  }),
  // Value is shown in the first of these that a pool holds.
  valueIn: Object.freeze([KOIN, VUSDT, VUSDC, VHP, VETH]),
});

export const ENTRY = Object.freeze({
  // A Few Pools pool contract
  getPool: 1544779537, // pair_arguments { token_a = 1, token_b = 2 } -> pool_object
  getShares: 2768093550, // shares_arguments { token_a = 1, token_b = 2, account = 3 } -> { value = 1 }
  // KoinDX pair (core) contract
  balanceOf: 0x5c721497,
  totalSupply: 0xb0da3934,
  getTokens: 0x7d5b5ed7, // -> { token0 = 1, token1 = 2 }
  getReserves: 0x6d0c5abf, // -> { reserve0 = 2, reserve1 = 3 }
});

// Event names (from mainnet receipts, 2026-12-06).
export const EVENTS = Object.freeze({
  afpLiquidity: 'pool.liquidity_event', // { account = 1, token_a = 2, token_b = 3, amount_a = 4, amount_b = 5, shares = 6, added = 7 }
  afpShares: 'pool.shares_transfer_event',
  koindxMint: 'core.mint_event', // { to = 1, amount0 = 2, amount1 = 3 }
  koindxBurn: 'core.burn_event', // { from = 1, to = 2, amount0 = 3, amount1 = 4 }
});

export const LIMITS = Object.freeze({
  historyEntries: 1000, // newest history entries read
  historyPage: 100,
  pairs: 40, // pairs checked in all
  concurrency: 4,
});

const U64 = 2n ** 64n - 1n;
const ADDRESS = /^1[1-9A-HJ-NP-Za-km-z]{25,34}$/;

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

// ---- small protobuf helpers (field numbers above) ----

const last = (f, n) => f[n]?.[f[n].length - 1];
function num(f, n) {
  const v = last(f, n);
  if (v === undefined) return 0n;
  if (typeof v !== 'bigint' || v > U64) throw new Error('bad number in the node\'s answer');
  return v;
}
function addr(f, n) {
  const v = last(f, n);
  if (!(v instanceof Uint8Array) || v.length !== 25) return null;
  const a = base58Encode(v);
  return ADDRESS.test(a) ? a : null;
}

async function read(url, contract, entry, args, options) {
  const result = await rpc(url, 'chain.read_contract', { contract_id: contract, entry_point: entry, args: argsBase64(args) }, options);
  return decodeFields(base64ToBytes(result.result ?? ''));
}

/** A Few Pools' key order for a pair: the smaller address bytes first (its contract does the same). */
export async function afpOrder(tokenA, tokenB) {
  const [a, b] = [await addressBytes(tokenA), await addressBytes(tokenB)];
  for (let i = 0; i < 25; i += 1) if (a[i] !== b[i]) return a[i] < b[i] ? [tokenA, tokenB] : [tokenB, tokenA];
  throw new Error('a pair needs two different tokens');
}

// ---- events in the history ----

/** One A Few Pools liquidity event -> { account, tokenA, tokenB, amountA, amountB, shares, added } or null. */
export function decodeAfpLiquidity(data) {
  try {
    const f = decodeFields(base64ToBytes(data ?? ''));
    const e = { account: addr(f, 1), tokenA: addr(f, 2), tokenB: addr(f, 3), amountA: num(f, 4), amountB: num(f, 5), shares: num(f, 6), added: num(f, 7) === 1n };
    return e.account && e.tokenA && e.tokenB ? e : null;
  } catch {
    return null;
  }
}

/** A KoinDX core.mint_event / core.burn_event -> { who, amount0, amount1, added } or null. */
export function decodeKoindxLiquidity(name, data) {
  try {
    const f = decodeFields(base64ToBytes(data ?? ''));
    if (name === EVENTS.koindxMint) return addr(f, 1) ? { who: addr(f, 1), amount0: num(f, 2), amount1: num(f, 3), added: true } : null;
    if (name === EVENTS.koindxBurn) return addr(f, 1) ? { who: addr(f, 1), amount0: num(f, 3), amount1: num(f, 4), added: false } : null;
  } catch { /* not readable */ }
  return null;
}

// An LP token event (token.mint_event, token.burn_event, token.transfer_event; KCS layout) -> change for owner.
function lpChange(name, data, owner) {
  if (!/^token\.(mint|burn|transfer)(_event)?$/.test(name)) return 0n;
  let f;
  try {
    f = decodeFields(base64ToBytes(data ?? ''));
  } catch {
    return 0n;
  }
  if (/mint/.test(name)) return addr(f, 1) === owner ? num(f, 2) : 0n;
  if (/burn/.test(name)) return addr(f, 1) === owner ? -num(f, 2) : 0n;
  let change = 0n;
  if (addr(f, 1) === owner) change -= num(f, 3);
  if (addr(f, 2) === owner) change += num(f, 3);
  return change;
}

/**
 * Reads the address's newest history and sums what it put into and took out of each pool.
 * Returns { scanned, complete, available, afp: { 'a|b': flow }, koindx: { pair: flow } }, where
 * flow = { in: [a, b], out: [a, b], shares (net shares from the history), moved (shares moved other ways) }.
 */
export async function readFlows(url, owner, { afpContract = MAINNET.afp.contract, knownPairs = MAINNET.koindx.pairs, maxEntries = LIMITS.historyEntries, ...options } = {}) {
  const known = new Set(knownPairs);
  const out = { scanned: 0, complete: false, available: true, afp: {}, koindx: {} };
  const flow = () => ({ in: [0n, 0n], out: [0n, 0n], shares: 0n, moved: false });
  let before = null;
  try {
    while (out.scanned < maxEntries) {
      const page = await readHistoryPage(url, owner, { before, limit: Math.min(LIMITS.historyPage, maxEntries - out.scanned), ...options });
      out.scanned += page.items.length;
      for (const item of page.items) {
        if (item.kind !== 'tx' || item.reverted) continue;
        const pairsInTx = new Set(item.events.filter((e) => e.name === EVENTS.koindxMint || e.name === EVENTS.koindxBurn).map((e) => e.source));
        for (const e of item.events) {
          if (e.source === afpContract && e.name === EVENTS.afpLiquidity) {
            const ev = decodeAfpLiquidity(e.data);
            if (!ev || ev.account !== owner) continue;
            const key = `${ev.tokenA}|${ev.tokenB}`;
            const fl = (out.afp[key] ??= flow());
            const side = ev.added ? fl.in : fl.out;
            side[0] += ev.amountA;
            side[1] += ev.amountB;
            fl.shares += ev.added ? ev.shares : -ev.shares;
          } else if (e.source === afpContract && e.name === EVENTS.afpShares && e.impacted.includes(owner)) {
            // Shares handed to or from someone else: the history no longer explains the share alone.
            for (const key of Object.keys(out.afp)) out.afp[key].moved = true;
            out.afpMoved = true;
          } else if (e.name === EVENTS.koindxMint || e.name === EVENTS.koindxBurn) {
            const ev = decodeKoindxLiquidity(e.name, e.data);
            if (!ev || ev.who !== owner) continue;
            const fl = (out.koindx[e.source] ??= flow());
            const side = ev.added ? fl.in : fl.out;
            side[0] += ev.amount0;
            side[1] += ev.amount1;
          } else if (out.koindx[e.source] || pairsInTx.has(e.source) || known.has(e.source)) {
            // The pair's own LP token moving for this owner (minted, burned, sent).
            const change = lpChange(e.name, e.data, owner);
            if (change) (out.koindx[e.source] ??= flow()).shares += change;
          }
        }
      }
      if (page.next === null) {
        out.complete = true;
        break;
      }
      before = page.next;
    }
  } catch (error) {
    if (/does not keep account history/.test(String(error?.message))) out.available = false;
    else out.error = String(error?.message ?? error).slice(0, 160);
  }
  return out;
}

// ---- positions ----

/** One A Few Pools pair -> position (or null when the address holds no shares or the pool doesn't exist). */
export async function readAfpPosition(url, owner, [tokenA, tokenB], { contract = MAINNET.afp.contract, ...options } = {}) {
  const [a, b] = await afpOrder(tokenA, tokenB);
  const shares = num(await read(url, contract, ENTRY.getShares, encodeMessage([[1, await addressBytes(a)], [2, await addressBytes(b)], [3, await addressBytes(owner)]]), options), 1);
  if (shares === 0n) return null;
  const pool = await readAfpPool(url, [a, b], { contract, ...options });
  return pool && { ...pool, shares };
}

/** One A Few Pools pair -> { venue, id, contract, tokens, reserves, totalShares, feeBps }, or null when there is no such pool. */
export async function readAfpPool(url, [tokenA, tokenB], { contract = MAINNET.afp.contract, ...options } = {}) {
  const [a, b] = await afpOrder(tokenA, tokenB);
  const p = await read(url, contract, ENTRY.getPool, encodeMessage([[1, await addressBytes(a)], [2, await addressBytes(b)]]), options);
  if (num(p, 1) !== 1n) return null;
  const pa = addr(p, 2);
  const pb = addr(p, 3);
  if (!((pa === a && pb === b) || (pa === b && pb === a))) throw new Error('the A Few Pools pool reports different tokens than asked for');
  return { venue: 'afp', id: `afp:${pa}|${pb}`, contract, tokens: [pa, pb], reserves: [num(p, 4), num(p, 5)], totalShares: num(p, 8), feeBps: Number(num(p, 6)) };
}

/** One KoinDX pair contract -> position (or null when the address holds none of its LP token). */
export async function readKoindxPosition(url, owner, pair, options = {}) {
  const shares = num(await read(url, pair, ENTRY.balanceOf, encodeMessage([[1, await addressBytes(owner)]]), options), 1);
  if (shares === 0n) return null;
  const [t, r, s] = await Promise.all([
    read(url, pair, ENTRY.getTokens, new Uint8Array(0), options),
    read(url, pair, ENTRY.getReserves, new Uint8Array(0), options),
    read(url, pair, ENTRY.totalSupply, new Uint8Array(0), options),
  ]);
  const tokens = [addr(t, 1), addr(t, 2)];
  if (!tokens[0] || !tokens[1]) throw new Error('this KoinDX pair did not say which tokens it holds');
  return { venue: 'koindx', id: `koindx:${pair}`, contract: pair, tokens, reserves: [num(r, 2), num(r, 3)], totalShares: num(s, 1), shares, feeBps: 25 };
}

/**
 * Plain numbers for one position: { mine: [a, b] (the share's tokens now), valueSide (0 or 1), nowValue,
 * heldValue, diff, diffPct, compare: 'ok' | reason text }. All bigint raw units of the value token.
 */
export function comparePosition(pos, flow, { complete = true } = {}) {
  const [rA, rB] = pos.reserves;
  const mine = pos.totalShares > 0n ? [(pos.shares * rA) / pos.totalShares, (pos.shares * rB) / pos.totalShares] : [0n, 0n];
  const side = MAINNET.valueIn.indexOf(pos.tokens[0]) !== -1 && (MAINNET.valueIn.indexOf(pos.tokens[1]) === -1 || MAINNET.valueIn.indexOf(pos.tokens[0]) <= MAINNET.valueIn.indexOf(pos.tokens[1])) ? 0 : 1;
  const other = 1 - side;
  const rSide = pos.reserves[side];
  const rOther = pos.reserves[other];
  const worth = (amounts) => (rOther > 0n ? amounts[side] + (amounts[other] * rSide) / rOther : null);
  const out = { mine, valueSide: side, nowValue: worth(mine), heldValue: null, diff: null, diffPct: null, compare: 'ok' };
  if (!flow) out.compare = 'The history read shows no adding to this pool, so there is nothing to compare with.';
  else if (flow.moved) out.compare = 'Some pool shares were sent to or from this address, so its history alone does not explain them.';
  else if (flow.shares !== pos.shares) out.compare = complete
    ? 'The history does not explain every share held now (some came from or went to another address).'
    : 'Only the newest part of the history was read, and it does not explain every share held now.';
  else {
    const net = [flow.in[0] - flow.out[0], flow.in[1] - flow.out[1]];
    if (net[0] < 0n || net[1] < 0n) out.compare = 'More came out of this pool than went in, so "if you had just held" has no meaning here.';
    else {
      out.heldValue = worth(net);
      if (out.heldValue === null || out.nowValue === null || out.heldValue === 0n) out.compare = 'The pool is empty on one side, so there is no price to compare with.';
      else {
        out.diff = out.nowValue - out.heldValue;
        out.diffPct = Number((out.diff * 1000000n) / out.heldValue) / 10000;
      }
    }
  }
  return out;
}

/** Token symbols and decimals, read once per token. */
async function readTokens(url, addresses, options) {
  const info = {};
  await mapLimit([...new Set(addresses)], LIMITS.concurrency, async (a) => {
    try {
      const t = await readTokenInfo(url, a, options);
      const decimals = Number(t.decimals);
      info[a] = { address: a, symbol: String(t.symbol ?? '').replace(/[^A-Za-z0-9.]/g, '').slice(0, 12) || '?', decimals: Number.isInteger(decimals) && decimals <= 18 ? decimals : null };
    } catch {
      info[a] = { address: a, symbol: '?', decimals: null };
    }
  });
  return info;
}

// The same flow with its two tokens the other way round, to match a position that lists them that way.
const mirrored = (f) => f && { ...f, in: [f.in[1], f.in[0]], out: [f.out[1], f.out[0]] };

/**
 * Everything for one address. venues: { afp: { contract, pairs }, koindx: { pairs } } (mainnet by default).
 * Returns { owner, positions: [{ ...position, words }], history, notes }.
 */
export async function readPositions({ url, owner, venues = MAINNET, onProgress = () => {}, fetchFn = globalThis.fetch, timeoutMs = 15_000 }) {
  const who = await checkAddress(owner);
  const options = { fetchFn, timeoutMs };
  const notes = [];
  onProgress({ step: 'history' });
  const history = await readFlows(url, who, { afpContract: venues.afp.contract, knownPairs: venues.koindx.pairs, ...options });
  if (!history.available) notes.push('This node keeps no wallet history, so only the main pairs were checked and nothing can be compared with holding.');
  else if (history.error) notes.push(`The history could not be read to the end (${history.error}).`);
  else if (!history.complete) notes.push(`Only the newest ${history.scanned} history entries were read.`);

  const afpPairs = new Map();
  for (const [a, b] of venues.afp.pairs) afpPairs.set([a, b].sort().join('|'), [a, b]);
  for (const key of Object.keys(history.afp)) afpPairs.set(key.split('|').sort().join('|'), key.split('|'));
  const koindxPairs = [...new Set([...venues.koindx.pairs, ...Object.keys(history.koindx)])].filter((p) => ADDRESS.test(p));
  const jobs = [...[...afpPairs.values()].map((pair) => ({ venue: 'afp', pair })), ...koindxPairs.map((pair) => ({ venue: 'koindx', pair }))].slice(0, LIMITS.pairs);
  if (afpPairs.size + koindxPairs.length > LIMITS.pairs) notes.push(`Only ${LIMITS.pairs} pools were checked.`);

  onProgress({ step: 'pools', total: jobs.length });
  const found = [];
  await mapLimit(jobs, LIMITS.concurrency, async (job) => {
    try {
      const pos = job.venue === 'afp'
        ? await readAfpPosition(url, who, job.pair, { contract: venues.afp.contract, ...options })
        : await readKoindxPosition(url, who, job.pair, options);
      if (pos) found.push(pos);
    } catch (e) {
      notes.push(`${job.venue === 'afp' ? 'An A Few Pools pool' : `KoinDX pair ${job.pair}`} could not be read: ${String(e?.message ?? e).slice(0, 120)}`);
    }
  });
  const tokens = await readTokens(url, found.flatMap((p) => p.tokens), options);
  const positions = found.map((pos) => {
    const flow = pos.venue === 'afp'
      ? history.afp[`${pos.tokens[0]}|${pos.tokens[1]}`] ?? mirrored(history.afp[`${pos.tokens[1]}|${pos.tokens[0]}`])
      : history.koindx[pos.contract];
    const cmp = comparePosition(pos, history.available ? flow : null, { complete: history.complete });
    return { ...pos, symbols: pos.tokens.map((t) => tokens[t]), ...cmp, words: describePosition(pos, cmp, pos.tokens.map((t) => tokens[t])) };
  });
  // A Few Pools first, then KoinDX; bigger share first.
  positions.sort((x, y) => (x.venue === y.venue ? Number(y.shares * 10000n / (y.totalShares || 1n)) - Number(x.shares * 10000n / (x.totalShares || 1n)) : x.venue === 'afp' ? -1 : 1));
  return { owner: who, positions, history: { scanned: history.scanned, complete: history.complete, available: history.available }, notes };
}

// ---- plain words ----

/** "1234567.5" -> "1,234,567.5": commas in the whole part only, so big amounts are easy to read. */
export function withCommas(text) {
  const [whole, frac] = String(text).split('.');
  const sign = whole.startsWith('-') ? '-' : '';
  const digits = sign ? whole.slice(1) : whole;
  if (!/^\d+$/.test(digits)) return String(text);
  const grouped = digits.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${sign}${grouped}${frac !== undefined ? `.${frac}` : ''}`;
}

const amount = (raw, t) => (t?.decimals === null || t?.decimals === undefined ? `${withCommas(String(raw))} units` : `${withCommas(formatAmount(raw, t.decimals))} ${t.symbol}`);

/** { title, lines, verdict: good|bad|none } for one position. */
export function describePosition(pos, cmp, symbols) {
  const venue = pos.venue === 'afp' ? 'A Few Pools' : 'KoinDX';
  const title = `${symbols[0]?.symbol ?? '?'} / ${symbols[1]?.symbol ?? '?'} on ${venue}`;
  const pct = pos.totalShares > 0n ? Number((pos.shares * 1000000n) / pos.totalShares) / 10000 : 0;
  const lines = [
    `Your share: ${pct < 0.0001 ? 'under 0.0001' : pct}% of the pool.`,
    `Worth now: ${amount(cmp.mine[0], symbols[0])} + ${amount(cmp.mine[1], symbols[1])}.`,
  ];
  const vt = symbols[cmp.valueSide];
  let verdict = 'none';
  if (cmp.compare === 'ok') {
    lines.push(`At today's price: ${amount(cmp.nowValue, vt)} in the pool, vs ${amount(cmp.heldValue, vt)} if you had just held what you put in.`);
    verdict = cmp.diff >= 0n ? 'good' : 'bad';
    const p = Math.abs(cmp.diffPct);
    const pctText = p < 0.01 ? 'under 0.01%' : `${p.toFixed(2)}%`;
    lines.push(cmp.diff >= 0n
      ? `You are ${amount(cmp.diff, vt)} (${pctText}) ahead of holding: fees earned beat the price move.`
      : `You are ${amount(-cmp.diff, vt)} (${pctText}) behind holding: the price moved more than fees made up.`);
  } else {
    lines.push(`Compared with holding: can't tell. ${cmp.compare}`);
  }
  return { title, lines, verdict };
}
