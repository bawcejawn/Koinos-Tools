// Sponsor spots: the booking page. It reads only this site's own files (spots.json, made by a run by hand, and
// tools.json) and never a node or a wallet. Paying is done on the Pay me links page, in the payer's own wallet.
// Everything is shown with textContent.

import { PRICE_PER_WEEK_KOIN, checkSpots, checkWaiting, koinText } from '../lib/tools/sponsor-spots/src/sponsor-spots.js';
import { KOIN, requestLink } from '../lib/tools/pay-links/src/request.js';

const $ = (id) => document.getElementById(id);
const day = (ms) => new Date(ms).toLocaleDateString(undefined, { day: 'numeric', month: 'short', timeZone: 'UTC' });

async function getJson(path) {
  const res = await fetch(path, { cache: 'no-cache' });
  if (!res.ok) throw Object.assign(new Error(`HTTP ${res.status}`), { status: res.status });
  return res.json();
}

function item(...parts) {
  const li = document.createElement('li');
  li.append(...parts);
  return li;
}
const strong = (text) => Object.assign(document.createElement('strong'), { textContent: text });

async function show() {
  const price = PRICE_PER_WEEK_KOIN;
  $('price').textContent = price === null
    ? 'Bookings open soon: the weekly price is not set yet. You can already send a booking to be read.'
    : `${price} KOIN a week. Book 1 to 8 weeks, and keep this price even if it changes later.`;
  let payee = null;
  try {
    payee = (await getJson('../tools.json')).donate?.koinos ?? null;
  } catch { /* the lists can still show */ }
  let data = null;
  try {
    data = await getJson('spots.json');
  } catch (e) {
    $('queue').replaceChildren(item(e.status === 404 ? 'Nothing booked yet.' : 'The list did not load. Try again in a minute.'));
    return;
  }
  const fill = (id, draw) => { try { $(id).replaceChildren(...draw()); } catch (e) { $(id).replaceChildren(item(e.message)); } };
  fill('queue', () => {
    const now = Date.now();
    const queue = checkSpots(data).filter((s) => s.end > now);
    return queue.length
      ? queue.map((s) => item(strong(s.project), ` · ${day(s.start)} to ${day(s.end - 1)}`))
      : [item('Nothing booked yet: the next booking paid in full goes first.')];
  });
  fill('waiting', () => {
    const waiting = checkWaiting(data).filter((w) => !w.stopped);
    return waiting.length ? waiting.map((w) => {
      const parts = [strong(w.project), ` · ${w.weeks} week${w.weeks === 1 ? '' : 's'} · ${koinText(w.needed)} KOIN`];
      if (payee) {
        if (w.paid > 0n) parts.push(` · ${koinText(w.paid)} KOIN arrived so far`);
        // The full price: the Pay me page takes off what already arrived for this booking.
        const link = document.createElement('a');
        link.href = requestLink({ to: payee, name: '', token: KOIN, amount: koinText(w.needed), note: `Sponsor spot #${w.issue}`, id: w.id }, new URL('../pay-links/', location.href).href);
        link.textContent = 'Pay with Pay me links';
        parts.push(' · ', link);
      }
      return item(...parts);
    }) : [item('None right now.')];
  });
}

show();
