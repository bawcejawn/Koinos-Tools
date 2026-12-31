// Get KOIN safely: the page. READ ONLY: no node, no wallet action. It reads only this site's look-alike list
// (../token-list/same-names.json) for the address check. Everything is shown as text (textContent), never as HTML.

import { CHECKED, ROUTES, TRAPS, checkAddress } from '../lib/tools/get-koin/src/get-koin.js';

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
let sameNames = null;
const loaded = fetch('../token-list/same-names.json', { cache: 'no-cache' })
  .then((r) => (r.ok ? r.json() : null)).then((j) => { sameNames = j; }).catch(() => {});

function stepLink(step) {
  const a = document.createElement('a');
  a.href = step.link;
  a.textContent = step.label;
  a.className = 'button secondary';
  if (/^https:/.test(step.link)) {
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
  }
  return a;
}

function pick(id, focus = false) {
  const route = ROUTES.find((r) => r.id === id);
  if (!route) return;
  for (const b of $('routes').querySelectorAll('button')) b.setAttribute('aria-selected', String(b.dataset.route === id));
  $('route-title').textContent = `${route.icon} ${route.title}`;
  $('route-stop').textContent = route.stop ?? '';
  $('route-stop').hidden = !route.stop;
  $('route-steps').replaceChildren(...route.steps.map((s) => {
    const li = document.createElement('li');
    const p = document.createElement('p');
    p.textContent = s.text;
    li.append(p);
    if (s.link) li.append(stepLink(s));
    return li;
  }));
  $('route').hidden = false;
  if (focus) $('route-title').focus?.();
  const url = new URL(location.href);
  url.searchParams.set('way', id);
  history.replaceState(null, '', url);
}

$('routes').replaceChildren(...ROUTES.map((r) => {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'koin-way';
  b.dataset.route = r.id;
  b.setAttribute('role', 'tab');
  b.setAttribute('aria-selected', 'false');
  const icon = document.createElement('span');
  icon.className = 'koin-way-icon';
  icon.setAttribute('aria-hidden', 'true');
  icon.textContent = r.icon;
  b.append(icon, r.title);
  b.addEventListener('click', () => pick(r.id));
  return b;
}));

$('traps').replaceChildren(...TRAPS.map((t) => {
  const li = document.createElement('li');
  const icon = document.createElement('span');
  icon.className = 'koin-trap-icon';
  icon.setAttribute('aria-hidden', 'true');
  icon.textContent = t.icon;
  const trap = document.createElement('strong');
  trap.textContent = t.trap;
  const instead = document.createElement('span');
  instead.className = 'koin-instead';
  instead.textContent = t.instead;
  li.append(icon, trap, ' ', instead);
  return li;
}));
$('checked').textContent = CHECKED;

const GOOD = new Set(['real-koin', 'koinos']);
async function check() {
  await loaded;
  const r = await checkAddress($('address').value, sameNames);
  $('status').textContent = r.says;
  $('status').className = `result ${r.kind === 'empty' ? '' : GOOD.has(r.kind) ? 'good' : 'bad'}`;
  $('status').dataset.kind = r.kind;
}
$('check').addEventListener('click', check);
$('address').addEventListener('keydown', (e) => { if (e.key === 'Enter') check(); });

if (ROUTES.some((r) => r.id === params.get('way'))) pick(params.get('way'));
if (params.get('address')) {
  $('address').value = params.get('address').slice(0, 64);
  check();
}
