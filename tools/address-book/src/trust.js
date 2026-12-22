// Wallet trust check (item 73, part of the address check): before a person-to-person deal, how old a
// wallet is and when it was last active, next to the scam reports and @names the check already reads.
//
// READ ONLY: two account history reads (the newest entry, then the oldest) and the times of their
// blocks. Nothing here signs or sends anything. Escrow itself stays on A Few Pools.
//
// Everything read from the chain is data: pages show it with textContent only.

import { rpc } from '../../upgrade-transparency/src/upgrades.js';
import { addTimes, readEntry } from '../../wallet-history/src/history.js';

const DAY = 86_400_000;
// A wallet first seen less than this long ago is "brand new" (amber before a deal) or "young" (a note).
export const BRAND_NEW_DAYS = 7;
export const YOUNG_DAYS = 30;

async function oneEntry(url, address, ascending, options) {
  const params = { address, limit: 1, ascending, irreversible: false };
  if (ascending) params.seq_num = '0';
  const answer = await rpc(url, 'account_history.get_account_history', params, options);
  const value = Array.isArray(answer?.values) ? answer.values[0] : null;
  return value ? readEntry(value) : null;
}

/**
 * When an address was first and last seen on chain, from its account history.
 * Returns { entries, first, last } (times in ms, or null when the node could not place them), or
 * { error } on a failed read. entries = how many history entries it has.
 */
export async function readAge(url, address, { fetchFn = globalThis.fetch, timeoutMs = 15_000 } = {}) {
  const options = { fetchFn, timeoutMs };
  try {
    const newest = await oneEntry(url, address, false, options);
    if (!newest) return { entries: 0, first: null, last: null };
    const oldest = newest.seq === 0n ? newest : await oneEntry(url, address, true, options);
    const items = await addTimes(url, oldest && oldest !== newest ? [newest, oldest] : [newest], options);
    const timeOf = (item) => (Number.isFinite(item?.time) && item.time > 0 ? item.time : null);
    return { entries: Number(newest.seq) + 1, last: timeOf(items[0]), first: timeOf(items[items.length - 1]) };
  } catch (error) {
    return { error: String(error?.message ?? error).slice(0, 200) };
  }
}

// "3 days", "about 5 months", "about 2 years".
export function ageWords(ms) {
  const days = Math.max(0, Math.floor(ms / DAY));
  if (days < 1) return 'less than a day';
  if (days < 60) return `${days} day${days === 1 ? '' : 's'}`;
  if (days < 730) return `about ${Math.round(days / 30.44)} months`;
  return `about ${Math.round(days / 365.25)} years`;
}

const dateOf = (ms) => new Date(ms).toISOString().slice(0, 10);

/**
 * Plain findings ({ level, text }) for a wallet's age, for a person-to-person deal. Plain wallets only get
 * the "brand new" warning: a contract's age says little about who you are dealing with.
 */
export function ageFindings(age, { isContract = false, now = Date.now() } = {}) {
  if (!age || age.error || !age.entries) return [];
  const out = [];
  if (age.first === null) {
    out.push({ level: 'info', text: 'The node could not say when this address was first used.' });
  } else {
    const days = (now - age.first) / DAY;
    const text = `First seen on Koinos ${ageWords(now - age.first)} ago (${dateOf(age.first)}).`;
    if (!isContract && days < BRAND_NEW_DAYS) out.push({ level: 'warning', text: `${text} A brand-new wallet: scammers often use a fresh wallet for one deal. Start with a small amount, or use escrow on A Few Pools.` });
    else if (!isContract && days < YOUNG_DAYS) out.push({ level: 'info', text: `${text} A young wallet: in a deal with someone you don't know, start small.` });
    else out.push({ level: 'info', text });
  }
  if (age.last !== null) out.push({ level: 'info', text: `Last active ${age.last >= now - DAY ? 'today' : `${ageWords(now - age.last)} ago`} (${dateOf(age.last)}).` });
  return out;
}

/**
 * The short "Before a deal" card: [{ label, value }] from a checkAddress result's facts. Says only what was read;
 * a read that failed says so.
 */
export function dealCard(facts, { now = Date.now() } = {}) {
  const age = facts?.age;
  const rows = [];
  const ageValue = !age ? 'not read' : age.error ? 'could not read' : !age.entries ? 'never used' : age.first === null ? 'unknown' : `${ageWords(now - age.first)} (since ${dateOf(age.first)})`;
  rows.push({ label: 'Wallet age', value: ageValue });
  rows.push({ label: 'Last active', value: age?.last ? dateOf(age.last) : age?.entries === 0 ? 'never' : 'unknown' });
  rows.push({ label: 'Scam reports', value: facts?.report ? `reported (checked report #${facts.report.issue})` : facts?.reportsMissing ? 'our list did not load' : 'none on our checked list' });
  const names = facts?.names;
  rows.push({ label: '@name', value: names?.main ? `@${names.main}` : names ? 'none' : 'not read' });
  return rows;
}
