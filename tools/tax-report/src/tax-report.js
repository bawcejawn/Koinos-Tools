// Yearly tax report (item 79): every buy, sell, swap, payment and block reward of one Koinos wallet in one year, as
// two spreadsheets: one for a person or an accountant, and one in Koinly's "universal" format for tax apps.
// READ ONLY: it reads the wallet's public history (the wallet history tool's reads and words); nothing is signed.
//
// Prices: a trade against KOIN carries its own price (how much KOIN went the other way), so that is given as the
// value in KOIN. Dollar prices are left to the tax app (Koinly prices KOIN itself); we never guess one.
// Koinos only: other chains are left to tax apps that already cover them. This is not tax advice.
//
// Pure functions (no network) plus collectYear, which pages through history it is given. Node.js 22+ and browsers.

import { csvCell, KOIN } from '../../wallet-history/src/history.js';

export const LIMITS = Object.freeze({ maxEntries: 5000, firstYear: 2022 });
export const KOINLY_COLUMNS = Object.freeze(['Date', 'Sent Amount', 'Sent Currency', 'Received Amount', 'Received Currency', 'Fee Amount', 'Fee Currency', 'Net Worth Amount', 'Net Worth Currency', 'Label', 'Description', 'TxHash']);
export const PLAIN_COLUMNS = Object.freeze(['date (UTC)', 'type', 'sent', 'sent token', 'received', 'received token', 'value in KOIN', 'what happened', 'transaction']);
export const TYPE_WORDS = Object.freeze({
  trade: 'Swap or trade', withdrawal: 'Sent', deposit: 'Received', reward: 'Block reward', airdrop: 'Received new tokens',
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
 */
export async function collectYear(loadPage, year, { maxEntries = LIMITS.maxEntries, onProgress = () => {} } = {}) {
  const [start, end] = yearRange(year);
  const items = [];
  let read = 0;
  let undated = 0;
  let before = null;
  for (;;) {
    const page = await loadPage(before);
    read += page.items.length;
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
const symbolOf = (m) => String(m.token?.symbol ?? '').replace(/[^A-Za-z0-9.-]/g, '').slice(0, 16) || `unknown token ${String(m.token?.address ?? '').slice(0, 8)}`;
const side = (m) => (m ? { amount: amountText(m), symbol: symbolOf(m), address: m.token?.address ?? '' } : null);

/**
 * One row per thing a tax app counts, from described history items (item.words from wallet history):
 * { time, type, sent, received, koinValue, label, description, tx }. Failed transactions, approvals and
 * entries with nothing moved are left out (they move nothing).
 */
export function taxRows(items) {
  const rows = [];
  for (const i of [...items].sort((a, b) => a.time - b.time)) {
    const w = i.words;
    if (!w || w.failed || !w.moves?.length) continue;
    const base = { time: i.time, description: String(w.title ?? '').slice(0, 200), tx: i.id ?? (i.kind === 'block' ? `block ${i.height}` : '') };
    const outs = w.moves.filter((m) => m.direction === 'out');
    const ins = w.moves.filter((m) => m.direction === 'in');
    if (w.tags.includes('block')) {
      for (const m of ins) rows.push({ ...base, type: 'reward', sent: null, received: side(m), koinValue: m.token?.address === KOIN ? amountText(m) : '', label: 'mining' });
      for (const m of outs) rows.push({ ...base, type: 'withdrawal', sent: side(m), received: null, koinValue: '', label: 'cost' });
      continue;
    }
    if (w.tags.includes('liquidity')) {
      // Money put into or taken out of a liquidity pool: not a payment (Koinly's "liquidity in" / "liquidity out").
      const type = w.tags.includes('liquidity-in') ? 'pool-in' : 'pool-out';
      const label = type === 'pool-in' ? 'liquidity in' : 'liquidity out';
      for (const m of outs) rows.push({ ...base, type, sent: side(m), received: null, koinValue: m.token?.address === KOIN ? amountText(m) : '', label });
      for (const m of ins) rows.push({ ...base, type, sent: null, received: side(m), koinValue: m.token?.address === KOIN ? amountText(m) : '', label });
      continue;
    }
    if ((w.tags.includes('swap') || w.tags.includes('burn')) && outs.length && ins.length) {
      // One row per pair: the first token out against the first token in, then any extras on their own.
      const koinSide = [outs[0], ins[0]].find((m) => m.token?.address === KOIN);
      rows.push({ ...base, type: 'trade', sent: side(outs[0]), received: side(ins[0]), koinValue: koinSide ? amountText(koinSide) : '', label: '' });
      for (const m of outs.slice(1)) rows.push({ ...base, type: 'withdrawal', sent: side(m), received: null, koinValue: m.token?.address === KOIN ? amountText(m) : '', label: '' });
      for (const m of ins.slice(1)) rows.push({ ...base, type: 'deposit', sent: null, received: side(m), koinValue: m.token?.address === KOIN ? amountText(m) : '', label: '' });
      continue;
    }
    for (const m of outs) rows.push({ ...base, type: 'withdrawal', sent: side(m), received: null, koinValue: m.token?.address === KOIN ? amountText(m) : '', label: m.other ? '' : 'cost' });
    for (const m of ins) {
      const minted = !m.other;
      rows.push({ ...base, type: minted ? 'airdrop' : 'deposit', sent: null, received: side(m), koinValue: m.token?.address === KOIN ? amountText(m) : '', label: minted ? 'airdrop' : '' });
    }
  }
  return rows;
}

const koinlyDate = (ms) => new Date(ms).toISOString().replace('T', ' ').replace(/\.\d{3}Z$/, ' UTC');
const toCsvText = (rows) => `${rows.map((r) => r.map(csvCell).join(',')).join('\r\n')}\r\n`;

/** Koinly's universal CSV (koinly.io: "Koinly Universal Format"). No fee column: Koinos fees are Mana, not coins. */
export function koinlyCsv(rows) {
  return toCsvText([KOINLY_COLUMNS, ...rows.map((r) => [
    koinlyDate(r.time), r.sent?.amount ?? '', r.sent?.symbol ?? '', r.received?.amount ?? '', r.received?.symbol ?? '', '', '',
    r.koinValue, r.koinValue ? 'KOIN' : '', r.label, r.description, r.tx,
  ])]);
}

/** The plain spreadsheet for a person or an accountant. */
export function plainCsv(rows) {
  return toCsvText([PLAIN_COLUMNS, ...rows.map((r) => [
    new Date(r.time).toISOString().replace(/\.\d{3}Z$/, 'Z'), TYPE_WORDS[r.type], r.sent?.amount ?? '', r.sent?.symbol ?? '', r.received?.amount ?? '',
    r.received?.symbol ?? '', r.koinValue, r.description, r.tx,
  ])]);
}

/** Counts per type and, per token, how much came in and went out (as text, exact). */
export function summary(rows) {
  const counts = Object.fromEntries(Object.keys(TYPE_WORDS).map((k) => [k, 0]));
  const tokens = new Map();
  const add = (s, key) => {
    if (!s) return;
    const t = tokens.get(s.symbol) ?? { symbol: s.symbol, in: 0, out: 0 };
    t[key] += Number(s.amount);
    tokens.set(s.symbol, t);
  };
  for (const r of rows) {
    counts[r.type] += 1;
    add(r.received, 'in');
    add(r.sent, 'out');
  }
  return { counts, tokens: [...tokens.values()].sort((a, b) => (b.in + b.out) - (a.in + a.out)), rows: rows.length };
}
