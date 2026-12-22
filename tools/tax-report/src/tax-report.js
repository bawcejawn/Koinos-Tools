// Yearly tax report (item 79): every buy, sell, swap, payment and block reward of one Koinos wallet in one year, as
// two spreadsheets: one for a person or an accountant, and one in Koinly's "universal" format for tax apps.
// READ ONLY: it reads the wallet's public history (the wallet history tool's reads and words); nothing is signed.
//
// Prices: a trade against KOIN carries its own price (how much KOIN went the other way), so that is given as the
// value in KOIN. Dollar prices are left to the tax app (Koinly prices KOIN itself); we never guess one.
// Koinos only: other chains are left to tax apps that already cover them. This is not tax advice.
//
// Pure functions (no network) plus collectYear, which pages through history it is given. Node.js 22+ and browsers.

import { VHP, csvCell, KOIN, netMoves } from '../../wallet-history/src/history.js';
import { isSpamItem, spamReasons } from '../../portfolio/src/spam.js';

export const LIMITS = Object.freeze({ maxEntries: 5000, firstYear: 2022, dateTries: 3 });
export const KOINLY_COLUMNS = Object.freeze(['Date', 'Sent Amount', 'Sent Currency', 'Received Amount', 'Received Currency', 'Fee Amount', 'Fee Currency', 'Net Worth Amount', 'Net Worth Currency', 'Tag', 'Description', 'TxHash']);
export const PLAIN_COLUMNS = Object.freeze(['date (UTC)', 'type', 'sent', 'sent token', 'received', 'received token', 'value in KOIN', 'what happened', 'transaction']);
export const TYPE_WORDS = Object.freeze({
  trade: 'Swap or trade', withdrawal: 'Sent', deposit: 'Received', reward: 'Block reward', airdrop: 'Received new tokens',
  gain: 'Gained in a loop trade', loss: 'Lost in a loop trade',
  'pool-in': 'Put into a pool', 'pool-out': 'Taken out of a pool',
});

/** The year as [start, end) in milliseconds, UTC. */
export function yearRange(year) {
  const y = Number(year);
  const now = new Date().getUTCFullYear();
  if (!Number.isInteger(y) || y < LIMITS.firstYear || y > now) throw new Error(`Pick a year from ${LIMITS.firstYear} to ${now}.`);
  return [Date.UTC(y, 0, 1), Date.UTC(y + 1, 0, 1)];
}

/**
 * Pages through a wallet's history, newest first, until it is older than the year. loadPage(before) returns
 * { items, next } (wallet history's loadHistory). Returns { items in the year, complete, capped, undated }.
 * complete: the whole year was read. capped: stopped at the limit. undated: entries the node could not date.
 * redate(items) asks the node for the missing dates again (wallet history's addTimes): a busy node often answers on
 * the second try, and an entry without a date would be missing from the report.
 */
export async function collectYear(loadPage, year, { maxEntries = LIMITS.maxEntries, onProgress = () => {}, redate = null, wait = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
  const [start, end] = yearRange(year);
  const items = [];
  let read = 0;
  let undated = 0;
  let before = null;
  for (;;) {
    const page = await loadPage(before);
    read += page.items.length;
    for (let n = 1; redate && n <= LIMITS.dateTries && page.items.some((i) => i.kind === 'tx' && i.id && !i.time); n += 1) {
      await wait(1500 * n);
      await redate(page.items);
    }
    let older = false;
    for (const i of page.items) {
      if (!i.time) {
        undated += 1;
        continue;
      }
      if (i.time < start) older = true;
      else if (i.time < end) items.push(i);
    }
    onProgress({ read, found: items.length });
    if (older || page.next === null) return { items, complete: true, capped: false, undated };
    if (read >= maxEntries) return { items, complete: false, capped: true, undated };
    before = page.next;
  }
}

const amountText = (m) => {
  const d = m.token?.decimals;
  if (d === null || d === undefined) return String(m.amount);
  const neg = m.amount < 0n;
  const v = neg ? -m.amount : m.amount;
  const s = v.toString().padStart(d + 1, '0');
  const whole = s.slice(0, s.length - d);
  const frac = d ? s.slice(-d).replace(/0+$/, '') : '';
  return `${neg ? '-' : ''}${whole}${frac ? `.${frac}` : ''}`;
};
const symbolText = (token) => String(token?.symbol ?? '').replace(/[^A-Za-z0-9.-]/g, '').slice(0, 16) || `unknown token ${String(token?.address ?? '').slice(0, 8)}`;
// A token whose decimals nobody could read has no real amount: raw units in a tax file would be wildly wrong.
const readable = (token) => Number.isInteger(token?.decimals);

// Names for the plain file. Anyone can make a token called KOIN, so when two tokens share a name, or a token copies a
// real one, its address is added: "KOIN (1AbCdE…)".
function namesFor(moves) {
  const bySymbol = new Map();
  for (const { token } of moves) {
    const s = symbolText(token);
    bySymbol.set(s, (bySymbol.get(s) ?? new Set()).add(token?.address ?? ''));
  }
  return (token) => {
    const s = symbolText(token);
    const real = token?.address === KOIN || token?.address === VHP || token?.check?.status === 'verified';
    const copy = !real && (/^(koin|vhp)$/i.test(s) || /lookalike/.test(token?.check?.status ?? ''));
    return copy || (!real && bySymbol.get(s).size > 1) ? `${s} (${String(token?.address ?? '').slice(0, 6)}…)` : s;
  };
}

// In a pool deposit or withdrawal, one token on one side is the pool share (KoinDX). Tax apps want one trade per coin,
// each against its part of the shares: amounts split evenly, the last one takes what is left over.
function splitShares(share, count) {
  const part = share.amount / BigInt(count);
  return Array.from({ length: count }, (_, i) => ({ token: share.token, amount: i === count - 1 ? share.amount - part * BigInt(count - 1) : part }));
}

/**
 * One row per thing a tax app counts, from described history items (item.words from wallet history):
 * { time, type, sent, received, koinValue, label, description, tx }. Failed transactions, approvals and
 * entries with nothing moved are left out (they move nothing). Moves of the same token inside one trade are added up
 * first (a swap split over two routes, change handed back), so a trade is never also counted as income.
 * skipJunk: leave out junk tokens that were only sent to the wallet (reports, notSpam: see portfolio/src/spam.js).
 */
export function taxRows(items, { skipJunk = false, reports = new Map(), notSpam = new Set() } = {}) {
  const rows = [];
  const real = items.filter((i) => i.words && !i.words.failed && i.words.moves?.length);
  // A token the wallet also sent or sold is not left out: a sale with no receipt would look like coins from nowhere.
  const used = new Set(real.flatMap((i) => i.words.moves).filter((m) => m.direction === 'out').map((m) => m.token?.address).filter(Boolean));
  const wanted = new Set([...notSpam, ...used]);
  const kept = real.filter((i) => !(skipJunk && isSpamItem(i.words, { reports, notSpam: wanted })));
  const nameOf = namesFor(kept.flatMap((i) => i.words.moves));
  const side = (m) => (m ? { amount: readable(m.token) ? amountText(m) : '', symbol: nameOf(m.token), address: m.token?.address ?? '', raw: m.amount, token: m.token } : null);
  const koinIn = (...moves) => {
    const m = moves.find((x) => x?.token?.address === KOIN);
    return m ? amountText(m) : '';
  };
  for (const i of [...kept].sort((a, b) => a.time - b.time)) {
    const w = i.words;
    const base = { time: i.time, description: String(w.title ?? '').slice(0, 200), tx: i.id ?? (i.kind === 'block' ? `block ${i.height}` : '') };
    const add = (type, out, got, label = '', koinValue = koinIn(out, got)) => rows.push({ ...base, type, sent: side(out), received: side(got), koinValue, label });
    // Coins sent to someone in the same transaction as a trade are a payment of their own, not part of its price.
    for (const m of w.moves.filter((x) => x.payment)) add('withdrawal', m, null);
    const moves = w.moves.filter((m) => !m.payment);
    const outs = moves.filter((m) => m.direction === 'out');
    const ins = moves.filter((m) => m.direction === 'in');
    if (w.tags.includes('block')) {
      for (const m of ins) add('reward', null, m, 'mining');
      for (const m of outs) add('withdrawal', m, null, 'cost');
      continue;
    }
    const net = netMoves(moves);
    if (w.tags.includes('liquidity')) {
      // Money put into or taken out of a liquidity pool: not a payment. Koinly's "liquidity in" and "liquidity out"
      // are only for trades against a pool-share token; A Few Pools has none, so those rows carry no tag.
      const added = w.tags.includes('liquidity-in');
      const type = added ? 'pool-in' : 'pool-out';
      const [coins, shares] = added ? [net.outs, net.ins] : [net.ins, net.outs];
      // KoinDX's share token is the pair itself: the coins go to it, or it is newly made for the wallet.
      const isShare = (m) => m.token?.address !== KOIN && moves.some((x) => x.other === m.token?.address || (x.token?.address === m.token?.address && !x.other));
      if (coins.length && shares.length === 1 && isShare(shares[0])) {
        const parts = splitShares(shares[0], coins.length);
        coins.forEach((m, n) => (added ? add(type, m, parts[n], 'liquidity in') : add(type, parts[n], m, 'liquidity out')));
      } else {
        for (const m of net.outs) add(type, m, null);
        for (const m of net.ins) add(type, null, m);
      }
      continue;
    }
    // A trade someone else sent with an allowance (a trade bot) is still the wallet's trade, unless all that came
    // back was junk: then it is a loss dressed up as a trade, and the two halves stay apart.
    const trade = w.tags.includes('swap') || w.tags.includes('burn')
      || (w.tags.includes('exchange') && ins.some((m) => !spamReasons(m.token, { reports }).length));
    if (trade && outs.length && ins.length) {
      if (!net.outs.length || !net.ins.length) {
        // Started and ended in the same token: only what was gained or lost counts.
        for (const m of net.ins) add('gain', null, m, 'realized gain');
        for (const m of net.outs) add('loss', m, null, 'realized gain');
        continue;
      }
      // One row per pair: the first token out against the first token in, then any extras on their own. Only a plain
      // one-for-one trade says what the other token was worth in KOIN.
      const plain = net.outs.length === 1 && net.ins.length === 1;
      add('trade', net.outs[0], net.ins[0], '', plain ? koinIn(net.outs[0], net.ins[0]) : '');
      for (const m of net.outs.slice(1)) add('withdrawal', m, null);
      for (const m of net.ins.slice(1)) add('deposit', null, m);
      continue;
    }
    for (const m of outs) add('withdrawal', m, null, m.other ? '' : 'cost');
    for (const m of ins) add(m.other ? 'deposit' : 'airdrop', null, m, m.other ? '' : 'airdrop');
  }
  return rows;
}

/** How many rows have a token whose amount could not be read (no decimals): check those by hand. */
export const unreadRows = (rows) => rows.filter((r) => [r.sent, r.received].some((s) => s && s.amount === '')).length;

const koinlyDate = (ms) => new Date(ms).toISOString().replace('T', ' ').replace(/\.\d{3}Z$/, '');
// Koinly takes "SYMBOL:CONTRACT_ADDRESS"; a bare symbol means "the most popular coin with that symbol", which for a
// Koinos token is some other chain's coin with its own price. KOIN itself is the one it knows by name.
const koinlyCurrency = (s) => (s.address === KOIN || !s.address ? symbolText(s.token) : `${symbolText(s.token)}:${s.address}`);
const koinlySide = (s) => (s && s.amount !== '' ? [s.amount, koinlyCurrency(s)] : ['', '']);
const toCsvText = (rows) => `${rows.map((r) => r.map(csvCell).join(',')).join('\r\n')}\r\n`;

/**
 * Koinly's custom "Universal" CSV (support.koinly.io, "How to create a custom CSV file with your data", read
 * 2026-12-21): dates in UTC, a Tag column, and a net worth in ordinary money only, so ours stays empty and Koinly
 * prices the coins. No fee: Koinos fees are Mana, not coins. Rows with no readable amount are left out (unreadRows).
 */
export function koinlyCsv(rows) {
  return toCsvText([KOINLY_COLUMNS, ...rows.filter((r) => r.sent?.amount || r.received?.amount).map((r) => [
    koinlyDate(r.time), ...koinlySide(r.sent), ...koinlySide(r.received), '', '', '', '', r.sent?.amount === '' || r.received?.amount === '' ? '' : r.label, r.description, r.tx,
  ])]);
}

const sideAmount = (s) => (!s ? '' : s.amount === '' ? `${s.raw} raw units` : s.amount);

/** The plain spreadsheet for a person or an accountant. */
export function plainCsv(rows) {
  return toCsvText([PLAIN_COLUMNS, ...rows.map((r) => [
    new Date(r.time).toISOString().replace(/\.\d{3}Z$/, 'Z'), TYPE_WORDS[r.type], sideAmount(r.sent), r.sent?.symbol ?? '', sideAmount(r.received),
    r.received?.symbol ?? '', r.koinValue, r.description, r.tx,
  ])]);
}

/**
 * Counts per type and, per token, how much came in and went out (added up exactly, then given as numbers). Tokens are
 * told apart by address, never by name. KOIN first, then VHP, then verified tokens, then the ones used most.
 */
export function summary(rows) {
  const counts = Object.fromEntries(Object.keys(TYPE_WORDS).map((k) => [k, 0]));
  const tokens = new Map();
  const add = (s, key) => {
    if (!s || s.amount === '') return;
    const t = tokens.get(s.address) ?? { symbol: s.symbol, address: s.address, token: s.token, in: 0n, out: 0n, times: 0 };
    t[key] += s.raw;
    t.times += 1;
    tokens.set(s.address, t);
  };
  for (const r of rows) {
    counts[r.type] += 1;
    add(r.received, 'in');
    add(r.sent, 'out');
  }
  const rank = (t) => (t.address === KOIN ? 0 : t.address === VHP ? 1 : t.token?.check?.status === 'verified' ? 2 : 3);
  const list = [...tokens.values()].sort((a, b) => rank(a) - rank(b) || b.times - a.times)
    .map((t) => ({ symbol: t.symbol, address: t.address, in: Number(amountText({ token: t.token, amount: t.in })), out: Number(amountText({ token: t.token, amount: t.out })) }));
  return { counts, tokens: list, rows: rows.length };
}
