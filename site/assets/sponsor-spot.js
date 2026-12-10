// The sponsor spot (roadmap item 151): fills every [data-sponsor-spot] box on a page with this week's spot, read from
// this site's own sponsor-spots/spots.json. A paid spot is always labelled "Sponsored"; weeks with none show one of
// our own projects (not on Home, which has its own cards: data-sponsor-spot="home"). The box is drawn apart from every
// check on the page, so it can never change a grade or a warning. Text only (textContent); the link opens in a new
// tab with rel="sponsored noopener noreferrer".

import { checkSpots, spotAt } from '../lib/tools/sponsor-spots/src/sponsor-spots.js';

const FILE = new URL('../sponsor-spots/spots.json', import.meta.url).href;
const BOOK = new URL('../sponsor-spots/', import.meta.url).href;

function box(spot) {
  const aside = document.createElement('aside');
  aside.className = `sponsor-spot${spot.sponsored ? ' paid' : ''}`;
  aside.setAttribute('aria-label', spot.sponsored ? 'Sponsored' : 'From the makers of Koinos Tools');
  const tag = document.createElement('span');
  tag.className = 'sponsor-tag';
  tag.textContent = spot.sponsored ? 'Sponsored' : 'From the makers of Koinos Tools';
  const name = document.createElement('strong');
  name.textContent = spot.project;
  const line = document.createElement('span');
  line.className = 'sponsor-line';
  line.textContent = spot.line;
  const go = document.createElement('a');
  go.href = spot.link;
  go.target = '_blank';
  go.rel = spot.sponsored ? 'sponsored noopener noreferrer' : 'noopener';
  go.textContent = `Visit ${new URL(spot.link).hostname} ↗`;
  const book = document.createElement('a');
  book.className = 'sponsor-book';
  book.href = BOOK;
  book.textContent = 'About these spots';
  aside.append(tag, ' ', name, ' ', line, ' ', go, ' ', book);
  return aside;
}

export async function showSponsorSpots(now = Date.now()) {
  const slots = [...document.querySelectorAll('[data-sponsor-spot]')];
  if (!slots.length) return;
  let spots = [];
  try {
    const res = await fetch(FILE, { cache: 'no-cache' });
    if (res.ok) spots = checkSpots(await res.json());
  } catch {
    spots = []; // no file yet, or a damaged one: our own projects show
  }
  for (const slot of slots) {
    const spot = spotAt(spots, now, { home: slot.dataset.sponsorSpot === 'home' });
    slot.replaceChildren(...(spot ? [box(spot)] : []));
    slot.hidden = !spot;
  }
}

showSponsorSpots();
