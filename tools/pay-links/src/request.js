// Pay me links: a payment request that lives in a link. "Pay 50 KOIN to @sam for bread."
//
//  - The link holds everything: who gets paid (an address, and the @name it was made with), the token,
//    the amount, an optional note, and a random request id. Nothing is stored on a server.
//  - The payer pays with one token transfer, signed in their own wallet, whose memo is "pay:<id>".
//  - Anyone with the link can see whether it is paid: the page reads the payee's history for a transfer
//    of that token, to the payee, with that memo, that did not fail. The memo is public on the chain;
//    the note stays in the link only.
//
// This file is READ ONLY and has no dependencies (Node 22+ and the browser): it makes and reads links and
// reads the chain through the other tools' read-only helpers. Building and sending the payment is in
// pay.js (signed in the payer's wallet). Everything from a link or the chain is data: pages show it with
// textContent only.

import { MAINNET_CHAIN_ID, readChainId, readTokenInfo } from '../../wallet-scanner/src/scanner.js';
import { decodeTokenEvent, readHistoryPage } from '../../wallet-history/src/history.js';
import { addressBytes, base58Encode, base64ToBytes, decodeFields } from '../../upgrade-transparency/src/upgrades.js';
import { NICKNAMES_MAINNET, cleanName, lookupName, nameProblem } from '../../names/src/names.js';
import { isMainnetChainId } from '../../kit/src/chain-id.js';
import { plainText } from '../../kit/src/text.js';

export { MAINNET_CHAIN_ID, readChainId };

export const KOIN = '19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK';
export const TRANSFER_ENTRY = 0x27f576ca; // KCS-4 transfer(from = 1, to = 2, value = 3, memo = 4)
export const SITE_URL = 'https://koinos-tools.pages.dev/pay-links/';
export const LIMITS = Object.freeze({
  note: 120, // characters
  symbol: 12, // characters of a token's symbol shown
  tokenName: 40, // characters of a token's name shown
  historyEntries: 500, // newest payee history entries searched for the payment
  historyPage: 100,
});
const U64 = 2n ** 64n - 1n;
const ADDRESS = /^1[1-9A-HJ-NP-Za-km-z]{25,34}$/;
const ID = /^[1-9A-HJ-NP-Za-km-z]{12}$/;
const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';

/** A fresh request id: 12 base58 characters from crypto.getRandomValues (about 70 bits). */
export function newRequestId(random = (n) => crypto.getRandomValues(new Uint8Array(n))) {
  // Bytes of 232 and up are skipped (232 = 4 x 58), so every character is equally likely.
  let out = '';
  while (out.length < 12) {
    for (const b of random(16)) if (b < 232 && out.length < 12) out += B58[b % 58];
  }
  return out;
}

/** The memo the payment carries. Public on the chain. */
export const memoFor = (id) => `pay:${id}`;

/** A note: one line of plain text, no control or invisible characters, at most LIMITS.note characters. */
export function cleanNote(text, max = LIMITS.note) {
  return plainText(text).slice(0, max); // AB-145: every control, bidi and invisible character
}

/** An amount as a person typed it, checked, as plain digits ("1,000.5" -> "1000.5"). Throws a plain message. */
// A comma only groups thousands, and only before a dot (1,000.5). "0,5", "12,50" or "1.000,5" (the comma as the
// decimal mark, as on many phone keyboards) would read as a very different number, and "1,500" could mean 1500 or
// 1.5: all are refused, never guessed (audit AB-037).
export function typedAmount(text) {
  const typed = String(text ?? '').trim();
  if (typed.includes(',') && !/^[1-9]\d{0,2}(,\d{3})+\.\d+$/.test(typed)) throw new Error('Use a dot for decimals, like 0.5, and leave out commas (type 1500, not 1,500).');
  const t = typed.replace(/,/g, '');
  if (!/^\d+(\.\d+)?$/.test(t)) throw new Error('Type the amount as a number, like 50 or 12.5.');
  if (!/[1-9]/.test(t)) throw new Error('The amount must be more than 0.');
  return t;
}

/** "12.5" with `decimals` -> raw units (BigInt). Throws a plain message. */
export function parseAmount(text, decimals) {
  const t = typedAmount(text);
  const [whole, frac = ''] = t.split('.');
  if (frac.length > decimals) throw new Error(`This token has ${decimals} decimal places at most.`);
  const raw = BigInt(whole) * 10n ** BigInt(decimals) + BigInt((frac + '0'.repeat(decimals)).slice(0, decimals) || '0');
  if (raw <= 0n) throw new Error('The amount must be more than 0.');
  if (raw > U64) throw new Error('That amount is too big.');
  return raw;
}

/** Raw units -> "12.5" (no thousands separators: it goes back into links). */
export function formatAmount(raw, decimals) {
  const v = BigInt(raw);
  if (decimals === 0) return v.toString();
  const s = v.toString().padStart(decimals + 1, '0');
  const frac = s.slice(-decimals).replace(/0+$/, '');
  return frac ? `${s.slice(0, -decimals)}.${frac}` : s.slice(0, -decimals);
}

async function checkAddressText(text, what) {
  const a = String(text ?? '').trim();
  if (!ADDRESS.test(a)) throw new Error(`${what} is not a Koinos address.`);
  try {
    await addressBytes(a);
  } catch {
    throw new Error(`${what} has a typo: its last letters do not match the rest.`);
  }
  return a;
}

/**
 * A request, checked: { to, name, token, amount (text, as typed: "50"), note, id }.
 * name is the @name the link was made with (shown, never trusted alone: the payment goes to `to`).
 */
export async function checkRequest({ to, name = '', token = KOIN, amount, note = '', id }) {
  const out = {
    to: await checkAddressText(to, 'The address to pay'),
    name: '',
    token: token === 'KOIN' ? KOIN : await checkAddressText(token, 'The token'),
    amount: String(amount ?? '').trim(),
    note: cleanNote(note),
    id: String(id ?? ''),
  };
  if (name) {
    const n = cleanName(name);
    if (nameProblem(n)) throw new Error('The @name in this link is not a valid name.');
    out.name = n;
  }
  if (!/^\d{1,20}(\.\d{1,18})?$/.test(out.amount)) throw new Error('The amount in this link is not a plain number.');
  if (!ID.test(out.id)) throw new Error('The request number in this link is damaged. Ask for a new link.');
  return out;
}

/** The link for a request: SITE_URL (or base) ?to=&name=&token=&amount=&note=&id= */
export function requestLink(req, base = SITE_URL) {
  const u = new URL(base);
  u.search = '';
  u.hash = '';
  u.searchParams.set('to', req.to);
  if (req.name) u.searchParams.set('name', req.name);
  if (req.token !== KOIN) u.searchParams.set('token', req.token);
  u.searchParams.set('amount', req.amount);
  if (req.note) u.searchParams.set('note', req.note);
  u.searchParams.set('id', req.id);
  return u.href;
}

/** A request from a link's query (URLSearchParams or a string), checked. Throws a plain message. */
export async function readRequestLink(search) {
  const p = typeof search === 'string' ? new URLSearchParams(search) : search;
  if (!p.get('to') || !p.get('id')) return null;
  for (const key of ['to', 'name', 'token', 'amount', 'note', 'id']) if (p.getAll(key).length > 1) throw new Error('This link is damaged (a field appears twice). Ask for a new link.');
  if ((p.get('note') ?? '').length > LIMITS.note * 3) throw new Error('The note in this link is too long.');
  return checkRequest({ to: p.get('to'), name: p.get('name') ?? '', token: p.get('token') ?? KOIN, amount: p.get('amount'), note: p.get('note') ?? '', id: p.get('id') });
}

/**
 * Who the payee is: { address, name, nameNow, nameMoved }. On mainnet, a link's @name is looked up again:
 * when it now points to another wallet, nameMoved is true and the payment still goes to the link's address.
 */
export async function checkPayee(url, req, { chainId = MAINNET_CHAIN_ID, fetchFn = globalThis.fetch, timeoutMs = 15_000 } = {}) {
  const out = { address: req.to, name: req.name || null, nameNow: null, nameMoved: false };
  if (!req.name || !isMainnetChainId(chainId)) return out;
  const found = await lookupName(url, req.name, { contract: NICKNAMES_MAINNET, fetchImpl: fetchFn, timeoutMs });
  out.nameNow = found.address ?? null;
  out.nameMoved = found.address !== req.to;
  return out;
}

/** The token's { symbol, name, decimals } and the request's amount in raw units. */
export async function readRequestToken(url, req, options = {}) {
  let info;
  try {
    info = await readTokenInfo(url, req.token, options);
  } catch (error) {
    if (error?.name === 'NodeSaid') throw new Error('The token in this link did not answer as a token.');
    throw error;
  }
  const decimals = Number(info.decimals);
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 18) throw new Error('The token in this link has an unusual number of decimals.');
  // A token picks its own name and symbol: shown as one short line of plain text.
  const symbol = cleanNote(info.symbol, LIMITS.symbol) || '?';
  const name = cleanNote(info.name, LIMITS.tokenName) || symbol;
  // Calls itself KOIN but is not the real KOIN (on mainnet; test chains have their own KOIN).
  const fakeKoin = req.token !== KOIN && /^[^a-z0-9]*koin[^a-z0-9]*$/i.test(symbol);
  return { ...info, symbol, name, fakeKoin, decimals, raw: parseAmount(req.amount, decimals) };
}

/** A KCS-4 transfer's arguments, decoded by hand: { from, to, value, memo } or null. */
export function readTransferArgs(args) {
  let f;
  try {
    f = decodeFields(base64ToBytes(args ?? ''));
  } catch {
    return null;
  }
  // A field given twice is refused: a contract's decoder keeps the last one, so a reader that kept the
  // first could be shown another address than the token used.
  if ([1, 2, 3, 4].some((n) => (f[n]?.length ?? 0) > 1)) return null;
  const addr = (n) => {
    const b = f[n]?.[0];
    return b instanceof Uint8Array && b.length === 25 ? base58Encode(b) : null;
  };
  const value = f[3]?.at(-1);
  const memoBytes = f[4]?.at(-1);
  if (typeof value !== 'bigint' || value > U64 || !addr(1) || !addr(2)) return null;
  let memo = '';
  if (memoBytes instanceof Uint8Array) {
    try {
      memo = new TextDecoder('utf-8', { fatal: true }).decode(memoBytes);
    } catch {
      memo = '';
    }
  }
  return { from: addr(1), to: addr(2), value, memo };
}

/**
 * Payments of a request in one history item (from readHistoryPage): transfers of the token to the payee
 * with the request's memo, in a transaction that did not fail. What counts is what the token's own events
 * say arrived, shared out once per transaction:
 *  - every transfer call to the payee in the transaction (any memo) claims, in order, from what that
 *    sender's transfer events delivered, so one delivery never counts for two calls or two requests;
 *  - transfers out of the payee in the same transaction (like a tax taken from the receiver) are taken off;
 *  - the payee paying itself never counts.
 */
export function paymentsIn(item, { token, payee, memo }) {
  return paymentsInMany(item, { token, payee, memos: [memo] })[0];
}

/**
 * paymentsIn for several memos at once (a split bill's shares): one transaction's deliveries and outflows
 * are shared out once across every memo, so a tax taken from the receiver is never taken off twice.
 * Returns one list of payments per memo, in the order given.
 */
export function paymentsInMany(item, { token, payee, memos }) {
  const out = memos.map(() => []);
  if (item?.kind !== 'tx' || item.reverted) return out;
  const calls = [];
  for (const op of item.operations ?? []) {
    if (op.kind !== 'call' || op.contract !== token || op.entryPoint !== TRANSFER_ENTRY) continue;
    const a = readTransferArgs(op.args);
    if (a && a.to === payee && a.from !== payee) calls.push(a);
  }
  if (!calls.some((a) => memos.includes(a.memo))) return out;
  const delivered = new Map(); // sender -> what its transfer events delivered to the payee
  let left = 0n; // what left the payee in this transaction
  for (const e of item.events ?? []) {
    if (e.source !== token) continue;
    const ev = decodeTokenEvent(e.name, e.data);
    if (ev?.kind !== 'transfer') continue;
    if (ev.to === payee && ev.from !== payee) delivered.set(ev.from, (delivered.get(ev.from) ?? 0n) + ev.value);
    else if (ev.from === payee && ev.to !== payee) left += ev.value;
  }
  const found = [];
  for (const a of calls) {
    const have = delivered.get(a.from) ?? 0n;
    const got = have < a.value ? have : a.value;
    delivered.set(a.from, have - got);
    const i = memos.indexOf(a.memo);
    if (i >= 0) {
      const p = { from: a.from, sent: a.value, arrived: got, txId: item.id };
      out[i].push(p);
      found.push(p);
    }
  }
  for (const p of found) {
    const take = left < p.arrived ? left : p.arrived;
    p.arrived -= take;
    left -= take;
  }
  return out;
}

/**
 * Is the request paid? Reads the payee's newest history (up to LIMITS.historyEntries entries).
 * Returns { status: 'paid' | 'part' | 'unpaid', paid (raw, sum), payments: [{ from, sent, arrived, txId }],
 *           searched, complete }.
 */
export async function findPayment(url, req, rawAmount, { maxEntries = LIMITS.historyEntries, ...options } = {}) {
  const memo = memoFor(req.id);
  const payments = [];
  let before = null;
  let searched = 0;
  let complete = false;
  while (searched < maxEntries) {
    const { items, next } = await readHistoryPage(url, req.to, { before, limit: Math.min(LIMITS.historyPage, maxEntries - searched), ...options });
    for (const item of items) payments.push(...paymentsIn(item, { token: req.token, payee: req.to, memo }));
    searched += items.length;
    if (next === null || items.length === 0) {
      complete = true;
      break;
    }
    before = next;
  }
  const paid = payments.reduce((s, p) => s + p.arrived, 0n);
  const status = paid >= BigInt(rawAmount) ? 'paid' : paid > 0n ? 'part' : 'unpaid';
  return { status, paid, payments, searched, complete };
}
