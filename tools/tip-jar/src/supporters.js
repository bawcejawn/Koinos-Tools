// Supporters wall (item 152, an upgrade of the tip jar): everyone who tipped Koinos Tools in the last 30 days gets
// their @name (or address) on a wall on the tip jar page, read from the chain. No sign-up, nothing to send us.
//
// A run by hand, `npm run supporters-wall` (READ ONLY),: it reads the donate address's account history from the
// public nodes, keeps KOIN transfers INTO it (at least 1 KOIN in total from one wallet in the window; reverted
// transactions never count), and writes site/tip-jar/supporters.json. The page only reads that file.
//
// Amounts are left out on purpose: the wall thanks people, it does not rank them. An @name is shown only when it is
// the wallet's main name and has no look-alike warning (a copy of "koinos" or a trusted word); otherwise the address.

import { KOIN, addTimes, decodeTokenEvent, readHistoryPage } from '../../wallet-history/src/history.js';
import { cleanName, nameProblem, nameWarnings, namesOf } from '../../names/src/names.js';

export const FORMAT = 'koinos-tools-supporters/1';
export const WALL_DAYS = 30;
export const MIN_TIP = 100_000_000n; // 1 KOIN, in its smallest units
export const MAX_SUPPORTERS = 100;
export const MAX_PAGES = 40; // 40 pages of history at most per run (the page size is the history tool's)
const DAY = 86_400_000;
const ADDRESS = /^1[1-9A-HJ-NP-Za-km-z]{25,34}$/;

/** KOIN tips into the jar from history items (readEntry results): [{ from, value, time, id }]. */
export function tipsIn(items, jar) {
  const out = [];
  const seen = new Set(); // a transaction listed twice (two nodes, overlapping pages) counts once
  for (const item of items) {
    if (item?.kind !== 'tx' || item.reverted) continue;
    if (item.id) {
      if (seen.has(item.id)) continue;
      seen.add(item.id);
    }
    for (const e of item.events ?? []) {
      if (e.source !== KOIN) continue;
      const t = decodeTokenEvent(e.name, e.data);
      if (t?.kind !== 'transfer' || t.to !== jar || t.from === jar) continue;
      out.push({ from: t.from, value: t.value, time: item.time ?? null, id: item.id });
    }
  }
  return out;
}

/** The wall from tips: one line per wallet that gave at least MIN_TIP in the window, newest first. */
export function wallFrom(tips, { now = Date.now(), days = WALL_DAYS, min = MIN_TIP, max = MAX_SUPPORTERS } = {}) {
  const since = now - days * DAY;
  const by = new Map();
  for (const t of tips) {
    if (!Number.isFinite(t.time) || t.time < since || t.time > now + DAY) continue;
    const s = by.get(t.from) ?? { address: t.from, total: 0n, last: 0 };
    s.total += t.value;
    s.last = Math.max(s.last, t.time);
    by.set(t.from, s);
  }
  return [...by.values()].filter((s) => s.total >= min).sort((a, b) => b.last - a.last || (a.address < b.address ? -1 : 1)).slice(0, max)
    .map((s) => ({ address: s.address, last: s.last, until: s.last + days * DAY }));
}

/** The name shown for a wallet: its main @name when that is a clean name with no look-alike warning, else null. */
export function safeName(main) {
  if (typeof main !== 'string') return null;
  const n = cleanName(main);
  if (!n || nameProblem(n) || nameWarnings(n).length) return null;
  return n;
}

/**
 * Reads the jar's history back to the start of the window and builds the file.
 * read: { page(before) -> { items, next }, times(items) -> items, names(address) -> { main } }.
 */
export async function buildWall({ jar, now = Date.now(), days = WALL_DAYS, read }) {
  if (!ADDRESS.test(jar ?? '')) throw new Error('No donate address is set in site/tools.json.');
  const since = now - days * DAY;
  const tips = [];
  let before = null;
  let complete = false;
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const { items, next } = await read.page(before);
    const timed = await read.times(items);
    tips.push(...tipsIn(timed, jar));
    const oldest = timed.filter((i) => i.kind === 'tx' && Number.isFinite(i.time)).reduce((m, i) => Math.min(m, i.time), Infinity);
    if (next === null || oldest < since) {
      complete = true;
      break;
    }
    before = next;
  }
  const lines = wallFrom(tips, { now, days });
  for (const line of lines) {
    try {
      line.name = safeName((await read.names(line.address))?.main);
    } catch {
      line.name = null; // a name that did not load: the address is shown
    }
  }
  return { format: FORMAT, jar, days, min: MIN_TIP.toString(), updated: now, complete, supporters: lines };
}

/** Checks a supporters file before the page shows it. Returns the clean wall or throws a plain message. */
export function checkWall(data, { jar = null } = {}) {
  if (data?.format !== FORMAT) throw new Error('The supporters list is not in a format this page knows.');
  if (!ADDRESS.test(data.jar ?? '') || (jar && data.jar !== jar)) throw new Error('The supporters list is for another address.');
  if (!Array.isArray(data.supporters) || data.supporters.length > MAX_SUPPORTERS) throw new Error('The supporters list is damaged.');
  const supporters = data.supporters.map((s) => {
    if (!ADDRESS.test(s?.address ?? '') || !Number.isFinite(s.last) || !Number.isFinite(s.until)) throw new Error('The supporters list is damaged.');
    return { address: s.address, name: safeName(s.name), last: s.last, until: s.until };
  });
  return { jar: data.jar, days: Number(data.days) || WALL_DAYS, updated: Number(data.updated) || null, supporters };
}

/** The reads buildWall needs, from the public nodes in order (history with times, and @names). */
export function nodeReads(nodes, jar, options = {}) {
  const tryNodes = async (fn) => {
    let last;
    for (const url of nodes) {
      try {
        return await fn(url);
      } catch (e) {
        last = e;
      }
    }
    throw last;
  };
  return {
    page: (before) => tryNodes((url) => readHistoryPage(url, jar, { before, ...options })),
    times: (items) => tryNodes((url) => addTimes(url, items, options)),
    names: (address) => tryNodes((url) => namesOf(url, address, options)),
  };
}
