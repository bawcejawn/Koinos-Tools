// Weekly challenge: one shared goal a week for the whole Koinos community, with a progress bar counted from the chain.
// Runs in Node.js 22+ and in the browser. It reads NO node itself: the counts come from This week on Koinos
// (site/this-week/data/week.json, the irreversible mainnet blocks, refreshed by the Pages build every 30 minutes).
// The week's goal and target are fixed once per week by the Pages build (setChallenge, in challenge.json), from the
// week before, so the finish line never moves during a week. Pure functions only: no network, no storage.

export const STANDARD = 'koinos-weekly-challenge/1';
export const DAY_MS = 86_400_000;
export const KEEP_RESULTS = 12;
const ADDRESS = /^1[1-9A-HJ-NP-Za-km-z]{25,34}$/;

export const AFP_POOL = '17JXKTCKbhAemkUnU7414frEXBj2X6DebR';
export const AFP_BASKETS = '175Wqv9SybhhC4j27wRYqFGRHmQ3k153Ch';
export const KOINDX_SWAP = '17e1q6Fh5RgnuA8K7v4KvXXH4k9qHgsT5s';
// Where @names are made on this site (NICKNAMES_MAINNET in tools/names; a test ties them), not the chain's own name service.
export const NICKNAMES = '1KD9Es7LBBjA1FY3ViCgQJ7e6WH1ipKbhz';

/**
 * The goals, in the order the weeks take turns. count(days) adds up one week from week.json's days.
 * floor: the smallest target, so a quiet week still gets a real goal. help: what a person can do to add one.
 */
export const GOALS = Object.freeze([
  {
    id: 'wallets', icon: '👋', title: 'Wallets out and about', unit: 'wallets',
    says: 'different wallets send at least one transaction this week', floor: 100,
    help: [{ label: 'Send a friend a little KOIN', href: '../pay-links/' }, { label: 'Make an @name', href: '../names/' }],
    count: (days) => new Set(days.flatMap((d) => d.payers)).size,
  },
  {
    id: 'afp', icon: '🏊', title: 'A Few Pools week', unit: 'pool moves',
    says: 'swaps, adds and removes on A Few Pools this week', floor: 50,
    help: [{ label: 'Swap on A Few Pools', href: 'https://afewpools.com/swap.html?ref=tools' }, { label: 'See pool depth first', href: '../pool-depth/' }],
    count: (days) => sum(days, (d) => (d.calls[AFP_POOL] ?? 0) + (d.calls[AFP_BASKETS] ?? 0)),
  },
  {
    id: 'tx', icon: '📦', title: 'Busy blocks', unit: 'transactions',
    says: 'transactions on Koinos this week, from everyone together', floor: 1000,
    help: [{ label: 'Check your Mana first', href: '../mana-calculator/' }, { label: 'Send with a Pay me link', href: '../pay-links/' }],
    count: (days) => sum(days, (d) => d.tx),
  },
  {
    id: 'names', icon: '📛', title: 'Name week', unit: '@names made or changed',
    says: '@names made, renewed or changed this week', floor: 10,
    help: [{ label: 'Make or look up an @name', href: '../names/' }],
    count: (days) => sum(days, (d) => d.calls[NICKNAMES] ?? 0),
  },
  {
    id: 'koindx', icon: '🔁', title: 'KoinDX week', unit: 'KoinDX moves',
    says: 'swaps, adds and removes on KoinDX this week', floor: 50,
    help: [{ label: 'Swap on KoinDX', href: 'https://koindx.com/swap' }, { label: 'Get a fair price check', href: '../twap-price/' }],
    count: (days) => sum(days, (d) => d.calls[KOINDX_SWAP] ?? 0),
  },
  {
    id: 'contracts', icon: '🧩', title: 'Try something new', unit: 'contracts',
    says: 'different apps and contracts used this week', floor: 30,
    help: [{ label: 'Find a contract to try', href: '../contract-finder/' }, { label: 'Check it is safe first', href: '../contract-safety/' }],
    count: (days) => new Set(days.flatMap((d) => Object.keys(d.calls))).size,
  },
]);

function sum(list, f) {
  let n = 0;
  for (const x of list) n += f(x);
  return n;
}

/** UTC week number (weeks start on Monday 00:00 UTC). */
export const weekOf = (ms) => Math.floor((Math.floor(Number(ms) / DAY_MS) + 3) / 7);
/** The 7 dates (YYYY-MM-DD) of a week, Monday first. */
export const weekDates = (week) => Array.from({ length: 7 }, (_, i) => new Date((week * 7 - 3 + i) * DAY_MS).toISOString().slice(0, 10));
/** The week's goal: they take turns, so each comes back every few weeks. */
export const goalFor = (week) => GOALS[((week % GOALS.length) + GOALS.length) % GOALS.length];
export const goalById = (id) => GOALS.find((g) => g.id === id) ?? null;

/** The goals of the next few weeks: [{ week, starts (YYYY-MM-DD), goal }]. They take turns, so they are known ahead. */
export const comingUp = (week, count = 3) => Array.from({ length: count }, (_, i) => ({ week: week + i + 1, starts: weekDates(week + i + 1)[0], goal: goalFor(week + i + 1) }));

/** A week's days from week.json, only the ones it has (clean, so a damaged day counts as nothing). */
export function daysOf(weekFile, week) {
  const days = weekFile?.days && typeof weekFile.days === 'object' ? weekFile.days : {};
  const out = [];
  for (const date of weekDates(week)) {
    const d = Object.hasOwn(days, date) ? days[date] : null;
    if (!d || typeof d !== 'object') continue;
    out.push({
      date,
      tx: Number.isSafeInteger(d.tx) && d.tx >= 0 ? d.tx : 0,
      payers: Array.isArray(d.payers) ? d.payers.filter((p) => typeof p === 'string' && ADDRESS.test(p)) : [],
      calls: Object.fromEntries(Object.entries(d.calls && typeof d.calls === 'object' ? d.calls : {})
        .filter(([c, n]) => ADDRESS.test(c) && Number.isSafeInteger(n) && n >= 0)),
    });
  }
  return out;
}

/** A target people can read: 10% more than the base, rounded up to 2 leading digits (1,234 -> 1,400). */
export function niceTarget(base, floor) {
  const want = Math.max(floor, Math.ceil(base * 1.1));
  const step = 10 ** Math.max(0, String(want).length - 2);
  return Math.ceil(want / step) * step;
}

/**
 * The challenge file for `now`, from the earlier one and week.json. Called by the Pages build every run.
 * - Same week as before: kept as is (the target never moves during a week).
 * - New week: last week's result is saved, and this week's target is set from last week's days
 *   (the days week.json still has, scaled to 7; the goal's floor when there are none).
 */
export function setChallenge({ previous, weekFile, now = Date.now() }) {
  const week = weekOf(now);
  const prev = readChallenge(previous);
  if (prev && prev.week === week) return prev;
  const results = prev ? [...prev.results] : [];
  if (prev && prev.week < week) {
    const g = goalById(prev.goal);
    const total = g ? g.count(daysOf(weekFile, prev.week)) : 0;
    results.push({ week: prev.week, goal: prev.goal, target: prev.target, total, met: total >= prev.target });
  }
  const goal = goalFor(week);
  const last = daysOf(weekFile, week - 1);
  const complete = last.filter((d) => d.date < weekDates(week)[0]);
  // a whole goal counts unique things (wallets, contracts) over the week, so scaling by days only fits sums;
  // with fewer than 7 days of last week, unique counts use what is there, sums are scaled up to 7
  const unique = goal.id === 'wallets' || goal.id === 'contracts';
  const base = complete.length ? (unique ? goal.count(complete) : (goal.count(complete) / complete.length) * 7) : 0;
  return {
    standard: STANDARD,
    week,
    goal: goal.id,
    target: niceTarget(Math.round(base), goal.floor),
    basis: { days: complete.length, total: complete.length ? goal.count(complete) : 0 },
    setAt: new Date(now).toISOString(),
    results: results.slice(-KEEP_RESULTS),
  };
}

/** A challenge file, checked: null when missing or damaged. */
export function readChallenge(file) {
  const f = typeof file === 'string' ? safeParse(file) : file;
  const count = (n) => Number.isSafeInteger(n) && n >= 0;
  if (!f || typeof f !== 'object' || f.standard !== STANDARD || !Number.isSafeInteger(f.week) || !goalById(f.goal)
    || !count(f.target) || f.target < 1 || !Array.isArray(f.results) || f.results.length > KEEP_RESULTS + 1) return null;
  const results = f.results.filter((r) => r && Number.isSafeInteger(r.week) && r.week < f.week && goalById(r.goal)
    && count(r.target) && count(r.total)).map((r) => ({ week: r.week, goal: r.goal, target: r.target, total: r.total, met: r.total >= r.target }));
  return {
    standard: STANDARD, week: f.week, goal: f.goal, target: f.target,
    basis: { days: count(f.basis?.days) ? f.basis.days : 0, total: count(f.basis?.total) ? f.basis.total : 0 },
    setAt: typeof f.setAt === 'string' && Number.isFinite(Date.parse(f.setAt)) ? f.setAt : null,
    results,
  };
}

function safeParse(text) {
  try { return JSON.parse(text); } catch { return null; }
}

/**
 * What the page shows: { goal, target, total, share (0..1), met, daysLeft, counted (ISO time of the last block
 * counted), stale (the counts are over 3 hours old), wrongWeek (the challenge file is not for this week yet) }.
 */
export function progress({ challenge, weekFile, now = Date.now() }) {
  const c = readChallenge(challenge);
  if (!c) throw new Error('This week\'s challenge did not load. Try again in a minute.');
  const week = weekOf(now);
  const goal = goalById(c.goal);
  const total = goal.count(daysOf(weekFile, c.week));
  const end = (c.week * 7 - 3 + 7) * DAY_MS;
  const counted = typeof weekFile?.cursorAt === 'string' && Number.isFinite(Date.parse(weekFile.cursorAt)) ? weekFile.cursorAt : null;
  return {
    week: c.week, goal, target: c.target, total, share: Math.min(1, total / c.target), met: total >= c.target,
    daysLeft: Math.max(0, Math.ceil((end - now) / DAY_MS)), counted,
    stale: !counted || now - Date.parse(counted) > 3 * 3600_000, wrongWeek: c.week !== week, results: c.results,
  };
}

/**
 * Is the community on time? due: where the bar should be by now to finish on Sunday (0..1, from the last block
 * counted), says: a plain line. Null once the goal is met or while nothing is counted for this week.
 */
export function paceOf(p) {
  if (p.met || !p.counted) return null;
  const start = (p.week * 7 - 3) * DAY_MS;
  const due = (Date.parse(p.counted) - start) / (7 * DAY_MS);
  if (due <= 0 || due >= 1) return null;
  return { due, says: p.share >= due ? 'Ahead of the pace: keep it going!' : 'A little behind the pace: every one counts today.' };
}

/** One plain line about where the community stands. */
export function said(p) {
  const n = (x) => x.toLocaleString('en-US');
  if (p.met) return `Done! ${n(p.total)} ${p.goal.unit}, past the ${n(p.target)} goal. Everything more is a bonus.`;
  const left = p.target - p.total;
  const days = p.daysLeft === 1 ? '1 day' : `${p.daysLeft} days`;
  return `${n(p.total)} of ${n(p.target)} ${p.goal.unit}: ${n(left)} to go, ${days} left.`;
}

/** A line to share: the goal and the bar, nothing about anyone's wallet. */
export function shareLine(p) {
  const filled = Math.round(p.share * 10);
  return `Koinos weekly challenge: ${p.goal.title} ${p.goal.icon}\n${'🟩'.repeat(filled)}${'⬜'.repeat(10 - filled)} ${Math.floor(p.share * 100)}% (${p.total.toLocaleString('en-US')} of ${p.target.toLocaleString('en-US')} ${p.goal.unit})\nhttps://koinos-tools.pages.dev/weekly-challenge/`;
}
