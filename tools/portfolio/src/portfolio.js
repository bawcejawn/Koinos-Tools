// Portfolio: every token one or more Koinos wallets hold, added up, with what it is worth in KOIN and
// in US dollars, read from the chain itself.
//
//  - Which tokens: KOIN, VHP and the bridged tokens on mainnet, every token the wallets' history
//    touched (the wallet scanner's readActivity), and any typed in.
//  - Balances: balance_of on each token, for each wallet (read only).
//  - Prices: each token's KOIN pool on A Few Pools and on KoinDX (the deeper one sets the price), and
//    the KOIN price in dollars from the KOIN price tool (A Few Pools and KoinDX dollar pools, combined
//    with the fair price tool's weighted median, so one small pool cannot set the price).
//  - Honest values: the pool price AND what selling all of it there would really pay; thin pools are
//    flagged; copies of real tokens are never counted.
//
// READ ONLY. Nothing here signs or sends anything, and no key is ever used or asked for. Every node
// call goes through the read-only helpers of the other tools (each refuses methods not on its own
// READ_METHODS list). No koilib, no dependencies: runs in Node 22+ and in the browser.
//
// Everything read from the chain (symbols, names) is data: pages show it with textContent only.

import {
  MAINNET_CHAIN_ID, buildKnowledge, checkFiles, formatAmount, readActivity, readBalance, readTokenInfo, KNOWN_APPS,
} from '../../wallet-scanner/src/scanner.js';
import { checkToken, tierOf } from '../../token-list/src/token-list.js';
import { MAINNET as SWAP_MAINNET } from '../../swap-quote/src/venues.js';
import { readKoindxPair, rpc as swapRpc } from '../../swap-quote/src/chain.js';
import { cpmmQuote } from '../../swap-quote/src/amm.js';
import { aggregate } from '../../twap-price/src/aggregate.js';
import { addressBytes, mapLimit } from '../../upgrade-transparency/src/upgrades.js';
import { isMainnetChainId } from '../../kit/src/chain-id.js';
import { readAfpPool } from '../../pool-depth/src/depth.js';
import { AFP_POOL_CONTRACT } from '../../twap-price/src/sources.js';
import { readKoinUsd } from '../../koin-usd-price/src/price.js';
import { DOLLARS_OK, NO_DOLLARS_WHY } from '../../koin-usd-price/src/dollars.js';
import { spamReasons } from './spam.js';

export { MAINNET_CHAIN_ID, formatAmount };

export const LIMITS = Object.freeze({
  owners: 10, // wallets added up in one portfolio
  tokens: 60, // tokens checked
  historyEntries: 1000, // newest history entries read per wallet to find its tokens
  concurrency: 4,
});

export const KOIN = '19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK';
export const VHP = '12Y5vW6gk8GceH53YfRkRre2Rrcsgw7Naq';

// Mainnet facts, from the swap and quote tool (read from the chain on 2026-12-05).
export const MAINNET = Object.freeze({
  // Checked for every wallet, even when its history shows nothing.
  baseTokens: Object.freeze(SWAP_MAINNET.tokens.map((t) => t.address)),
  // Made to stand for US dollar coins: worth one dollar each while their bridge works (koin-usd-price/src/dollars.js).
  dollarTokens: Object.freeze(SWAP_MAINNET.tokens.filter((t) => /^vUSD[TC]$/.test(t.symbol)).map((t) => t.address)),
  koindx: SWAP_MAINNET.koindx,
  nodes: SWAP_MAINNET.nodes,
});

// A pool holding less than this much KOIN is "thin": one small trade can move its price a lot.
export const THIN_KOIN = 10_000n * 10n ** 8n;
// Selling all of a token in its pool paying less than this share of the pool price is worth saying.
export const IMPACT_NOTE_PCT = 5;

const E8 = 10n ** 8n;
const isAddressText = (v) => typeof v === 'string' && /^1[1-9A-HJ-NP-Za-km-z]{25,34}$/.test(v);

/** Checks the wallets and extra tokens typed in. Returns { owners, tokens } or throws a plain message. */
export async function checkInput(ownersText, tokensText = '') {
  const split = (text) => String(text ?? '').split(/[\s,;]+/).filter(Boolean);
  const owners = [];
  for (const o of split(ownersText)) {
    try {
      await addressBytes(o);
    } catch {
      throw new Error(`"${o.slice(0, 40)}" is not a valid Koinos address (check for a typo).`);
    }
    if (!owners.includes(o)) owners.push(o);
  }
  if (!owners.length) throw new Error('Type or paste at least one wallet address (it starts with 1).');
  if (owners.length > LIMITS.owners) throw new Error(`At most ${LIMITS.owners} wallets at once, please.`);
  const tokens = [];
  for (const t of split(tokensText)) {
    try {
      await addressBytes(t);
    } catch {
      throw new Error(`"${t.slice(0, 40)}" is not a token address.`);
    }
    if (!tokens.includes(t)) tokens.push(t);
  }
  if (tokens.length > 50) throw new Error('At most 50 extra tokens, please.');
  return { owners, tokens };
}

/**
 * Which tokens to check: base tokens (mainnet), tokens in each wallet's history, and extras.
 * Returns { tokens: [address], coverage: [{ owner, scanned, complete, available, error? }] }.
 */
export async function findTokens(url, owners, { onMainnet = true, extraTokens = [], maxEntries = LIMITS.historyEntries, ...options } = {}) {
  const found = new Set(onMainnet ? MAINNET.baseTokens : []);
  for (const t of extraTokens) found.add(t);
  const coverage = [];
  for (const owner of owners) {
    const a = await readActivity(url, owner, { maxEntries, ...options });
    for (const t of a.tokens) found.add(t);
    for (const t of a.approved) found.add(t);
    coverage.push({ owner, scanned: a.scanned, complete: a.complete, available: a.available, ...(a.error ? { error: a.error } : {}) });
  }
  return { tokens: [...found].filter(isAddressText).slice(0, LIMITS.tokens), coverage, capped: found.size > LIMITS.tokens };
}

/**
 * Balances of each token for each wallet. knowledge: the wallet scanner's buildKnowledge (for the
 * token list). Returns [{ address, symbol, decimals, check, balances: { owner: bigint }, total, error? }]
 * for tokens with a balance, plus tokens that could not be read (with error).
 */
export async function readHoldings(url, owners, tokens, knowledge, options = {}) {
  const rows = await mapLimit(tokens, LIMITS.concurrency, async (address) => {
    const listed = knowledge.tokenList?.tokens.find((t) => t.address === address) ?? null;
    let info = listed ? { symbol: listed.symbol, decimals: listed.decimals, name: listed.name } : null;
    let said;
    const row = { address, balances: {}, total: 0n };
    try {
      if (!info) {
        const read = await readTokenInfo(url, address, options);
        said = read.symbol; // compared as the chain gave it: a "?" would hide a look-alike letter
        info = { symbol: String(read.symbol ?? '').replace(/[^\x20-\x7e]/g, '?').slice(0, 16) || '?', decimals: Number(read.decimals), name: String(read.name ?? '').slice(0, 60) };
      }
      for (const owner of owners) {
        const b = await readBalance(url, address, owner, options);
        row.balances[owner] = b;
        row.total += b;
      }
    } catch (e) {
      row.error = String(e?.message ?? e).slice(0, 160);
    }
    Object.assign(row, {
      symbol: info?.symbol ?? null,
      name: info?.name ?? null,
      decimals: Number.isInteger(info?.decimals) && info.decimals >= 0 && info.decimals <= 18 ? info.decimals : null,
      check: knowledge.tokenList ? checkToken(knowledge.tokenList, { address, symbol: said ?? info?.symbol }) : null,
      tier: listed ? tierOf(listed) : null,
    });
    return row;
  });
  return rows.filter((r) => r.error || r.total > 0n);
}

// A pool that could not be read, in plain words: a node's own error text says nothing to the reader.
const unread = (venue, token) => `The ${venue} pool of ${token} could not be read, so its price may be missing. Try again in a minute.`;

/**
 * Prices (mainnet). call = the swap and quote tool's read-only rpc caller. afp = { url, options } also
 * reads A Few Pools (each token's KOIN pool there, and the KOIN price in dollars from the KOIN price
 * tool); the deeper of a token's two pools sets its price. Without afp, KoinDX only.
 * Returns { pools: { token: pool }, koinUsd: { price, thin, sources } | null, problems: [text] }.
 */
export async function readPrices(call, tokens, { koindx = MAINNET.koindx, dollarTokens = MAINNET.dollarTokens, afp = null } = {}) {
  const pools = {};
  const problems = [];
  const wanted = [...new Set([...tokens, ...dollarTokens])].filter((t) => t !== KOIN);
  await mapLimit(wanted, LIMITS.concurrency, async (token) => {
    const found = [];
    const failed = [];
    try {
      const pool = await readKoindxPair(call, { periphery: koindx.periphery, tokenA: token, tokenB: KOIN, names: koindx.names, feeBps: koindx.feeBps });
      if (pool && pool.reserveA > 0n && pool.reserveB > 0n) found.push(pool);
    } catch {
      failed.push(unread('KoinDX', token));
    }
    if (afp) {
      try {
        const p = await readAfpPool(afp.url, { afp: AFP_POOL_CONTRACT, koin: KOIN, token }, afp.options);
        if (p && p.koin > 0n && p.other > 0n) found.push(afpPool(p));
      } catch {
        failed.push(unread('A Few Pools', token));
      }
    }
    if (found.length) pools[token] = found.reduce((best, p) => (sidesOf(p).koin > sidesOf(best).koin ? p : best));
    else problems.push(...failed); // a pool that could not be read only matters when no other pool was found
  });
  // KOIN in dollars: each dollar pool's price, weighted by the dollars in it.
  const sources = [];
  for (const t of dollarTokens) {
    const p = pools[t];
    if (!p) continue;
    const { koin, other } = sidesOf(p);
    sources.push({ id: p.address, label: `${p.venue === 'afp' ? 'A Few Pools' : 'KoinDX'} KOIN/${t === dollarTokens[0] ? 'vUSDT' : 'vUSDC'}`, price: Number(other) / Number(koin), weight: (2 * Number(other)) / 1e8 });
  }
  let agg = aggregate(sources);
  if (afp) {
    try {
      const fair = await readKoinUsd({ url: afp.url, ...afp.options });
      if (fair.price !== null) agg = { price: fair.price, thin: fair.thin, sources: fair.sources.filter((x) => x.used) };
    } catch {
      // keep the price from the pools read above
    }
  }
  return { pools, koinUsd: agg ? { price: agg.price, thin: agg.thin, sources: agg.sources } : null, problems };
}

// A Few Pools' KOIN pool (pool depth's reader) in the swap and quote tool's pool shape, so the same
// math values it. Its fee is taken as 0.3%, so "selling all of it" is an estimate there.
function afpPool(p) {
  return { id: p.id, kind: 'cpmm', venue: 'afp', model: 'uniswap-v2', feeBps: 30, address: p.contract, tokenA: KOIN, tokenB: p.token, reserveA: p.koin, reserveB: p.other };
}

// A pool's reserves as { koin, other } (8-decimal KOIN; the other token's raw units).
function sidesOf(pool) {
  return pool.tokenA === KOIN ? { koin: pool.reserveA, other: pool.reserveB } : { koin: pool.reserveB, other: pool.reserveA };
}

const venueName = (pool) => (pool.venue === 'afp' ? 'A Few Pools' : 'KoinDX');

const isCopy = (row) => row.check?.status === 'known-lookalike' || row.check?.status === 'lookalike';

/**
 * Values each holding. Returns { rows, totals } where each row adds
 *   koinValue (bigint, KOIN raw units at the pool price), sellKoin (what selling all of it pays),
 *   impactPct, usd (number or null), counted (in the total?), notes: [{ level, text }].
 * totals = { koin (bigint), sellKoin (bigint: selling each counted token alone, now), usd (number|null),
 *           uncounted (number of rows left out) }.
 *
 * Anyone can make a token, send it to a wallet and give it a tiny pool with any price they like. So an unverified
 * token counts for what selling all of it would really pay, never for the pool price; and junk (spam.js: fake names,
 * web addresses, bait words, scam reports) counts for nothing unless the person said "Not junk" (notSpam).
 */
export function valueHoldings(holdings, prices = null, { reports = new Map(), notSpam = new Set() } = {}) {
  const rows = [];
  let koinTotal = 0n;
  let sellTotal = 0n;
  let usdTotal = 0;
  let uncounted = 0;
  let usdMissing = false; // a counted token with no dollar value: a dollar total would be too low
  const koinUsd = prices?.koinUsd?.price ?? null;
  const dollarTokens = prices && prices.dollars !== false ? MAINNET.dollarTokens : []; // false: they may not be worth $1
  for (const h of holdings) {
    const row = { ...h, koinValue: null, sellKoin: null, impactPct: null, usd: null, counted: false, notes: [] };
    if (h.error) {
      row.notes.push({ level: 'warning', text: `Could not read this token (${h.error}).` });
      uncounted += 1;
      rows.push(row);
      continue;
    }
    if (isCopy(h)) {
      const real = h.check.real ?? h.check.lookalike;
      row.notes.push({ level: 'danger', text: `A copy of ${real?.symbol ?? 'a real token'}, not the real one. Likely worthless: not counted.` });
      uncounted += 1;
      rows.push(row);
      continue;
    }
    if (!notSpam.has(h.address) && spamReasons(h, { reports }).length) {
      row.notes.push({ level: 'info', text: 'Looks like junk, so it is not counted.' });
      uncounted += 1;
      rows.push(row);
      continue;
    }
    // No check at all means the token list did not load: then nothing is known to be real, so nothing counts as if it were.
    const verified = h.address === KOIN || h.check?.status === 'verified';
    if (h.address === KOIN) {
      row.koinValue = h.total;
      row.sellKoin = h.total;
    } else if (prices?.pools?.[h.address]) {
      const pool = prices.pools[h.address];
      const { koin, other } = sidesOf(pool);
      row.koinValue = (h.total * koin) / other;
      try {
        row.sellKoin = cpmmQuote(pool, h.address, h.total).amountOut;
      } catch {
        row.sellKoin = 0n;
      }
      if (row.koinValue > 0n) {
        row.impactPct = Number(((row.koinValue - row.sellKoin) * 10000n) / row.koinValue) / 100;
        if (row.impactPct >= IMPACT_NOTE_PCT) {
          row.notes.push({ level: 'warning', text: row.sellKoin === 0n
            ? 'The pool is too small to buy all of it.'
            : `Selling all of it there would pay about ${formatKoin(row.sellKoin)} (${row.impactPct.toFixed(1)}% less than the pool price).` });
        }
      }
      if (koin < THIN_KOIN) row.notes.push({ level: 'warning', text: `Its ${venueName(pool)} pool holds only ${formatAmount(koin, 8)} KOIN: one small trade can move this price a lot.` });
      if (!verified && row.sellKoin < row.koinValue) row.koinValue = row.sellKoin;
    } else if (!dollarTokens.includes(h.address)) {
      row.notes.push({ level: 'info', text: prices ? 'No pool with KOIN on A Few Pools or KoinDX, so no price.' : 'No prices on this network.' });
    }
    if (dollarTokens.includes(h.address) && h.decimals !== null) {
      row.usd = Number(h.total) / 10 ** h.decimals;
    } else if (row.koinValue !== null && koinUsd !== null) {
      row.usd = (Number(row.koinValue) / 1e8) * koinUsd;
    }
    if (row.koinValue !== null) {
      row.counted = true;
      koinTotal += row.koinValue;
      sellTotal += row.sellKoin ?? 0n;
      if (row.usd !== null) usdTotal += row.usd;
      else if (row.koinValue > 0n) usdMissing = true;
      if (!verified) row.notes.push({ level: 'info', text: 'Not a verified token: its price comes from a pool anyone can make, so it counts for what selling all of it would pay.' });
    } else if (row.usd !== null) {
      // A dollar coin with no KOIN pool: it still counts in the dollar total.
      row.counted = true;
      usdTotal += row.usd;
      row.notes.push({ level: 'info', text: 'Counted in dollars only (no pool with KOIN).' });
    } else {
      uncounted += 1;
    }
    rows.push(row);
  }
  rows.sort((a, b) => (b.usd ?? -1) - (a.usd ?? -1) || Number((b.koinValue ?? -1n) - (a.koinValue ?? -1n)));
  return { rows, totals: { koin: koinTotal, sellKoin: sellTotal, usd: !usdMissing && rows.some((r) => r.counted) ? usdTotal : null, uncounted } };
}

/**
 * The whole portfolio. files = { tokenList, sourceIndex, watchlist } (loadSiteFiles of the wallet
 * scanner). Prices are read only on Koinos mainnet. Returns
 * { chainId, owners, rows, totals, koinUsd, noDollars, coverage, notes }. noDollars: why there is no dollar value (then
 * koinUsd, totals.usd and every row's usd are null), or null when there is one.
 */
export async function readPortfolio({ url, owners, files = {}, notes = [], notSpam = new Set(), extraTokens = [], chainId, dollarsOk = DOLLARS_OK, onProgress = () => {}, fetchFn = globalThis.fetch, timeoutMs = 15_000 }) {
  if (!Array.isArray(owners) || !owners.length || owners.length > LIMITS.owners) throw new Error(`Give 1 to ${LIMITS.owners} wallets.`);
  for (const o of owners) await addressBytes(o);
  const options = { fetchFn, timeoutMs };
  const onMainnet = isMainnetChainId(chainId);
  const checked = checkFiles(files);
  const knowledge = buildKnowledge({ chainId, ...checked.files, apps: KNOWN_APPS, notes: [...notes, ...checked.notes] });
  onProgress({ step: 'history' });
  const found = await findTokens(url, owners, { onMainnet, extraTokens, ...options });
  onProgress({ step: 'balances', total: found.tokens.length });
  const holdings = await readHoldings(url, owners, found.tokens, knowledge, options);
  let prices = null;
  const out = { chainId, owners, coverage: found.coverage, notes: [...knowledge.notes] };
  if (onMainnet) {
    onProgress({ step: 'prices' });
    const call = swapRpc([url], { timeoutMs, fetchFn });
    prices = await readPrices(call, holdings.map((h) => h.address), { afp: { url, options } });
    for (const p of prices.problems) out.notes.push(`A price could not be read: ${p}`);
    if (!prices.koinUsd) out.notes.push('The KOIN price in dollars could not be read, so dollar values are left out.');
    else if (prices.koinUsd.thin) out.notes.push(THIN_PRICE_NOTE);
  } else {
    out.notes.push('This is not Koinos mainnet, so there are no prices: balances only.');
  }
  const noDollars = prices && !dollarsOk ? `The value is in KOIN, with no dollar value for now. ${NO_DOLLARS_WHY}` : null;
  if (noDollars) {
    prices = { ...prices, koinUsd: null, dollars: false };
    out.notes = out.notes.filter((n) => !n.startsWith('The KOIN price in dollars')); // nothing here rests on that price
  }
  if (found.capped) out.notes.push(`Only the first ${LIMITS.tokens} tokens were checked.`);
  for (const c of found.coverage) {
    if (!c.available) out.notes.push(`This node keeps no wallet history, so only well-known and typed-in tokens were checked for ${c.owner}.`);
    else if (!c.complete) out.notes.push(`Only the newest ${c.scanned} history entries of ${c.owner} were read to find its tokens. Type in any token that is missing.`);
  }
  return revalue({ ...out, holdings, prices, koinUsd: prices?.koinUsd ?? null, noDollars, reports: knowledge.reports }, notSpam);
}

/** The same portfolio with its rows and totals worked out again (after "Not junk"): nothing is read from the node. */
export function revalue(portfolio, notSpam = new Set()) {
  const { rows, totals } = valueHoldings(portfolio.holdings, portfolio.prices, { reports: portfolio.reports, notSpam });
  return { ...portfolio, rows, totals };
}

// ---- small helpers for pages ----

export function formatUsd(n) {
  if (n === null || n === undefined || !Number.isFinite(n)) return '–';
  if (n > 0 && n < 0.01) return '< $0.01';
  return `$${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

// A price per token in dollars: cents for $1 and up, three significant digits below that.
export function formatUsdPrice(n) {
  if (n === null || n === undefined || !Number.isFinite(n) || n <= 0) return '–';
  return n >= 1 ? formatUsd(n) : `$${Number(n.toPrecision(3))}`;
}

/** Thousands commas for people to read: "123733.4333 KOIN" -> "123,733.4333 KOIN". */
export const withCommas = (text) => String(text).replace(/^\d+/, (whole) => BigInt(whole).toLocaleString('en-US'));

/** A dollar value for a big tile: no cents from $1,000, so it fits one line on a phone. */
export const formatUsdShort = (n) => (n >= 1000 ? `$${Math.round(n).toLocaleString('en-US')}` : formatUsd(n));

export const THIN_PRICE_NOTE = 'The KOIN price in dollars comes from little money in the pools: treat it as rough.';

/** A KOIN amount for a big number tile, with no unit: 100.05, 123,733. Tiny amounts keep their digits. */
export function formatKoinShort(raw) {
  const v = BigInt(raw ?? 0n);
  if (v < E8) return formatKoin(v).replace(' KOIN', '');
  const digits = v >= 1000n * E8 ? 0 : 2;
  const unit = 10n ** BigInt(8 - digits);
  return withCommas(formatAmount((v + unit / 2n) / unit, digits));
}

// KOIN raw units -> short text (at most 4 decimals, more for tiny amounts).
export function formatKoin(raw) {
  if (raw === null || raw === undefined) return '–';
  const v = BigInt(raw);
  if (v > 0n && v < E8 / 10000n) return `${formatAmount(v, 8)} KOIN`;
  const rounded = (v + 5000n) / 10000n; // to 4 decimals
  return withCommas(`${formatAmount(rounded, 4)} KOIN`);
}

/**
 * What the result means, in one or two helpful sentences: what the number is, then where most of it sits.
 * It explains and never warns (Carl, 2026-12-31); a fake or risky token has its own Careful line on the page.
 */
export function portfolioSays({ onMainnet, wallets = 1, tokens = 0, koin = 0n, top = null }) {
  const where = wallets === 1 ? 'this wallet' : `these ${wallets} wallets`;
  if (!tokens) return `There are no tokens in ${where} right now.`;
  if (!onMainnet) return `These are the tokens in ${where} now. This network has no prices, so there is no value to show.`;
  if (koin <= 0n) return `These are the tokens in ${where} now. None of them has a pool price yet, so there is no value to show.`;
  const what = `This is the estimated value of all the tokens in ${where}, at today's pool prices.`;
  if (!top || tokens === 1) return what;
  const tenths = Number((top.koinValue * 1000n) / koin);
  if (tenths < 500) return `${what} It is spread over several tokens.`;
  return `${what} Most of it (${tenths / 10}%) is ${top.symbol ?? 'one token'}.`;
}
