// Sponsor spots: the booking page. It reads only this site's own files (spots.json, made by the Pages build, and
// tools.json) and never a node or a wallet. Paying is done on the Pay me links page, in the payer's own wallet.
// Everything is shown with textContent.

import { PRICE_PER_WEEK_KOIN, checkSpots, checkWaiting } from '../lib/tools/sponsor-spots/src/sponsor-spots.js';
import { KOIN, requestLink } from '../lib/tools/pay-links/src/request.js';

const $ = (id) => document.getElementById(id);
const day = (ms) => new Date(ms).toLocaleDateString(undefined, { day: 'numeric', month: 'short', timeZone: 'UTC' });
const koin = (raw) => (Number(raw) / 1e8).toLocaleString(undefined, { maximumFractionDigits: 8 });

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
    : `${price} KOIN a week. Book 1 to 8 weeks.`;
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
  try {
    const now = Date.now();
    const queue = checkSpots(data).filter((s) => s.end > now);
    $('queue').replaceChildren(...(queue.length
      ? queue.map((s) => item(strong(s.project), ` · ${day(s.start)} to ${day(s.end - 1)}`))
      : [item('Nothing booked yet: the next booking paid in full starts the Monday after.')]));
    const waiting = checkWaiting(data);
    $('waiting').replaceChildren(...(waiting.length ? waiting.map((w) => {
      const parts = [strong(w.project), ` · ${w.weeks} week${w.weeks === 1 ? '' : 's'}`];
      if (w.needed !== null && payee && price !== null) {
        if (w.paid > 0n) parts.push(` · ${koin(w.paid)} of ${koin(w.needed)} KOIN arrived`);
        const link = document.createElement('a');
        link.href = requestLink({ to: payee, name: '', token: KOIN, amount: String(price * w.weeks), note: `Sponsor spot #${w.issue}`, id: w.id }, new URL('../pay-links/', location.href).href);
        link.textContent = 'Pay with Pay me links';
        parts.push(' · ', link);
      }
      return item(...parts);
    }) : [item('None right now.')]));
  } catch (e) {
    $('queue').replaceChildren(item(e.message));
  }
}

show();
