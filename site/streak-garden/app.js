// Streak garden: the page. Nothing is read from a node, signed or sent. The garden is the only thing saved, in this
// browser (STORE_KEY). Everything is shown as text (textContent), never as HTML.

import { STORE_KEY, readGarden, newGarden, water, look, said, shareLine, dayOf } from '../lib/tools/streak-garden/src/streak-garden.js';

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
  $('plant').textContent = v.state === 'wilted' ? '🥀' : v.stage.icon;
  $('plant').className = `garden-plant is-${v.state} level-${v.stage.level}`;
  $('stage').textContent = v.state === 'wilted' ? 'Wilted' : v.stage.name;
  $('growth').textContent = v.stage.next ? `${v.stage.words} ${v.stage.toNext} more day${v.stage.toNext === 1 ? '' : 's'} to ${v.stage.next.name.toLowerCase()}.` : v.stage.words;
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
}

$('water').addEventListener('click', () => {
  const r = water(garden, today());
  garden = r.garden;
  save(garden);
  $('status').textContent = said(r.what, garden);
  $('status').className = r.what === 'wilted' ? 'result warn' : 'result ok';
  $('status').dataset.said = '1';
  draw();
});

// The day can change while the page is open (midnight UTC): look again every minute.
let shown = today();
setInterval(() => {
  if (today() !== shown) { shown = today(); delete $('status').dataset.said; garden = load(); draw(); }
}, 60_000);
draw();
