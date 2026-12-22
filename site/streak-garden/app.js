// Streak garden: the page. Nothing is read from a node, signed or sent. The garden is the only thing saved, in this
// browser (STORE_KEY). Everything is shown as text (textContent), never as HTML.

import { plantShapes, tomorrow } from '../lib/tools/streak-garden/src/plant.js';
import { STORE_KEY, readGarden, newGarden, water, look, said, shareLine, stageOf, dayOf } from '../lib/tools/streak-garden/src/streak-garden.js';
import { calm, confetti, pop, saveResult, showAfter, sound, soundButton } from '../assets/play.js';

const $ = (id) => document.getElementById(id);
const today = () => dayOf(Date.now());
const MARK = { water: '💧', rain: '🌧️', missed: '🥀', today: '⬜', none: '·' };
const WORDS = { water: 'watered', rain: 'rain day', missed: 'missed', today: 'today, not watered yet', none: 'before you started' };
const LOOK = {
  empty: 'Press Water to plant your seed.',
  watered: 'Watered today. See you tomorrow!',
  thirsty: 'Thirsty! Water today to keep your streak.',
  'rain-saves': 'You missed yesterday. Water today and this week\'s rain day covers it.',
  wilted: 'Your plant wilted while you were away. Water to plant a new seed.',
};

function load() {
  try { return readGarden(localStorage.getItem(STORE_KEY), today()); } catch { return newGarden(); }
}
function save(g) {
  try { localStorage.setItem(STORE_KEY, JSON.stringify(g)); } catch { /* private mode: nothing kept */ }
}

let garden = load();

function draw() {
  const day = today();
  const v = look(garden, day);
  drawPlant(v);
  $('scene').className = `garden-scene is-${v.state}${isNight() ? ' is-night' : ''}`;
  $('stage').textContent = v.state === 'wilted' ? 'Wilted' : v.stage.name;
  // the meter: how far from this stage to the next one
  const from = v.stage.from;
  $('meter').style.width = `${v.stage.next && v.state !== 'wilted' ? ((v.streak - from) / (v.stage.next.from - from)) * 100 : v.stage.next ? 0 : 100}%`;
  $('growth').textContent = v.state === 'wilted' ? 'It happens. Your best streak is safe.' : v.state === 'empty' ? v.stage.words : v.stage.next ? `${v.stage.words} ${v.stage.toNext} more day${v.stage.toNext === 1 ? '' : 's'} to ${v.stage.next.name.toLowerCase()}.` : v.stage.words;
  drawFuture(v.best);
  $('streak').textContent = `${v.streak} day${v.streak === 1 ? '' : 's'}`;
  $('best').textContent = `Best: ${v.best}`;
  $('rain').textContent = v.rainFree ? 'Rain day: free this week' : 'Rain day: used this week';
  const week = $('week');
  week.textContent = '';
  for (const d of v.week) {
    const li = document.createElement('li');
    li.className = `is-${d.how}`;
    li.textContent = MARK[d.how];
    li.title = `${d.date}: ${WORDS[d.how]}`;
    li.setAttribute('aria-label', li.title);
    week.append(li);
  }
  $('water').disabled = v.state === 'watered';
  if (!$('status').dataset.said) {
    $('status').textContent = LOOK[v.state];
    $('status').className = v.state === 'thirsty' || v.state === 'rain-saves' ? 'result warn' : 'result';
  }
  $('share').textContent = shareLine(garden, day);
  $('share-box').hidden = garden.waters === 0;
  $('after').hidden = v.state !== 'watered';
  if (v.state === 'watered') {
    showAfter($('after'), { game: 'streak-garden', next: `Tomorrow: ${tomorrow(v.streak)}. Water again`, share: () => $('share').textContent });
  }
}

// What the plant looks like later: something to come back for.
function drawFuture(best) {
  const NS = 'http://www.w3.org/2000/svg';
  $('future').replaceChildren(...[7, 30, 100].map((days) => {
    const li = document.createElement('li');
    const svg = document.createElementNS(NS, 'svg');
    const wide = Math.min(240, 125 + days * 5);
    svg.setAttribute('viewBox', `${(240 - wide) / 2} ${236 - wide} ${wide} ${wide}`);
    svg.setAttribute('aria-hidden', 'true');
    for (const { tag, attrs } of [{ tag: 'ellipse', attrs: { cx: 120, cy: 210, rx: 74, ry: 18, class: 'garden-soil' } }, ...plantShapes(days)]) {
      const el = document.createElementNS(NS, tag);
      for (const [k, x] of Object.entries(attrs)) el.setAttribute(k, String(x));
      svg.append(el);
    }
    const name = document.createElement('b');
    name.textContent = `${best >= days ? '✅ ' : ''}Day ${days}`;
    const what = document.createElement('small');
    what.textContent = stageOf(days).name;
    if (best >= days) li.className = 'is-reached';
    li.append(svg, name, what);
    return li;
  }));
}

const isNight = () => { const h = new Date().getHours(); return h < 6 || h >= 20; };
const VISITORS = [[60, '🦉'], [30, '🐝'], [14, '🦋'], [7, '🐞'], [3, '🐛']]; // someone new moves in at each stage

function drawPlant(v) {
  const NS = 'http://www.w3.org/2000/svg';
  const g = document.createElementNS(NS, 'g');
  g.setAttribute('class', 'garden-stem');
  for (const { tag, attrs } of plantShapes(v.streak, { wilted: v.state === 'wilted' })) {
    const el = document.createElementNS(NS, tag);
    for (const [k, x] of Object.entries(attrs)) el.setAttribute(k, String(x));
    g.append(el);
  }
  const soil = document.createElementNS(NS, 'ellipse');
  for (const [k, x] of Object.entries({ cx: 120, cy: 210, rx: 74, ry: 18, class: 'garden-soil' })) soil.setAttribute(k, String(x));
  // young plants are drawn closer, so the first days already show
  const wide = v.state === 'wilted' ? 190 : Math.min(240, 125 + v.streak * 5);
  $('plant').setAttribute('viewBox', `${(240 - wide) / 2} ${236 - wide} ${wide} ${wide}`);
  $('plant').replaceChildren(soil, g);
  $('plant').setAttribute('aria-label', `Your plant: ${v.state === 'wilted' ? 'wilted' : v.stage.name}`);
  const visitor = v.state === 'wilted' ? null : VISITORS.find(([from]) => v.streak >= from);
  $('visitor').hidden = !visitor;
  $('visitor').textContent = visitor?.[1] ?? '';
}

function rain() {
  if (calm()) return;
  $('drops').replaceChildren(...Array.from({ length: 16 }, (_, i) => {
    const d = document.createElement('i');
    d.style.left = `${30 + Math.random() * 40}%`;
    d.style.animationDelay = `${i * 0.05}s`;
    return d;
  }));
  setTimeout(() => $('drops').replaceChildren(), 1600);
}

$('water').addEventListener('click', () => {
  const before = look(garden, today()).stage.level;
  const r = water(garden, today());
  garden = r.garden;
  save(garden);
  $('status').textContent = said(r.what, garden);
  $('status').className = r.what === 'wilted' ? 'result warn' : 'result ok';
  $('status').dataset.said = '1';
  saveResult('streak-garden', garden.streak);
  draw();
  rain();
  pop($('plant'), 'is-pop');
  sound('water');
  if (garden.streak > 1 && look(garden, today()).stage.level > before) { confetti(); sound('win'); }
});

// The day can change while the page is open (midnight UTC): look again every minute.
let shown = today();
setInterval(() => {
  if (today() !== shown) { shown = today(); delete $('status').dataset.said; garden = load(); draw(); }
}, 60_000);
$('garden').prepend(soundButton());
draw();
