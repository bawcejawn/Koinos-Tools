// Play bar (upgrade pass, 2026-12-12): every game page shows a small bar above the game with the visitor's
// play streak (days in a row they opened any game here) and a "Next game" button that goes round the games.
// Only this browser knows the streak: a list of day keys in localStorage, nothing sent anywhere, text only.

import { TOOLS } from './site-map.js';

export const PLAY_DAYS_KEY = 'koinos-tools.play-days';
const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** The UTC day key (YYYY-MM-DD) of a time. */
export const dayKey = (ms) => new Date(ms).toISOString().slice(0, 10);

/** Adds today to a list of day keys: sorted, unique, only real keys, at most the last 400. Pure. */
export function addDay(days, today) {
  const clean = (Array.isArray(days) ? days : []).filter((d) => typeof d === 'string' && DAY.test(d));
  return [...new Set([...clean, today])].sort().slice(-400);
}

/** Days in a row up to and including today (0 if today is not in the list). Pure. */
export function streakOf(days, today) {
  const set = new Set(days);
  let n = 0;
  for (let t = Date.parse(`${today}T00:00:00Z`); set.has(dayKey(t)); t -= 86_400_000) n += 1;
  return n;
}

/** The game after `id` among the play tools, going round to the first. Null when there is no other game. */
export function nextGame(id, tools = TOOLS) {
  const games = tools.filter((t) => t.category === 'play' && t.page);
  if (games.length < 2) return null;
  const at = games.findIndex((t) => t.id === id);
  return games[(at + 1) % games.length];
}

function load(storage) {
  try { return JSON.parse(storage.getItem(PLAY_DAYS_KEY) ?? '[]'); } catch { return []; }
}

/** Shows the bar on a game page. tool = the current tool (shell.js). */
export function startPlayBar(tool, { storage = globalThis.localStorage, now = Date.now() } = {}) {
  if (!tool || tool.category !== 'play') return null;
  const main = document.querySelector('body > main');
  if (!main) return null;
  const today = dayKey(now);
  let days = addDay(load(storage), today);
  try { storage.setItem(PLAY_DAYS_KEY, JSON.stringify(days)); } catch { days = [today]; }
  const streak = streakOf(days, today);
  const bar = document.createElement('nav');
  bar.className = 'play-bar';
  bar.setAttribute('aria-label', 'Your play streak and the next game');
  const count = document.createElement('span');
  count.className = 'play-streak';
  count.textContent = streak > 1 ? `🔥 ${streak}-day play streak` : '🔥 Day 1 of your play streak: come back tomorrow';
  bar.append(count);
  const next = nextGame(tool.id);
  if (next) {
    const link = document.createElement('a');
    link.className = 'button secondary play-next';
    link.href = `../${encodeURIComponent(next.page)}/`;
    link.textContent = `Next game: ${next.icon ?? ''} ${next.name} →`.replace('  ', ' ');
    bar.append(' ', link);
  }
  main.prepend(bar);
  return bar;
}
