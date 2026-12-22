// Invoice tracker: make invoices to print or send, keep a list of the ones you sent, and see which are paid.
// Runs in Node.js 22+ and in the browser, with no dependencies beyond the Pay me links helpers.
//
//  - An invoice works with or without crypto. Adding a Koinos address turns on a Pay me link (KOIN, memo
//    "pay:<id>"), and then "paid" is read from the chain: the same check Pay me links use.
//  - Without a Koinos address (cash, bank, card), the person marks it paid by hand.
//  - The list lives only in this browser (the page keeps it in localStorage) and in files the person saves.
//    Nothing is sent to a server. Invoice details stay off the chain: only the random memo is public.
//
// READ ONLY: this file never signs or sends anything. Everything from a person or a file is data: pages show
// it with textContent only.

import {
  KOIN, LIMITS as PAY_LIMITS, checkRequest, cleanNote, formatAmount, memoFor, newRequestId, paymentsInMany, requestLink,
} from '../../pay-links/src/request.js';
import { readHistoryPage } from '../../wallet-history/src/history.js';

export const INVOICES_FORMAT = 'koinos-invoices/1';
export const STORE_KEY = 'koinos-tools.invoices';
export const DAMAGED_KEY = 'koinos-tools.invoices.damaged'; // a saved list that could not be read, kept as it was
export const LIMITS = Object.freeze({ text: 120, note: 300, items: 30, invoices: 300, fileBytes: 4_000_000 });
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const ID = /^[1-9A-HJ-NP-Za-km-z]{12}$/;
const U64 = 2n ** 64n - 1n;
const PRICE_DECIMALS = 8; // prices kept exact to 8 places
const QTY_DECIMALS = 2;

/** One line of plain text, cleaned (no control or invisible characters), at most `max` characters. */
export const cleanText = (text, max = LIMITS.text) => cleanNote(text, max);

/** "12.50" -> raw with `decimals` places (BigInt; 0 allowed). Throws plain words. */
export function parseNumber(text, decimals, what = 'The amount') {
  const t = String(text ?? '').trim();
  if (t.includes(',')) throw new Error(`${what}: use a dot for decimals and leave out commas (type 1500.50).`);
  if (!/^\d{1,15}(\.\d+)?$/.test(t)) throw new Error(`${what} must be a plain number, like 12 or 12.50.`);
  const [whole, frac = ''] = t.split('.');
  if (frac.length > decimals) throw new Error(`${what} has more than ${decimals} decimal places.`);
  const raw = BigInt(whole) * 10n ** BigInt(decimals) + BigInt((frac + '0'.repeat(decimals)).slice(0, decimals) || '0');
  if (raw > U64) throw new Error(`${what} is too big.`);
  return raw;
}

/** Raw (8 places) -> "1,234.50": thousands grouped, at least 2 decimals. */
export function moneyText(raw) {
  const [whole, frac = ''] = formatAmount(raw, PRICE_DECIMALS).split('.');
  return `${whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}.${frac.padEnd(2, '0')}`;
}

/** A line's total, raw with 8 places: quantity x price. */
export function lineTotal(item) {
  return (parseNumber(item.qty, QTY_DECIMALS, 'A quantity') * parseNumber(item.price, PRICE_DECIMALS, 'A price')) / 10n ** BigInt(QTY_DECIMALS);
}

/** An invoice's total, raw with 8 places. */
export function invoiceTotal(invoice) {
  return invoice.items.reduce((sum, item) => sum + lineTotal(item), 0n);
}

/**
 * Today's date where the person is, like 2026-12-31. Never the UTC date: on an evening in New York that is already
 * tomorrow, so invoices got the wrong date and turned overdue hours early.
 */
export function today(now = new Date()) {
  const two = (n) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`;
}

/**
 * Checks what a person typed and returns a clean invoice:
 * { id, number, from, billTo, items: [{ what, qty, price }], currency, issued, due, note, pay, paid }
 * pay is null, or { to, amount (KOIN text), link } when a Koinos address is given. paid is null or
 * { on (date), how: 'chain' | 'hand', txId }. Throws plain words.
 */
export async function makeInvoice(input, { id = newRequestId(), now = new Date(), base } = {}) {
  const inv = {
    id: String(id),
    number: cleanText(input.number, 40),
    from: cleanText(input.from),
    billTo: cleanText(input.billTo),
    items: [],
    currency: cleanText(input.currency || 'USD', 12),
    issued: String(input.issued || today(now)),
    due: String(input.due ?? ''),
    note: cleanText(input.note, LIMITS.note),
    pay: null,
    paid: null,
  };
  if (!ID.test(inv.id)) throw new Error('This invoice\'s id is damaged.');
  if (!inv.number) throw new Error('Give the invoice a number, like 2026-001.');
  if (!inv.billTo) throw new Error('Say who the invoice is for.');
  if (!DATE.test(inv.issued) || (inv.due && !DATE.test(inv.due))) throw new Error('Dates must look like 2026-12-31.');
  if (inv.due && inv.due < inv.issued) throw new Error('The due date is before the invoice date.');
  const items = (input.items ?? []).filter((it) => String(it?.what ?? '').trim() || String(it?.price ?? '').trim());
  if (!items.length) throw new Error('Add at least one line: what it is for and its price.');
  if (items.length > LIMITS.items) throw new Error(`An invoice holds at most ${LIMITS.items} lines.`);
  for (const it of items) {
    const line = { what: cleanText(it.what), qty: String(it.qty ?? '1').trim() || '1', price: String(it.price ?? '').trim() };
    if (!line.what) throw new Error('Every line needs a description.');
    lineTotal(line); // checks qty and price
    inv.items.push(line);
  }
  if (invoiceTotal(inv) === 0n) throw new Error('The total is 0. Add a price.');
  const payTo = String(input.payTo ?? '').trim();
  let payAmount = String(input.payAmount ?? '').trim();
  if (payTo || payAmount) {
    if (!payTo) throw new Error('Add your Koinos address, or clear the KOIN amount.');
    // An invoice already in KOIN asks for its own total. In any other currency the KOIN amount is the person's choice.
    if (!payAmount && inv.currency.toUpperCase() === 'KOIN') payAmount = formatAmount(invoiceTotal(inv), PRICE_DECIMALS);
    if (!payAmount) throw new Error('Type the amount in KOIN for the Pay me link, or clear the Koinos address.');
    parseNumber(payAmount, PRICE_DECIMALS, 'The amount in KOIN');
    const req = await checkRequest({ to: payTo, token: KOIN, amount: payAmount, note: `Invoice ${inv.number}`, id: inv.id });
    inv.pay = { to: req.to, amount: req.amount, link: requestLink(req, base) };
  }
  if (input.paid) inv.paid = checkPaid(input.paid);
  return inv;
}

function checkPaid(p) {
  const how = p?.how === 'chain' ? 'chain' : 'hand';
  const on = String(p?.on ?? '');
  if (!DATE.test(on)) throw new Error('A paid date is damaged.');
  const txId = how === 'chain' && /^0x[0-9a-f]{68}$/.test(String(p?.txId ?? '')) ? p.txId : null;
  return { on, how, txId };
}

/** 'paid' | 'part' | 'overdue' | 'unpaid' for an invoice, with the chain's answer when there is one. */
export function statusOf(invoice, chain = null, now = new Date()) {
  if (invoice.paid || chain?.status === 'paid') return 'paid';
  if (chain?.status === 'part') return 'part';
  if (invoice.due && invoice.due < today(now)) return 'overdue';
  return 'unpaid';
}

export const STATUS_WORDS = Object.freeze({ paid: 'Paid', part: 'Part paid', overdue: 'Overdue', unpaid: 'Not paid yet' });

/** Marks an invoice paid by hand (cash, bank, card) or from the chain. Returns a new invoice. */
export function markPaid(invoice, { how = 'hand', txId = null, now = new Date() } = {}) {
  return { ...invoice, paid: checkPaid({ on: today(now), how, txId }) };
}
export const markUnpaid = (invoice) => ({ ...invoice, paid: null });

/**
 * Which invoices with a Pay me link are paid? Reads each payee's newest history once (up to the Pay me links
 * limit). Returns Map id -> { status: 'paid' | 'part' | 'unpaid', paid (raw KOIN), payments, complete }.
 */
export async function checkPayments(url, invoices, { maxEntries = PAY_LIMITS.historyEntries, ...options } = {}) {
  const out = new Map();
  const byPayee = new Map();
  for (const inv of invoices) {
    if (!inv.pay || inv.paid) continue;
    if (!byPayee.has(inv.pay.to)) byPayee.set(inv.pay.to, []);
    byPayee.get(inv.pay.to).push(inv);
  }
  for (const [payee, list] of byPayee) {
    const memos = list.map((inv) => memoFor(inv.id));
    const found = memos.map(() => []);
    let before = null;
    let searched = 0;
    let complete = false;
    while (searched < maxEntries) {
      const { items, next } = await readHistoryPage(url, payee, { before, limit: Math.min(PAY_LIMITS.historyPage, maxEntries - searched), ...options });
      for (const item of items) paymentsInMany(item, { token: KOIN, payee, memos }).forEach((ps, i) => found[i].push(...ps));
      searched += items.length;
      if (next === null || items.length === 0) {
        complete = true;
        break;
      }
      before = next;
    }
    list.forEach((inv, i) => {
      const due = parseNumber(inv.pay.amount, 8, 'The KOIN amount');
      const paid = found[i].reduce((sum, p) => sum + p.arrived, 0n);
      out.set(inv.id, { status: paid >= due && due > 0n ? 'paid' : paid > 0n ? 'part' : 'unpaid', paid, payments: found[i], complete });
    });
  }
  return out;
}

/** The invoice as plain text, for copying into an email or chat. */
export function invoiceText(inv) {
  const lines = [`Invoice ${inv.number}`, `Date: ${inv.issued}${inv.due ? ` · Due: ${inv.due}` : ''}`];
  if (inv.from) lines.push(`From: ${inv.from}`);
  lines.push(`To: ${inv.billTo}`, '');
  for (const it of inv.items) lines.push(`${it.what}: ${it.qty} x ${moneyText(parseNumber(it.price, PRICE_DECIMALS))} = ${moneyText(lineTotal(it))} ${inv.currency}`);
  lines.push('', `Total: ${moneyText(invoiceTotal(inv))} ${inv.currency}`);
  if (inv.pay) lines.push(`Pay ${inv.pay.amount} KOIN with this link: ${inv.pay.link}`);
  if (inv.note) lines.push('', inv.note);
  return lines.join('\n');
}

/** The list as CSV for a spreadsheet: number, bill to, dates, total, currency, status, KOIN asked, paid on. */
export function invoicesCsv(invoices, chain = new Map(), now = new Date()) {
  const cell = (v) => {
    let s = String(v ?? '');
    if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; // never a formula in a spreadsheet
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const rows = [['Number', 'Bill to', 'Date', 'Due', 'Total', 'Currency', 'Status', 'KOIN asked', 'Paid on']];
  for (const inv of invoices) {
    rows.push([inv.number, inv.billTo, inv.issued, inv.due, formatAmount(invoiceTotal(inv), PRICE_DECIMALS), inv.currency,
      STATUS_WORDS[statusOf(inv, chain.get(inv.id), now)], inv.pay?.amount ?? '', inv.paid?.on ?? '']);
  }
  return rows.map((r) => r.map(cell).join(',')).join('\n');
}

/** The saved list as a file's text (koinos-invoices/1). */
export function listFile(invoices, now = new Date()) {
  return JSON.stringify({ format: INVOICES_FORMAT, saved: now.toISOString(), invoices }, null, 2);
}

/**
 * A saved list (from this browser or a file), checked again line by line: bad entries are dropped and counted.
 * Pay me links are made again from the address and amount (base: this site's pay-links page), never taken
 * from the file. Returns { invoices, dropped }.
 */
export async function readList(text, { base } = {}) {
  if (!text) return { invoices: [], dropped: 0 };
  if (String(text).length > LIMITS.fileBytes) throw new Error('That file is too big to be an invoice list.');
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error('That is not an invoice list file.');
  }
  if (data?.format !== INVOICES_FORMAT || !Array.isArray(data.invoices)) throw new Error('That is not an invoice list file.');
  const invoices = [];
  let dropped = 0;
  const seen = new Set();
  for (const raw of data.invoices.slice(0, LIMITS.invoices)) {
    try {
      const inv = await makeInvoice({ ...raw, payTo: raw?.pay?.to, payAmount: raw?.pay?.amount }, { id: raw?.id, base });
      if (seen.has(inv.id)) throw new Error('twice');
      seen.add(inv.id);
      invoices.push(inv);
    } catch {
      dropped += 1;
    }
  }
  dropped += Math.max(0, data.invoices.length - LIMITS.invoices);
  return { invoices, dropped };
}

/** The next free invoice number after the newest one, e.g. "2026-007" -> "2026-008". Never one already used. */
export function nextNumber(invoices, now = new Date()) {
  const used = new Set(invoices.map((x) => x.number));
  const m = /^(.*?)(\d{1,15})$/.exec(invoices[0]?.number ?? '') ?? [null, `${now.getFullYear()}-`, '000'];
  let n = Number(m[2]);
  let number;
  do {
    n += 1;
    number = `${m[1]}${String(n).padStart(m[2].length, '0')}`;
  } while (used.has(number));
  return number;
}

/** What is still owed, per currency: [{ currency, raw }] for invoices that are not paid, biggest first. */
export function waitingTotals(invoices, chain = new Map(), now = new Date()) {
  const sums = new Map();
  for (const inv of invoices) {
    if (statusOf(inv, chain.get(inv.id), now) === 'paid') continue;
    sums.set(inv.currency, (sums.get(inv.currency) ?? 0n) + invoiceTotal(inv));
  }
  return [...sums].map(([currency, raw]) => ({ currency, raw })).sort((a, b) => (b.raw > a.raw ? 1 : b.raw < a.raw ? -1 : 0));
}

/** A friendly reminder to copy into an email or chat, for an invoice that is not paid yet. */
export function reminderText(inv, now = new Date()) {
  const late = inv.due && inv.due < today(now);
  const lines = [
    `Hi ${inv.billTo},`,
    '',
    `A friendly reminder about invoice ${inv.number} for ${moneyText(invoiceTotal(inv))} ${inv.currency}${inv.due ? `, ${late ? 'which was due on' : 'due on'} ${inv.due}` : ''}.`,
  ];
  if (inv.pay) lines.push(`You can pay ${inv.pay.amount} KOIN with this link: ${inv.pay.link}`);
  lines.push('', 'Thank you!', inv.from || '');
  return lines.join('\n').trim();
}

/** A new invoice's form values copied from an old one: same client and lines, a new number and today's date. */
export function copyOf(inv, invoices, now = new Date()) {
  return {
    number: nextNumber(invoices, now), from: inv.from, billTo: inv.billTo, currency: inv.currency, issued: today(now), due: '',
    note: inv.note, items: inv.items.map((it) => ({ ...it })), payTo: inv.pay?.to ?? '', payAmount: inv.currency.toUpperCase() === 'KOIN' ? '' : inv.pay?.amount ?? '', // a KOIN invoice asks for its own new total
  };
}
