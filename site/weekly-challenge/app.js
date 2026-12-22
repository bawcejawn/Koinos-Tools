// Weekly challenge: the page. READ ONLY: it reads two files published on this site (this week's goal, and This week
// on Koinos's counts from mainnet blocks) and never reads a node, signs, sends or saves anything. Everything is shown
// as text (textContent), never as HTML.

import { comingUp, goalById, goalFor, paceOf, progress, said, setChallenge, shareLine, weekDates, weekOf } from '../lib/tools/weekly-challenge/src/weekly-challenge.js';
import { confetti, shareButton } from '../assets/play.js';

const $ = (id) => document.getElementById(id);

function say(text, kind = '') {
  $('status').textContent = text;
  $('status').className = kind ? `result ${kind}` : 'result';
}
async function getJson(path) {
  const res = await fetch(path, { cache: 'no-cache' });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}
const ago = (iso) => {
  const min = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60_000));
  if (min < 60) return `${min} minute${min === 1 ? '' : 's'} ago`;
  const h = Math.round(min / 60);
  return `${h} hour${h === 1 ? '' : 's'} ago`;
};

// "2026-12-21" as "Monday, Dec 21". The weeks are UTC weeks, so the dates are read and shown as UTC.
const dayWords = (d) => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric', timeZone: 'UTC' });
const weekWords = (dates) => `${dayWords(dates[0])} to ${dayWords(dates[6])} (midnight to midnight, UTC time).`;

function link(h) {
  const a = document.createElement('a');
  a.className = 'button secondary';
  a.href = h.href;
  a.textContent = h.label;
  if (/^https:/.test(h.href)) {
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
  }
  return a;
}

const helpLinks = (goal) => goal.help.flatMap((h, i) => (i ? [' ', link(h)] : [link(h)]));
function drawNext(week) {
  $('next').replaceChildren(...comingUp(week).map((c) => {
    const li = document.createElement('li');
    li.textContent = `${c.goal.icon} From ${dayWords(c.starts)}: ${c.goal.title}`;
    return li;
  }));
}

// The counts did not load. The goals take turns, so this week's is still known: show it with its help buttons, and say
// plainly that the count is missing. No target and no bar: those come from the counts.
function drawWithoutCount() {
  const week = weekOf(Date.now());
  const goal = goalFor(week);
  $('icon').textContent = goal.icon;
  $('title').textContent = goal.title;
  $('says').textContent = `What counts: ${goal.says}.`;
  $('count').hidden = true;
  $('results').hidden = true;
  $('no-count').hidden = false;
  $('no-count').textContent = 'The count did not load, so there is no bar right now. What you do still counts.';
  const dates = weekDates(week);
  $('when').textContent = weekWords(dates);
  $('help').replaceChildren(...helpLinks(goal));
  drawNext(week);
  $('goal').hidden = false;
  $('retry').hidden = false;
}

function draw(p) {
  for (const id of ['count', 'results']) $(id).hidden = false;
  $('no-count').hidden = true;
  $('icon').textContent = p.goal.icon;
  $('title').textContent = p.goal.title;
  $('says').textContent = `Goal: ${p.target.toLocaleString('en-US')} ${p.goal.says}.`;
  const pct = Math.floor(p.share * 100);
  $('fill').style.width = `${pct}%`;
  $('runner').textContent = p.met ? '🏆' : '🏃';
  $('runner').style.left = `clamp(0px, calc(${pct}% - 1rem), calc(100% - 1.9rem))`;
  const pace = p.wrongWeek ? null : paceOf(p);
  $('due').hidden = $('due-words').hidden = !pace;
  if (pace) $('due').style.left = `${pace.due * 100}%`;
  $('pace').textContent = pace?.says ?? '';
  $('fill').className = p.met ? 'is-met' : '';
  $('bar').setAttribute('aria-valuenow', String(pct));
  $('bar').setAttribute('aria-label', `${pct}% of the goal`);
  $('words').textContent = said(p);
  const week = weekDates(p.week);
  $('when').textContent = `${weekWords(week)} ${p.counted ? `Counted up to ${ago(p.counted)}.` : 'Not counted yet.'}`
    + (p.stale ? ' The count is behind; it catches up on its own.' : '');
  $('help').replaceChildren(...helpLinks(p.goal));
  drawNext(p.week);
  $('share').textContent = shareLine(p);
  $('after').replaceChildren(...[shareButton(() => shareLine(p))].filter(Boolean));
  const past = [...p.results].reverse().map((r) => {
    const li = document.createElement('li');
    const g = goalById(r.goal);
    li.textContent = `${r.met ? '✅' : '➖'} ${dayWords(weekDates(r.week)[0])}: ${g.title}, ${r.total.toLocaleString('en-US')} of ${r.target.toLocaleString('en-US')} ${g.unit}`;
    return li;
  });
  if (!past.length) {
    const li = document.createElement('li');
    li.textContent = 'This is the first week. Results show here from next week.';
    past.push(li);
  }
  $('past').replaceChildren(...past);
  $('goal').hidden = false;
  if (p.met && !p.wrongWeek) confetti(80);
}

async function start() {
  $('retry').hidden = true;
  try {
    const weekFile = await getJson('../this-week/data/week.json');
    // No goal file published yet (live 2026-12-16: the runner never made one): set this week's goal here, the same
    // way npm run weekly-challenge does with no earlier file. Past weeks then show from the week a file is published.
    const challenge = await getJson('data/challenge.json').catch(() => setChallenge({ previous: null, weekFile, now: Date.now() }));
    const p = progress({ challenge, weekFile });
    draw(p);
    say(p.wrongWeek ? 'A new week has started: its goal is being set and shows here within about 30 minutes.' : '', p.wrongWeek ? 'warn' : '');
  } catch {
    drawWithoutCount();
    say('');
  }
}

$('retry').addEventListener('click', start);
start();
