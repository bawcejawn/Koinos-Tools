// Play bar (upgrade pass, 2026-12-12): every game page shows a small bar above the game with the visitor's
// play streak (days in a row they opened any game here), today's five daily games with a tick on each one played
// (play.js keeps the results), and a "Next game" link that goes round the games.
// Only this browser knows the streak: a list of day keys in localStorage, nothing sent anywhere, text only.

import { dailyList, loadResults } from './play.js';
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

/** Shows the bar on a game page: the streak, today's five daily games with a tick on each one played, the next game. */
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
  bar.setAttribute('aria-label', 'Your play streak and today\'s games');
  const count = document.createElement('span');
  count.className = 'play-streak';
  count.textContent = streak > 1 ? `🔥 ${streak}-day play streak` : '🔥 Day 1 of your play streak';
  count.title = 'Days in a row you opened a game here. Come back tomorrow to grow it.';
  const chips = document.createElement('ul');
  chips.className = 'play-today';
  chips.setAttribute('aria-label', 'Today\'s five daily games');
  const drawChips = () => chips.replaceChildren(...dailyList(loadResults(), dayKey(Date.now())).map((g) => {
    const li = document.createElement('li');
    const a = document.createElement('a');
    a.href = `../${g.id}/`;
    a.className = g.done ? 'is-done' : '';
    if (g.id === tool.id) a.setAttribute('aria-current', 'page');
    a.title = `${g.name}: ${g.done ? 'played today' : 'not played yet today'}`;
    a.setAttribute('aria-label', a.title);
    const icon = document.createElement('span');
    icon.textContent = g.icon;
    const name = document.createElement('small');
    name.textContent = g.done ? '✓' : g.short;
    a.append(icon, name);
    li.append(a);
    return li;
  }));
  drawChips();
  document.addEventListener('play:saved', drawChips);
  bar.append(count, chips);
  const next = nextGame(tool.id);
  if (next) {
    const link = document.createElement('a');
    link.className = 'play-next';
    link.href = `../${encodeURIComponent(next.page)}/`;
    link.textContent = `Next game: ${next.icon ?? ''} ${next.name} →`.replace('  ', ' ');
    bar.append(link);
  }
  main.prepend(bar);
  return bar;
}
