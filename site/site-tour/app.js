// Guided tour: the page. One stop at a time, Back / Next, nothing forced. No network, nothing saved,
// nothing signed. Text only (textContent). Links to other sites open in a new tab.
// The Connect stop uses the site's own wallet spot (site/assets/wallet.js): the page never asks a wallet itself.

import { STOPS, linkOf, readingTime, stopFromLink } from '../lib/tools/site-tour/src/site-tour.js';
import { JOURNEYS, journeyFromLink, stepHref, stepName } from '../lib/tools/site-tour/src/journeys.js';
import { TOOLS } from '../assets/site-map.js';

const $ = (id) => document.getElementById(id);
const ui = {
  progress: $('tour-progress'), bar: $('tour-bar'), card: $('tour-card'), back: $('tour-back'), next: $('tour-next'),
  dots: $('tour-dots'), all: $('tour-all'), connect: $('tour-connect'), connected: $('tour-connected'), list: $('tour-list'),
};
const params = new URLSearchParams(location.search);
let at = stopFromLink(params.get('stop'));
const minutes = readingTime();

const el = (tag, cls, text) => {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined) n.textContent = text;
  return n;
};

function tryLinks(stop) {
  const ul = el('ul', 'tour-tries');
  for (const t of stop.tries) {
    const { href, outside } = linkOf(t, TOOLS);
    const a = el('a', 'button secondary', `${t.label}${outside ? ' ↗' : ''}`);
    a.href = href;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    const li = el('li');
    li.append(a);
    ul.append(li);
  }
  return ul;
}

function stopBody(stop, n) {
  const box = el('article', 'tour-stop');
  box.dataset.stop = stop.id;
  box.append(el('p', 'tour-count', `Stop ${n + 1} of ${STOPS.length}`));
  box.append(el('h3', null, `${stop.icon} ${stop.title}`));
  box.append(el('p', 'tour-says', stop.says));
  if (stop.pic) {
    const img = el('img', 'tour-pic');
    img.src = `pics/${stop.id}.webp`;
    img.alt = stop.pic;
    img.width = 640;
    img.height = 400;
    img.loading = 'lazy';
    box.append(img);
  }
  const look = el('p', 'tour-look');
  look.append(el('strong', null, 'Look for: '), stop.look);
  box.append(look, tryLinks(stop));
  return box;
}

function show(n, { focus = false } = {}) {
  at = Math.min(Math.max(n, 0), STOPS.length - 1);
  const stop = STOPS[at];
  ui.card.replaceChildren(stopBody(stop, at));
  ui.connect.hidden = stop.action !== 'connect';
  if (!ui.connect.hidden) ui.card.firstChild.append(ui.connect);
  ui.progress.textContent = `Stop ${at + 1} of ${STOPS.length} · about ${minutes} minutes in all`;
  ui.bar.value = at + 1;
  ui.back.disabled = at === 0;
  ui.next.textContent = at === STOPS.length - 1 ? 'Start again' : 'Next →';
  for (const [i, dot] of [...ui.dots.children].entries()) dot.setAttribute('aria-current', i === at ? 'step' : 'false');
  const url = new URL(location.href);
  url.searchParams.set('stop', String(at + 1));
  history.replaceState(null, '', url);
  if (focus) ui.card.querySelector('h3')?.focus();
}

// One small button per stop, to jump around.
for (const [i, stop] of STOPS.entries()) {
  const b = el('button', 'tour-dot', stop.icon);
  b.type = 'button';
  b.title = stop.title;
  b.setAttribute('aria-label', `Stop ${i + 1}: ${stop.title}`);
  b.addEventListener('click', () => show(i, { focus: true }));
  ui.dots.append(b);
}
ui.bar.max = STOPS.length;

ui.back.addEventListener('click', () => show(at - 1, { focus: true }));
ui.next.addEventListener('click', () => show(at === STOPS.length - 1 ? 0 : at + 1, { focus: true }));
document.addEventListener('keydown', (e) => {
  if (e.target.closest?.('input, textarea, select, details.wallet-bar')) return;
  if (e.key === 'ArrowRight' && at < STOPS.length - 1) show(at + 1);
  if (e.key === 'ArrowLeft' && at > 0) show(at - 1);
});

// The Connect stop: open the header's wallet menu (the same Connect wallet as every page).
$('tour-open-wallet').addEventListener('click', () => {
  const bar = document.querySelector('details.wallet-bar');
  if (!bar) return;
  // After this click has finished: the site bar closes its menus on any click outside them.
  setTimeout(() => {
    bar.open = true;
    bar.scrollIntoView({ block: 'start', behavior: 'smooth' });
    bar.querySelector('summary')?.focus();
  }, 0);
});
document.addEventListener('koinos-tools:wallet', (e) => {
  if (e.detail?.chain !== 'koinos') return;
  ui.connected.textContent = `✓ Connected: ${e.detail.address}. Every page now fills it in for you.`;
  ui.connected.className = 'result good';
});

// Every stop on one list, for people who would rather read it all at once.
ui.all.addEventListener('toggle', () => {
  if (!ui.all.open || ui.list.childElementCount) return;
  for (const [i, stop] of STOPS.entries()) {
    const li = el('li');
    li.append(stopBody(stop, i));
    ui.list.append(li);
  }
});

// Journeys (item 135): one card per goal; Start opens step 1 in this tab, with the journey bar on top.
const picked = journeyFromLink(params.get('journey'))?.journey ?? null;
for (const j of JOURNEYS) {
  const card = el('article', `journey-card${picked === j ? ' is-picked' : ''}`);
  card.dataset.journey = j.id;
  card.append(el('h3', null, `${j.icon} ${j.title}`), el('p', 'hint', j.for));
  const ol = el('ol');
  for (const [i, step] of j.steps.entries()) {
    const a = el('a', null, stepName(j, i, TOOLS));
    a.href = stepHref(j, i, TOOLS);
    const li = el('li');
    li.append(a);
    ol.append(li);
  }
  const start = el('a', 'button', `Start (${j.steps.length} steps) →`);
  start.href = stepHref(j, 0, TOOLS);
  card.append(ol, start);
  $('journeys').append(card);
}
if (picked && params.get('done') === '1') {
  $('journey-done').textContent = `🎉 You finished "${picked.title}". Pick another journey, or take the tour above.`;
  $('journey-done').hidden = false;
}

show(at);
