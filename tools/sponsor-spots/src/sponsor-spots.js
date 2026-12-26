// Sponsor spots (item 151): one "Featured project" spot on Home and on the token pages, always labelled Sponsored,
// paid up front in KOIN. No ad network, no tracking, and paying never changes a grade, warning or verified mark (the
// spot is drawn by its own script, apart from every check).
//
// How a project books (all public, nothing private is stored):
//  1. It opens a "Book a sponsor spot" issue on GitHub (project name, one line, a link, how many weeks).
//  2. Carl reads it and adds the label "sponsor-approved" (only maintainers can). Nothing shows before that.
//  3. A run by hand (`npm run sponsor-spots`, READ ONLY) copies the approved booking into spots.json: its words, link,
//     weeks and price stay as they were in that run, whatever happens to the issue or the price later. The pull request
//     that brings the file in shows those words once more before anything is published.
//  4. It pays with the Pay me link on the booking page: KOIN to the donate address, memo pay:<booking id>.
//  5. The next run reads the donate address's history and puts every booking paid in full in the queue: it starts the
//     Monday (UTC) after that run, or when the one before it ends, so it always gets its full weeks. A spot in the
//     queue never moves again.
//  6. Weeks with no booking show A Few Pools and Knode Games on the token pages (Home already has them).
//
// The price is PRICE_PER_WEEK_KOIN, only here: the page and the runs read it. null closes bookings.
// Runs in Node.js 22+ and the browser; no dependencies.

import { KOIN, memoFor, paymentsInMany } from '../../pay-links/src/request.js';
import { foldLookAlikes, looksLikeAtName, plainText } from '../../kit/src/text.js';

export const FORMAT = 'koinos-tools-sponsor-spots/1';
export const PRICE_PER_WEEK_KOIN = 10; // Carl, 2026-12-26: 10 KOIN a week for now (a whole number; null = bookings closed)
export const APPROVED_LABEL = 'sponsor-approved';
export const LIMITS = Object.freeze({ project: 40, line: 90, link: 200, weeks: 8, bookings: 52 });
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
 * The bookings waiting for payment: those of the last file as they were, then the newly approved ones at today's price.
 * Bookings already in the queue (`done`) are left out for good. A booking whose issue lost the approved label, or was
 * closed, is dropped unless something was paid for it.
 */
export function openBookings(bookings, { waiting = [], done = [], pricePerWeekKoin = PRICE_PER_WEEK_KOIN, now = Date.now() } = {}) {
  const skip = new Set(done);
  const approved = new Set(bookings.map((b) => b.issue));
  const kept = waiting.filter((w) => !skip.has(w.issue) && (approved.has(w.issue) || BigInt(w.paid) > 0n));
  const known = new Set(kept.map((w) => w.issue));
  if (pricePerWeekKoin === null) return kept;
  const price = BigInt(pricePerWeekKoin) * 100_000_000n;
  const added = bookings.filter((b) => !b.problem && !skip.has(b.issue) && !known.has(b.issue))
    .map((b) => ({ ...b, approvedAt: now, needed: (price * BigInt(b.weeks)).toString(), paid: '0' }));
  return [...kept, ...added];
}

/**
 * The queue. `spots` (the last file's) stay exactly as they are; every open booking paid in full goes after them, in the
 * order it was paid, starting the Monday after `now` or when the one before ends. The rest keep waiting.
 */
export function schedule(open, payments, { spots = [], now = Date.now() } = {}) {
  const paid = [];
  const waiting = [];
  for (const b of open) {
    let sum = 0n;
    let at = null;
    for (const p of [...(payments[b.id] ?? [])].filter((x) => Number.isFinite(x.time)).sort((x, y) => x.time - y.time)) {
      sum += p.arrived;
      if (at === null && sum >= BigInt(b.needed)) at = p.time;
    }
    if (at === null) waiting.push({ ...b, paid: sum.toString() });
    else paid.push({ ...b, paidAt: at });
  }
  paid.sort((x, y) => x.paidAt - y.paidAt || x.issue - y.issue);
  const queue = [...spots];
  let free = queue.reduce((end, s) => Math.max(end, s.end), nextMonday(now));
  for (const b of paid) {
    const end = free + b.weeks * WEEK;
    queue.push({ issue: b.issue, project: b.project, line: b.line, link: b.link, start: free, end });
    free = end;
  }
  return { spots: queue, waiting };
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

/**
 * Builds the next spots file from the approved issues, the last file (`previous`) and the donate address's history, read
 * back to `days` days before the oldest booking still waiting. Stops with an error when the history is longer than
 * maxPages: a payment it did not reach must never look like "not paid".
 */
export async function buildSpots({ issues, payee, previous = null, now = Date.now(), days = 120, maxPages = 40, read, pricePerWeekKoin = PRICE_PER_WEEK_KOIN }) {
  if (!ADDRESS.test(payee ?? '')) throw new Error('No donate address is set in site/tools.json.');
  const last = previous ? { spots: checkSpots(previous), waiting: checkWaiting(previous), done: checkDone(previous) } : { spots: [], waiting: [], done: [] };
  const approved = (issues ?? []).filter((i) => (i?.labels ?? []).some((l) => (l?.name ?? l) === APPROVED_LABEL) && !i.pull_request && i.state !== 'closed');
  const bookings = approved.map(readBooking).filter((b) => b && !last.done.includes(b.issue));
  const before = last.waiting.map((w) => ({ ...w, paid: w.paid.toString(), needed: w.needed.toString() }));
  const open = openBookings(bookings, { waiting: before, done: last.done, pricePerWeekKoin, now });
  if (open.length + last.spots.length > LIMITS.bookings) throw new Error(`More than ${LIMITS.bookings} bookings at once.`);
  const items = [];
  if (open.length) {
    const from = Math.min(...open.map((b) => b.approvedAt)) - days * DAY;
    let at = null;
    for (let page = 0; ; page += 1) {
      if (page === maxPages) throw new Error('The tip address has more history than one run reads. Raise maxPages.');
      const { items: got, next } = await read.page(at);
      const timed = await read.times(got);
      items.push(...timed);
      const oldest = timed.reduce((m, i) => (Number.isFinite(i.time) ? Math.min(m, i.time) : m), Infinity);
      if (next === null || oldest < from) break;
      at = next;
    }
  }
  const { spots, waiting } = schedule(open, bookingPayments(items, open, payee), { spots: last.spots, now });
  // A booking whose issue changed after it was taken: what we took is what shows. Listed so a person can look.
  const changed = bookings.filter((b) => {
    const w = before.find((x) => x.issue === b.issue);
    return w && ['project', 'line', 'link', 'weeks'].some((k) => b[k] !== w[k]);
  }).map((b) => ({ issue: b.issue, problem: 'The booking was edited after it was approved. The approved words are kept.' }));
  return {
    format: FORMAT,
    updated: now,
    pricePerWeekKoin,
    payee,
    spots: spots.filter((s) => s.end > now - WEEK), // ended more than a week ago: only its number is kept, in done
    waiting,
    done: [...new Set([...last.done, ...spots.map((s) => s.issue)])].filter(Boolean).sort((a, b) => a - b),
    problems: [...bookings.filter((b) => b.problem).map((b) => ({ issue: b.issue, problem: b.problem })), ...changed.filter((c) => !bookings.find((b) => b.issue === c.issue).problem)],
  };
}

/** The issue numbers that were put in the queue once: never taken again, however old. */
function checkDone(data) {
  const done = data?.done ?? [];
  if (!Array.isArray(done) || done.some((n) => !Number.isSafeInteger(n) || n < 1)) throw new Error('The sponsor spots file is damaged.');
  return done;
}

/** The bookings waiting for payment, checked: [{ issue, id, project, line, link, weeks, approvedAt, paid, needed }] (raw KOIN as BigInt). */
export function checkWaiting(data) {
  if (!Array.isArray(data?.waiting) || data.waiting.length > LIMITS.bookings) throw new Error('The sponsor spots file is damaged.');
  return data.waiting.map((w) => {
    const issue = Number(w?.issue);
    const project = plainLine(w?.project, LIMITS.project);
    const line = plainLine(w?.line, LIMITS.line);
    const link = checkLink(w?.link);
    const weeks = Number(w?.weeks);
    const raw = (x) => (typeof x === 'string' && /^\d{1,30}$/.test(x) ? BigInt(x) : null);
    const paid = raw(w?.paid);
    const needed = raw(w?.needed);
    if (!Number.isSafeInteger(issue) || issue < 1 || w.id !== bookingId(issue) || !project || !line || !link || !Number.isFinite(w.approvedAt)
      || !Number.isInteger(weeks) || weeks < 1 || weeks > LIMITS.weeks || paid === null || !needed || paid >= needed) {
      throw new Error('The sponsor spots file is damaged.');
    }
    return { issue, id: w.id, project, line, link, weeks, approvedAt: w.approvedAt, paid, needed };
  });
}

/** Raw KOIN as plain text for a payment link, exact: 1050000000n -> "10.5". */
export function koinText(raw) {
  const cents = (raw % 100_000_000n).toString().padStart(8, '0').replace(/0+$/, '');
  return `${raw / 100_000_000n}${cents ? `.${cents}` : ''}`;
}
