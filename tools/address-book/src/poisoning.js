// Address poisoning alarm (item 69, an upgrade of the address book).
//
// The trick: a scammer makes an address that starts and ends like one you really send to, then sends
// you a tiny (often zero) transfer from it, so it shows up in your history. Next time you copy "the
// usual address" from your history, you copy theirs. This scans a wallet's recent history and flags
// every address in it that looks like one of your real contacts without being it.
//
// Your real contacts: addresses this wallet SENT coins to, plus the addresses saved in your address book.
// READ ONLY: history is read with the wallet history tool's read-only helper; nothing is signed or sent.
// No dependencies: Node 22+ and browsers. Pages show everything with textContent only.

import { decodeTokenEvent, readHistoryPage } from '../../wallet-history/src/history.js';
import { looksAlike } from './address-book.js';

export const SCAN_LIMITS = Object.freeze({ pages: 10, pageSize: 50 });

/**
 * Every token transfer in history items (readEntry output) that involves `owner`:
 * [{ from, to, value (BigInt), token, tx, seq }].
 */
export function transfersOf(owner, items) {
  const out = [];
  for (const item of items ?? []) {
    if (item?.kind !== 'tx' || item.reverted) continue;
    for (const e of item.events ?? []) {
      const ev = decodeTokenEvent(e.name, e.data);
      if (ev?.kind !== 'transfer' || (ev.from !== owner && ev.to !== owner)) continue;
      out.push({ from: ev.from, to: ev.to, value: ev.value, token: e.source, tx: item.id, seq: item.seq });
    }
  }
  return out;
}

/**
 * The look-alikes: [{ fake, real, realName, sentToFake, received, smallest, token, tx }], worst first.
 *   real      = a contact (sent to, or in the book); fake = an address in the history that looks like it.
 *   sentToFake = this wallet already sent coins to the look-alike (the trick may have worked).
 *   received  = how many transfers came in from the look-alike; smallest = the smallest of them.
 * book: { entries: [{ address, label }] } (the address book).
 */
export function findPoisoning(owner, items, { book = { entries: [] } } = {}) {
  const transfers = transfersOf(owner, items);
  const names = new Map((book?.entries ?? []).map((e) => [e.address, e.label]));
  const sentTo = new Map(); // address -> how many times this wallet sent to it
  for (const t of transfers) if (t.from === owner && t.to !== owner) sentTo.set(t.to, (sentTo.get(t.to) ?? 0) + 1);
  const contacts = new Set([...sentTo.keys(), ...names.keys()]);
  const seen = new Map(); // every other address in the history -> its transfers
  for (const t of transfers) {
    const other = t.from === owner ? t.to : t.from;
    if (other === owner) continue;
    seen.set(other, [...(seen.get(other) ?? []), t]);
  }
  const out = [];
  for (const [address, list] of seen) {
    for (const real of contacts) {
      if (real === address || !looksAlike(address, real)) continue;
      // Two look-alikes this wallet both sent to: the one sent to more often, or the one in the book, is the real one.
      if (names.has(address) && !names.has(real)) continue;
      if (!names.has(address) && !names.has(real)) {
        const a = sentTo.get(address) ?? 0; const r = sentTo.get(real) ?? 0;
        if (a > r || (a === r && address < real)) continue; // a tie is shown once
      }
      const incoming = list.filter((t) => t.to === owner);
      const smallest = incoming.reduce((min, t) => (min === null || t.value < min.value ? t : min), null);
      out.push({
        fake: address, real, realName: names.get(real) ?? null, sentToFake: sentTo.get(address) ?? 0,
        received: incoming.length, smallest: smallest?.value ?? null, token: smallest?.token ?? list[0].token, tx: (smallest ?? list[0]).tx,
      });
    }
  }
  return out.sort((a, b) => (b.sentToFake > 0) - (a.sentToFake > 0) || b.received - a.received || a.fake.localeCompare(b.fake));
}

/** The parts of an address to show: the matching start and end, and the middle that differs. */
export function splitForShow(address, other) {
  let start = 0;
  while (start < address.length && address[start] === other[start]) start += 1;
  let end = 0;
  while (end < address.length - start && address[address.length - 1 - end] === other[other.length - 1 - end]) end += 1;
  return { start: address.slice(0, start), middle: address.slice(start, address.length - end), end: address.slice(address.length - end) };
}

/**
 * Reads up to `pages` pages of the wallet's history (newest first) and finds the look-alikes.
 * Returns { found, scanned, complete } (complete: the whole history was read).
 */
export async function scanForPoisoning(url, owner, { book, pages = SCAN_LIMITS.pages, pageSize = SCAN_LIMITS.pageSize, ...options } = {}) {
  const items = [];
  let before = null;
  let complete = false;
  for (let i = 0; i < Math.max(1, Math.min(SCAN_LIMITS.pages, pages)); i += 1) {
    const page = await readHistoryPage(url, owner, { before, limit: pageSize, ...options });
    items.push(...page.items);
    if (page.next === null) {
      complete = true;
      break;
    }
    before = page.next;
  }
  return { found: findPoisoning(owner, items, { book }), scanned: items.length, complete };
}
