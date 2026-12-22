// Split the bill: one link for a shared bill. "Dinner, 120 KOIN to @jo: Sam 40, Lee 40, Ana 40."
//
//  - The bill link holds who gets paid, the token, a note, and one share per person: a label (a first
//    name or @name), an amount, and its own request number. Nothing is stored on a server.
//  - Every share is an ordinary Pay me link (item 53). Each person presses "Pay my share" and pays on the
//    Pay me links page, with its preview and checks: this tool builds no transaction of its own.
//  - Who has paid is read from the payee's history once, for every share's memo (`pay:<request number>`).
//
// READ ONLY, no dependencies (Node 22+ and the browser). Everything from a link or the chain is data:
// pages show it with textContent only.

import {
  KOIN, LIMITS as PAY_LIMITS, checkRequest, cleanNote, formatAmount, memoFor, newRequestId, parseAmount, paymentsInMany, requestLink,
} from '../../pay-links/src/request.js';
import { readHistoryPage } from '../../wallet-history/src/history.js';

export const SITE_URL = 'https://koinos-tools.pages.dev/split-bill/';
export const PAY_URL = 'https://koinos-tools.pages.dev/pay-links/';
export const LIMITS = Object.freeze({
  people: 20, // shares in one bill (keeps the link short enough for a chat and a QR code)
  label: 24, // characters of a person's label
});

/**
 * Splits `totalRaw` (raw units, BigInt) evenly into `n` shares. What cannot be split evenly goes one unit
 * at a time to the first shares, so the shares always add up to the total exactly.
 */
export function splitEvenly(totalRaw, n) {
  const total = BigInt(totalRaw);
  if (!Number.isInteger(n) || n < 1) throw new Error('Add at least one person.');
  if (total < BigInt(n)) throw new Error('The total is too small to split between that many people.');
  const base = total / BigInt(n);
  const extra = Number(total % BigInt(n));
  return Array.from({ length: n }, (_, i) => base + (i < extra ? 1n : 0n));
}

/** A person's label: one short line of plain text, without the link's separator. */
export function cleanLabel(text) {
  return cleanNote(String(text ?? '').replace(/~/g, ' '), LIMITS.label);
}

const MONEY = '[$€£]?\\s?(\\d+(?:[.,]\\d+)*)\\s?(?:[$€£]|[Kk]oin|usd|eur|gbp|dollars?|euros?|bucks|[A-Z][A-Z0-9]{1,9})?';
const NAME_FIRST = new RegExp(`^(.*?[^\\s\\d$€£–-].*?)(?:[\\s–-]+|(?=[$€£]))${MONEY}$`);
const MONEY_FIRST = new RegExp(`^${MONEY}[\\s–-]+(\\D.*)$`);
const NUMBERED = /^(table|person|player|guest|room|seat|team|group|no\.?|nr\.?|#)$/i; // "Table 4" is a name

/** A line with no colon that looks like a name and an amount ("Ana 50", "Ana $50", "50 Ana"): { name, amount } or null. */
function amountInName(line) {
  const after = NAME_FIRST.exec(line);
  if (after) return NUMBERED.test(after[1].split(/\s+/).at(-1)) ? null : { name: after[1], amount: after[2] };
  const before = MONEY_FIRST.exec(line);
  return before ? { name: before[2], amount: before[1] } : null;
}

/**
 * The "who is in" box, one person per line: "Sam", "@lee", "Table 4" or "Ana: 12.5" (a fixed amount,
 * after a colon or "=", so a name that ends in a number stays a name).
 * Returns [{ who, amount: text | null }]. Throws a plain message.
 */
export function readPeople(text) {
  const people = [];
  for (const raw of String(text ?? '').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    if (/^[:=\s]*[\d,.]+$/.test(line)) throw new Error(`Give each person a name ("${cleanNote(line, 30)}" has only an amount).`);
    const labeled = /^(.*?)\s*[:=]\s*(.*)$/.exec(line);
    if (labeled) {
      const who = cleanLabel(labeled[1]);
      const rawAmount = labeled[2].trim();
      if (!who) throw new Error(`Give each person a name ("${cleanNote(line, 30)}" has only an amount).`);
      if (!/^\d[\d,]*(?:\.\d+)?$/.test(rawAmount)) {
        throw new Error(`"${cleanNote(line, 40)}" is not an amount. Write a name on its own line, or Name: 12.5. Words and minus amounts are not allowed.`);
      }
      // AB-037: "12,50" is a decimal comma, not 1250. A comma only groups thousands, and only before a dot.
      if (rawAmount.includes(',') && !/^[1-9]\d{0,2}(,\d{3})+\.\d+$/.test(rawAmount)) throw new Error(`"${cleanNote(line, 40)}": Use a dot for decimals, like 0.5, and leave out commas (type 1500, not 1,500).`);
      people.push({ who, amount: rawAmount.replace(/,/g, '') });
      continue;
    }
    // "Ana 50" is almost always a name and an amount: as a name it would split the bill wrongly without a word.
    const typed = amountInName(line);
    if (typed) throw new Error(`Is ${typed.amount} an amount? Put a colon before it, like "${cleanLabel(typed.name)}: ${typed.amount}". If it is part of the name, write it without the space.`);
    const who = cleanLabel(line);
    if (!who) throw new Error(`Give each person a name ("${cleanNote(line, 30)}" has only an amount).`);
    people.push({ who, amount: null });
  }
  if (people.length === 0) throw new Error('Add the people who are in, one per line.');
  if (people.length > LIMITS.people) throw new Error(`One bill can have at most ${LIMITS.people} people.`);
  const seen = new Set();
  for (const p of people) {
    const key = p.who.toLowerCase();
    if (seen.has(key)) throw new Error(`"${p.who}" is in the list twice. Give each person their own name.`);
    seen.add(key);
  }
  return people;
}

/**
 * Each person's share in raw units. People with a fixed amount pay that; the rest of the total is split
 * evenly between the others. With no total, every person needs a fixed amount and the total is their sum.
 * Returns { shares: [BigInt], total: BigInt }.
 */
export function shareAmounts(people, totalText, decimals) {
  const fixed = people.map((p) => (p.amount === null ? null : parseAmount(p.amount, decimals)));
  const fixedSum = fixed.reduce((s, v) => s + (v ?? 0n), 0n);
  const open = fixed.filter((v) => v === null).length;
  const hasTotal = String(totalText ?? '').trim() !== '';
  if (!hasTotal) {
    if (open > 0) throw new Error('Type the total of the bill, or an amount after every name.');
    return { shares: fixed, total: fixedSum };
  }
  const total = parseAmount(totalText, decimals);
  if (fixedSum > total) throw new Error('The amounts after the names add up to more than the total.');
  if (open === 0) {
    if (fixedSum !== total) throw new Error(`The amounts after the names add up to ${formatAmount(fixedSum, decimals)}, not the total of ${formatAmount(total, decimals)}.`);
    return { shares: fixed, total };
  }
  if (fixedSum === total) {
    const names = people.filter((p) => p.amount === null).map((p) => p.who);
    throw new Error(`The amounts after the names already make ${formatAmount(total, decimals)}, so nothing is left for ${names.length > 2 ? `${names.length} people` : names.join(' and ')}. Check the total, or take them off the list.`);
  }
  const even = splitEvenly(total - fixedSum, open);
  let k = 0;
  return { shares: fixed.map((v) => v ?? even[k++]), total };
}

/**
 * A bill, checked: { to, name, token, note, shares: [{ who, amount (text), id }] }.
 * Every share is also checked as a Pay me request (address, @name, amount, request number).
 */
export async function checkBill({ to, name = '', token = KOIN, note = '', shares }) {
  if (!Array.isArray(shares) || shares.length === 0) throw new Error('This bill has nobody in it.');
  if (shares.length > LIMITS.people) throw new Error(`One bill can have at most ${LIMITS.people} people.`);
  const first = await checkRequest({ to, name, token, amount: shares[0].amount, note, id: shares[0].id });
  const out = { to: first.to, name: first.name, token: first.token, note: first.note, shares: [] };
  const ids = new Set();
  const labels = new Set();
  for (const s of shares) {
    const who = cleanLabel(s.who);
    if (!who) throw new Error('A share in this bill has no name.');
    const req = await checkRequest({ to: out.to, name: out.name, token: out.token, amount: s.amount, id: s.id });
    if (ids.has(req.id)) throw new Error('Two shares in this bill have the same request number. Ask for a new link.');
    if (labels.has(who.toLowerCase())) throw new Error(`"${who}" is in this bill twice. Ask for a new link.`);
    ids.add(req.id);
    labels.add(who.toLowerCase());
    out.shares.push({ who, amount: req.amount, id: req.id });
  }
  return out;
}

/** A new bill from the form: people (from readPeople), amounts (raw, from shareAmounts), each with a fresh request number. */
export async function makeBill({ to, name = '', token = KOIN, note = '', people, amounts, decimals, random }) {
  const shares = people.map((p, i) => ({ who: p.who, amount: formatAmount(amounts[i], decimals), id: newRequestId(random) }));
  return checkBill({ to, name, token, note, shares });
}

/** The bill's link: SITE_URL (or base) ?to=&name=&token=&note=&s=who~amount~id (one `s` per person). */
export function billLink(bill, base = SITE_URL) {
  const u = new URL(base);
  u.search = '';
  u.hash = '';
  u.searchParams.set('to', bill.to);
  if (bill.name) u.searchParams.set('name', bill.name);
  if (bill.token !== KOIN) u.searchParams.set('token', bill.token);
  if (bill.note) u.searchParams.set('note', bill.note);
  for (const s of bill.shares) u.searchParams.append('s', `${s.who}~${s.amount}~${s.id}`);
  return u.href;
}

/** A bill from a link's query (URLSearchParams or a string), checked; null when the link holds no bill. */
export async function readBillLink(search) {
  const p = typeof search === 'string' ? new URLSearchParams(search) : search;
  const raw = p.getAll('s');
  if (!p.get('to') || raw.length === 0) return null;
  for (const key of ['to', 'name', 'token', 'note']) if (p.getAll(key).length > 1) throw new Error('This link is damaged (a field appears twice). Ask for a new link.');
  if ((p.get('note') ?? '').length > PAY_LIMITS.note * 3) throw new Error('The note in this link is too long.');
  if (raw.length > LIMITS.people) throw new Error(`This bill has more than ${LIMITS.people} people. Ask for a new link.`);
  const shares = raw.map((s) => {
    const parts = s.split('~');
    if (parts.length !== 3 || parts[0].length > LIMITS.label * 3) throw new Error('A share in this link is damaged. Ask for a new link.');
    return { who: parts[0], amount: parts[1], id: parts[2] };
  });
  return checkBill({ to: p.get('to'), name: p.get('name') ?? '', token: p.get('token') ?? KOIN, note: p.get('note') ?? '', shares });
}

/** One share as a Pay me request (for the Pay me links page), its note saying whose share it is. */
export function shareRequest(bill, index) {
  const s = bill.shares[index];
  const note = cleanNote(bill.note ? `${bill.note}: ${s.who}'s share` : `${s.who}'s share`);
  return { to: bill.to, name: bill.name, token: bill.token, amount: s.amount, note, id: s.id };
}

/** The Pay me link for one share. */
export function shareLink(bill, index, base = PAY_URL) {
  return requestLink(shareRequest(bill, index), base);
}

/** The bill's total in raw units. */
export function billTotal(bill, decimals) {
  return bill.shares.reduce((sum, s) => sum + parseAmount(s.amount, decimals), 0n);
}

/**
 * Who has paid? Reads the payee's newest history once (up to the Pay me links limit) and finds every
 * share's payments. Returns { shares: [{ who, due, paid, status, payments }], paid, total, paidCount,
 * searched, complete }. status is 'paid' | 'part' | 'unpaid'.
 */
export async function billStatus(url, bill, decimals, { maxEntries = PAY_LIMITS.historyEntries, ...options } = {}) {
  const memos = bill.shares.map((s) => memoFor(s.id));
  const found = memos.map(() => []);
  let before = null;
  let searched = 0;
  let complete = false;
  while (searched < maxEntries) {
    const { items, next } = await readHistoryPage(url, bill.to, { before, limit: Math.min(PAY_LIMITS.historyPage, maxEntries - searched), ...options });
    for (const item of items) paymentsInMany(item, { token: bill.token, payee: bill.to, memos }).forEach((list, i) => found[i].push(...list));
    searched += items.length;
    if (next === null || items.length === 0) {
      complete = true;
      break;
    }
    before = next;
  }
  const shares = bill.shares.map((s, i) => {
    const due = parseAmount(s.amount, decimals);
    const paid = found[i].reduce((sum, p) => sum + p.arrived, 0n);
    return { who: s.who, due, paid, status: paid >= due ? 'paid' : paid > 0n ? 'part' : 'unpaid', payments: found[i] };
  });
  return {
    shares,
    paid: shares.reduce((sum, s) => sum + (s.paid < s.due ? s.paid : s.due), 0n),
    total: shares.reduce((sum, s) => sum + s.due, 0n),
    paidCount: shares.filter((s) => s.status === 'paid').length,
    searched,
    complete,
  };
}

/** A friendly nudge to copy for someone who has not paid their share yet (upgrade pass, 2026-12-11). */
export function reminderFor(bill, share, { amount, symbol, link }) {
  const what = bill.note ? ` for ${bill.note}` : '';
  return `Hi ${share.who}, a friendly reminder${what}: your share is ${amount} ${symbol}. You can pay it here: ${link}`;
}
