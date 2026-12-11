// Sponsor spots (item 151): one "Featured project" spot on Home and on the token pages, always labelled Sponsored,
// paid up front in KOIN. No ad network, no tracking, and paying never changes a grade, warning or verified mark (the
// spot is drawn by its own script, apart from every check).
//
// How a project books (all public, nothing private is stored):
//  1. It opens a "Book a sponsor spot" issue on GitHub (project name, one line, a link, how many weeks).
//  2. Carl reads it and adds the label "sponsor-approved" (only maintainers can). Nothing shows before that.
//  3. It pays with the Pay me link on the issue's booking line: KOIN to the donate address, memo pay:<booking id>.
//  4. A run by hand (`npm run sponsor-spots`, READ ONLY) reads the approved issues and the donate address's history,
//     and puts every paid booking in the queue: it starts the Monday (UTC) after it was paid in full, or when the
//     one before it ends, and runs for the weeks paid. It writes site/sponsor-spots/spots.json for the pages.
//  5. Weeks with no booking show A Few Pools and Knode Games on the token pages (Home already has them).
//
// Bookings are closed while PRICE_PER_WEEK_KOIN is null: Carl sets the price.
// Runs in Node.js 22+ and the browser; no dependencies.

import { KOIN, memoFor, paymentsInMany } from '../../pay-links/src/request.js';
import { foldLookAlikes, looksLikeAtName, plainText } from '../../kit/src/text.js';

export const FORMAT = 'koinos-tools-sponsor-spots/1';
export const PRICE_PER_WEEK_KOIN = null; // Carl sets this (a whole number of KOIN); null = bookings closed
export const APPROVED_LABEL = 'sponsor-approved';
export const LIMITS = Object.freeze({ project: 40, line: 90, link: 200, weeks: 8, bookings: 52, queueWeeks: 26 });
export const DAY = 86_400_000;
export const WEEK = 7 * DAY;
const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const ADDRESS = /^1[1-9A-HJ-NP-Za-km-z]{25,34}$/;

// Shown in weeks with no paid booking (on the token pages only: Home has its own Friends cards).
export const HOUSE = Object.freeze([
  Object.freeze({ project: 'A Few Pools', line: 'Swap Koinos tokens across pools in one place, or add a pool and get a share of swap fees.', link: 'https://afewpools.com/?ref=tools' }),
  Object.freeze({ project: 'Knode Games', line: 'Fair games on Koinos, plus handy node and Mana tools.', link: 'https://knodegames.com/' }),
]);

/** The booking id of an issue: "Sponsor" + the issue number in base58, padded with 1s to 12 characters (a Pay me id). */
export function bookingId(issue) {
  let n = Number(issue);
  if (!Number.isSafeInteger(n) || n < 1 || n >= 58 ** 5) throw new Error('Bad issue number.');
  let tail = '';
  while (n > 0) {
    tail = B58[n % 58] + tail;
    n = Math.floor(n / 58);
  }
  return `Sponsor${tail.padStart(5, '1')}`;
}

/** One plain line: no control or hidden characters, spaces squeezed, at most `max` characters. */
export function plainLine(text, max) {
  const s = plainText(text); // AB-145: also the blank letters that are not "format" characters
  return s.length > max ? null : s;
}

/** True when a sponsor's text could read as Koinos Tools speaking (paid spots must never look like our own advice). */
export function soundsOfficial(text) {
  // AB-145: look-alike letters (Cyrillic о, Greek ο, í) are folded to a-z first.
  const t = foldLookAlikes(String(text ?? '').normalize('NFKC')).replace(/[^a-z0-9]+/g, ' ');
  return /\bkoinos ?tools\b|\bofficial\b|\bverified\b/.test(t);
}

/** A sponsor's link: https only, a real host name (no IP, no port, no user name), at most 200 characters. */
export function checkLink(text) {
  let u;
  try {
    u = new URL(String(text ?? '').trim());
  } catch {
    return null;
  }
  if (u.protocol !== 'https:' || u.username || u.password || u.port) return null;
  if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(u.hostname) || /^[\d.]+$/.test(u.hostname) || !/[a-z]/.test(u.hostname.split('.').pop())) return null;
  return u.href.length > LIMITS.link ? null : u.href;
}

// The form's answers in an issue body: "### <label>\n\n<answer>" blocks (GitHub issue forms).
function formAnswers(body) {
  const out = {};
  for (const part of String(body ?? '').split(/^### /m).slice(1)) {
    const [label, ...rest] = part.split('\n');
    const value = rest.join('\n').trim();
    out[label.trim().toLowerCase()] = value === '_No response_' ? '' : value;
  }
  return out;
}

/** A booking from an approved issue: { issue, id, project, line, link, weeks } or { issue, problem }. */
export function readBooking(issue) {
  const number = Number(issue?.number);
  if (!Number.isSafeInteger(number) || number < 1) return null;
  const a = formAnswers(issue.body);
  const project = plainLine(a['project name'], LIMITS.project);
  const line = plainLine(a['one line about it'], LIMITS.line);
  const link = checkLink(a['link']);
  const weeks = Number(a['how many weeks?']);
  let problem = null;
  if (!project) problem = `The project name must be 1 to ${LIMITS.project} characters.`;
  else if (looksLikeAtName(project)) problem = 'The project name cannot start with "@" (that reads like an on-chain @name).';
  else if (soundsOfficial(project) || soundsOfficial(line)) problem = 'A sponsor spot cannot sound like Koinos Tools itself (no "Koinos Tools", "official" or "verified").';
  else if (!line) problem = `The line must be 1 to ${LIMITS.line} characters.`;
  else if (!link) problem = 'The link must be a plain https:// address.';
  else if (!Number.isInteger(weeks) || weeks < 1 || weeks > LIMITS.weeks) problem = `Weeks must be 1 to ${LIMITS.weeks}.`;
  if (problem) return { issue: number, problem };
  return { issue: number, id: bookingId(number), project, line, link, weeks };
}

/** The Monday 00:00 UTC strictly after a time. */
export function nextMonday(ms) {
  const d = new Date(ms);
  const day = d.getUTCDay(); // 0 Sunday .. 6 Saturday
  const add = ((8 - day) % 7) || 7;
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + add);
}

/**
 * Payments for every booking from history items (readHistoryPage + addTimes): { [id]: [{ arrived, time, txId }] }.
 * Only KOIN to the donate address with the booking's memo counts, in transactions that did not fail (pay links' rules).
 */
export function bookingPayments(items, bookings, payee) {
  const ids = bookings.map((b) => b.id);
  const out = Object.fromEntries(ids.map((id) => [id, []]));
  const seen = new Set(); // a transaction listed twice (two nodes, overlapping pages) counts once
  for (const item of items) {
    if (item?.id) {
      if (seen.has(item.id)) continue;
      seen.add(item.id);
    }
    const found = paymentsInMany(item, { token: KOIN, payee, memos: ids.map(memoFor) });
    found.forEach((list, i) => {
      for (const p of list) out[ids[i]].push({ arrived: p.arrived, time: item.time ?? null, txId: p.txId });
    });
  }
  return out;
}

/**
 * The queue: paid bookings in the order they were paid in full, each starting the Monday after that (or when the one
 * before ends) and lasting the weeks booked. Bookings not paid in full are listed as waiting. A booking can only be
 * paid at the price shown when it was paid; the price is read from PRICE_PER_WEEK_KOIN.
 */
export function schedule(bookings, payments, { pricePerWeekKoin = PRICE_PER_WEEK_KOIN } = {}) {
  const wait = (b, paidRaw, needed) => ({ issue: b.issue, id: b.id, project: b.project, weeks: b.weeks, paid: paidRaw, needed });
  if (pricePerWeekKoin === null) return { spots: [], waiting: bookings.filter((b) => !b.problem).map((b) => wait(b, '0', null)) };
  const price = BigInt(pricePerWeekKoin) * 100_000_000n;
  const paid = [];
  const waiting = [];
  for (const b of bookings) {
    if (b.problem) continue;
    const needed = price * BigInt(b.weeks);
    let sum = 0n;
    let at = null;
    for (const p of [...(payments[b.id] ?? [])].filter((x) => Number.isFinite(x.time)).sort((x, y) => x.time - y.time)) {
      sum += p.arrived;
      if (sum >= needed) {
        at = p.time;
        break;
      }
    }
    if (at === null) waiting.push(wait(b, sum.toString(), needed.toString()));
    else paid.push({ ...b, paidAt: at });
  }
  paid.sort((x, y) => x.paidAt - y.paidAt || x.issue - y.issue);
  const spots = [];
  let free = 0;
  for (const b of paid) {
    const start = Math.max(nextMonday(b.paidAt), free);
    const end = start + b.weeks * WEEK;
    free = end;
    spots.push({ issue: b.issue, project: b.project, line: b.line, link: b.link, start, end });
  }
  return { spots, waiting };
}

/** The spot to show at a time: a paid one, else (unless home) the house spot of that week. */
export function spotAt(spots, now = Date.now(), { home = false } = {}) {
  const paid = spots.find((s) => s.start <= now && now < s.end);
  if (paid) return { ...paid, sponsored: true };
  if (home) return null;
  return { ...HOUSE[Math.floor(now / WEEK) % HOUSE.length], sponsored: false };
}

/** Checks the spots file before a page shows it (the pages use this, never the file as it is). Returns the spots. */
export function checkSpots(data) {
  if (data?.format !== FORMAT || !Array.isArray(data.spots) || data.spots.length > LIMITS.bookings) throw new Error('The sponsor spots file is damaged.');
  return data.spots.map((s) => {
    const project = plainLine(s?.project, LIMITS.project);
    const line = plainLine(s?.line, LIMITS.line);
    const link = checkLink(s?.link);
    if (!project || !line || !link || !Number.isFinite(s.start) || !Number.isFinite(s.end) || s.end <= s.start) throw new Error('The sponsor spots file is damaged.');
    return { issue: Number(s.issue) || null, project, line, link, start: s.start, end: s.end };
  });
}

/** Reads the donate address's history back `days` days (or maxPages pages) and builds the spots file. */
export async function buildSpots({ issues, payee, now = Date.now(), days = 120, maxPages = 40, read, pricePerWeekKoin = PRICE_PER_WEEK_KOIN }) {
  if (!ADDRESS.test(payee ?? '')) throw new Error('No donate address is set in site/tools.json.');
  const approved = (issues ?? []).filter((i) => (i?.labels ?? []).some((l) => (l?.name ?? l) === APPROVED_LABEL) && !i.pull_request);
  const bookings = approved.map(readBooking).filter(Boolean).slice(0, LIMITS.bookings);
  const items = [];
  if (pricePerWeekKoin !== null && bookings.some((b) => !b.problem)) {
    let before = null;
    for (let page = 0; page < maxPages; page += 1) {
      const { items: got, next } = await read.page(before);
      const timed = await read.times(got);
      items.push(...timed);
      const oldest = timed.reduce((m, i) => (Number.isFinite(i.time) ? Math.min(m, i.time) : m), Infinity);
      if (next === null || oldest < now - days * DAY) break;
      before = next;
    }
  }
  const { spots, waiting } = schedule(bookings, bookingPayments(items, bookings.filter((b) => !b.problem), payee), { pricePerWeekKoin });
  // Spots that ended more than a week ago are left out; the queue never reaches past 26 weeks ahead.
  const kept = spots.filter((s) => s.end > now - WEEK && s.start < now + LIMITS.queueWeeks * WEEK);
  return {
    format: FORMAT,
    updated: now,
    pricePerWeekKoin,
    payee,
    spots: kept,
    waiting,
    problems: bookings.filter((b) => b.problem).map((b) => ({ issue: b.issue, problem: b.problem })),
  };
}

/** The bookings waiting for payment, checked for the booking page: [{ issue, id, project, weeks, paid, needed }]. */
export function checkWaiting(data) {
  if (!Array.isArray(data?.waiting) || data.waiting.length > LIMITS.bookings) throw new Error('The sponsor spots file is damaged.');
  return data.waiting.map((w) => {
    const issue = Number(w?.issue);
    const project = plainLine(w?.project, LIMITS.project);
    const weeks = Number(w?.weeks);
    if (!Number.isSafeInteger(issue) || issue < 1 || w.id !== bookingId(issue) || !project || !Number.isInteger(weeks) || weeks < 1 || weeks > LIMITS.weeks) {
      throw new Error('The sponsor spots file is damaged.');
    }
    const raw = (x) => (typeof x === 'string' && /^\d{1,30}$/.test(x) ? BigInt(x) : null);
    return { issue, id: w.id, project, weeks, paid: raw(w.paid) ?? 0n, needed: raw(w.needed) };
  });
}
