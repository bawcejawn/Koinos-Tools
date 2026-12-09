// Streak garden (item 122): water your plant once a day and watch it grow with your streak. Runs in Node.js 22+
// and the browser.
//
// The rules, all in UTC days:
// - Water once a day. Each day in a row adds 1 to the streak; the plant grows at 3, 7, 14, 30 and 100 days
//   (3, 7, 30 and 100 are the game kit's streak badges, so a game that saves streaks on chain shows the same marks).
// - Miss exactly one day and the free rain day covers it, once a week (weeks start Monday, UTC). The rain day
//   counts as watered, so the streak keeps going.
// - Miss more, or miss again in a week whose rain is used, and the plant wilts: the next watering plants a new
//   seed (streak 1). The best streak is kept.
//
// Pure functions of a day number (days since 1970-01-01 UTC), so tests and the page drive the same rules.
// Nothing is read from a node, signed or sent. The page keeps the state in this browser only (STORE_KEY).

export const STORE_KEY = 'koinos-tools.streak-garden.v1';
export const DAY_MS = 86_400_000;
export const HISTORY_DAYS = 60;

/** Plant stages by streak. `from` = the streak that reaches it. */
export const STAGES = [
  { from: 0, name: 'Bare soil', icon: '🟫', words: 'Water today to plant a seed.' },
  { from: 1, name: 'Seed', icon: '🌰', words: 'A seed is in the ground.' },
  { from: 3, name: 'Sprout', icon: '🌱', words: 'A sprout! Three days in a row.' },
  { from: 7, name: 'Seedling', icon: '🌿', words: 'A whole week. Leaves are coming.' },
  { from: 14, name: 'Bush', icon: '🪴', words: 'Two weeks. It needs a bigger pot.' },
  { from: 30, name: 'Flowers', icon: '🌷', words: 'A month of care: it flowers.' },
  { from: 100, name: 'Tree', icon: '🌳', words: 'A hundred days. A real tree.' },
];

/** The day number of a time in ms (UTC). */
export const dayOf = (ms) => {
  if (!Number.isFinite(ms)) throw new TypeError('time must be in ms');
  return Math.floor(ms / DAY_MS);
};

/** The week of a day number: weeks start Monday (day 0, 1970-01-01, was a Thursday). */
export const weekOf = (day) => Math.floor((day + 3) / 7);

/** A day number as YYYY-MM-DD. */
export const dateOf = (day) => new Date(day * DAY_MS).toISOString().slice(0, 10);

/** The stage a streak has reached, and the next one. */
export function stageOf(streak) {
  let i = 0;
  while (i + 1 < STAGES.length && streak >= STAGES[i + 1].from) i += 1;
  const next = STAGES[i + 1] ?? null;
  return { ...STAGES[i], level: i, next, toNext: next ? next.from - streak : 0 };
}

/** An empty garden. */
export const newGarden = () => ({ v: 1, last: null, streak: 0, best: 0, rainWeek: null, waters: 0, days: [] });

const isDay = (d) => Number.isInteger(d) && d >= 0 && d < 1e6;

/**
 * A saved garden from text (localStorage). Anything broken or from the future gives an empty garden, never an
 * error: a person's own browser storage is not trusted.
 */
export function readGarden(text, today) {
  let g;
  try { g = JSON.parse(text); } catch { return newGarden(); }
  if (!g || typeof g !== 'object' || g.v !== 1) return newGarden();
  const ok = (g.last === null || (isDay(g.last) && (today === undefined || g.last <= today)))
    && Number.isInteger(g.streak) && g.streak >= 0 && g.streak < 1e6
    && Number.isInteger(g.best) && g.best >= g.streak && g.best < 1e6
    && (g.rainWeek === null || isDay(g.rainWeek))
    && Number.isInteger(g.waters) && g.waters >= 0 && g.waters < 1e6
    && Array.isArray(g.days) && g.days.length <= HISTORY_DAYS
    && g.days.every((d) => d && isDay(d.day) && (d.how === 'water' || d.how === 'rain'));
  if (!ok) return newGarden();
  return { v: 1, last: g.last, streak: g.streak, best: g.best, rainWeek: g.rainWeek, waters: g.waters,
    days: g.days.map((d) => ({ day: d.day, how: d.how })) };
}

const keep = (days) => days.slice(-HISTORY_DAYS);

/**
 * Water the plant on `today`. Returns { garden, what }:
 * what = 'already' (watered today, nothing changes), 'first', 'grew', 'rain' (the rain day covered a missed
 * day), or 'wilted' (the streak broke; a new seed is planted).
 */
export function water(garden, today) {
  if (!isDay(today)) throw new TypeError('today must be a day number');
  const g = { ...garden, days: [...garden.days] };
  if (g.last !== null && today < g.last) throw new RangeError('today is before the last watering');
  if (g.last === today) return { garden: garden, what: 'already' };
  let what;
  if (g.last === null) {
    g.streak = 1; what = 'first';
  } else if (today - g.last === 1) {
    g.streak += 1; what = 'grew';
  } else if (today - g.last === 2 && g.rainWeek !== weekOf(today - 1)) {
    // one missed day, and that day's week still has its rain: the rain watered it
    g.rainWeek = weekOf(today - 1);
    g.days.push({ day: today - 1, how: 'rain' });
    g.streak += 2; what = 'rain';
  } else {
    g.streak = 1; what = 'wilted';
  }
  g.last = today;
  g.waters += 1;
  g.best = Math.max(g.best, g.streak);
  g.days.push({ day: today, how: 'water' });
  g.days = keep(g.days);
  return { garden: g, what };
}

/**
 * How the garden looks on `today`, without changing it.
 * state: 'empty' | 'watered' (done today) | 'thirsty' (water today to keep the streak) |
 *        'rain-saves' (yesterday was missed; water today and the rain day covers it) | 'wilted'.
 * streak is the streak that still counts today (0 once wilted).
 */
export function look(garden, today) {
  if (!isDay(today)) throw new TypeError('today must be a day number');
  const rainFree = garden.rainWeek !== weekOf(today);
  let state;
  let streak = garden.streak;
  if (garden.last === null) { state = 'empty'; streak = 0; }
  else if (garden.last === today) state = 'watered';
  else if (today - garden.last === 1) state = 'thirsty';
  else if (today - garden.last === 2 && garden.rainWeek !== weekOf(today - 1)) state = 'rain-saves';
  else { state = 'wilted'; streak = 0; }
  const stage = stageOf(streak);
  return { state, streak, best: garden.best, waters: garden.waters, rainFree, stage, week: weekRow(garden, today) };
}

/** The last 7 days, oldest first: { day, date, how: 'water' | 'rain' | 'missed' | 'today' | 'none' }. */
export function weekRow(garden, today) {
  const byDay = new Map(garden.days.map((d) => [d.day, d.how]));
  const first = garden.days.length ? garden.days[0].day : today;
  return Array.from({ length: 7 }, (_, i) => {
    const day = today - 6 + i;
    let how = byDay.get(day);
    if (!how) how = day === today ? 'today' : day < first ? 'none' : 'missed';
    return { day, date: dateOf(day), how };
  });
}

/** One plain line for what just happened. */
export function said(what, garden) {
  const s = garden.streak;
  const days = `${s} day${s === 1 ? '' : 's'}`;
  switch (what) {
    case 'first': return 'You planted a seed. Come back tomorrow to water it again.';
    case 'grew': return `Watered. Your streak is ${days}.`;
    case 'rain': return `Rain fell on the day you missed, so your streak lives on: ${days}. The next rain comes next week.`;
    case 'wilted': return 'Your plant wilted while you were away, so you planted a new seed. Your best streak is kept.';
    case 'already': return 'Already watered today. Come back tomorrow (days change at midnight UTC).';
    default: return '';
  }
}

/** The line to copy and share. */
export function shareLine(garden, today) {
  const v = look(garden, today);
  return `Streak garden: ${v.stage.icon} ${v.stage.name}, ${v.streak}-day streak (best ${v.best}). `
    + v.week.map((d) => ({ water: '💧', rain: '🌧️', missed: '·', today: '·', none: '·' })[d.how]).join('');
}
