// Dead or alive (item 67, part of the token report card): when a token was last used, how busy it is,
// and how many accounts still hold it, so people can avoid abandoned projects.
//
// READ ONLY: one read of the token's newest history entries and the times of their blocks (the wallet
// history's addTimes). Nothing here signs or sends anything. Everything read from the chain is plain text.

import { rpc } from '../../token-holders/src/holders.js';
import { addTimes, readEntry } from '../../wallet-history/src/history.js';
import { ageWords } from '../../address-book/src/trust.js';

const DAY = 86_400_000;
export const ACTIVITY = Object.freeze({
  sample: 50, // newest history entries read
  recentDays: 30, // "uses in the last 30 days"
  quietDays: 90, // last used longer ago than this: quiet
  abandonedDays: 365, // and longer than this: looks abandoned
});

/**
 * The token's newest uses: { entries (in the sample), last (ms or null), recent (uses in the last 30 days),
 * more (true when every entry read was recent, so there may be more) }, or { error }. options: rpc options.
 */
export async function readTokenActivity(url, token, { now = Date.now(), ...options } = {}) {
  try {
    const answer = await rpc(url, 'account_history.get_account_history', { address: token, limit: ACTIVITY.sample, ascending: false, irreversible: false }, options);
    const items = (Array.isArray(answer?.values) ? answer.values : []).map(readEntry);
    if (!items.length) return { entries: 0, last: null, recent: 0, more: false };
    await addTimes(url, items, options);
    const times = items.map((i) => (Number.isFinite(i.time) && i.time > 0 ? i.time : null)).filter((t) => t !== null);
    const recent = times.filter((t) => t >= now - ACTIVITY.recentDays * DAY).length;
    return { entries: items.length, last: times.length ? Math.max(...times) : null, recent, more: items.length >= ACTIVITY.sample && recent === items.length };
  } catch (error) {
    return { error: String(error?.message ?? error).slice(0, 200) };
  }
}

const dateOf = (ms) => new Date(ms).toISOString().slice(0, 10);

/**
 * The "Activity" reason: alive, quiet or looks abandoned. summary: the holder summary (or null), for "N accounts
 * still hold it". A read that failed costs nothing and says so.
 */
export function activityReason(activity, summary, { now = Date.now() } = {}) {
  const still = summary?.complete ? ` ${summary.holderCount.toLocaleString('en-US')} account${summary.holderCount === 1 ? '' : 's'} still hold${summary.holderCount === 1 ? 's' : ''} it.` : '';
  if (!activity || activity.error) return { id: 'activity', level: 'unknown', title: 'Activity: could not be read', detail: `This node could not say when the token was last used${activity?.error ? ` (${activity.error})` : ''}.` };
  if (!activity.entries) return { id: 'activity', level: 'warn', title: 'Activity: never used', detail: `Nobody has moved this token yet.${still}` };
  if (activity.last === null) return { id: 'activity', level: 'unknown', title: 'Activity: last use could not be dated', detail: `This node could not say when its newest uses happened.${still}` };
  const ago = now - activity.last;
  const when = `${ago < DAY ? 'today' : `${ageWords(ago)} ago`}, ${dateOf(activity.last)}`;
  const uses = `${activity.recent}${activity.more ? '+' : ''} use${activity.recent === 1 && !activity.more ? '' : 's'} in the last ${ACTIVITY.recentDays} days.`;
  if (ago <= ACTIVITY.quietDays * DAY) return { id: 'activity', level: 'good', title: `Activity: alive (last used ${when})`, detail: `${uses}${still}` };
  if (ago <= ACTIVITY.abandonedDays * DAY) return { id: 'activity', level: 'ok', title: `Activity: quiet (last used ${when})`, detail: `Few people use it now: check its pools and news before you buy.${still}` };
  return { id: 'activity', level: 'warn', title: `Activity: looks abandoned (last used ${when})`, detail: `Nobody has moved it in over a year. Its team may be gone, its pools may be empty, and nobody may answer questions.${still}` };
}
