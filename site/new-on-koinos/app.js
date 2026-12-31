// New on Koinos: the page. READ ONLY: it reads one list from this site (new.json) and never reads the chain,
// signs or sends anything. Everything from the list is shown as text (textContent), never as HTML.

import { ageWords, isOld } from '../lib/tools/kit/src/age.js';
import { FLAGS, byDay, foldUpgrades, countKinds, pickItems, validateNewList, warningsOf } from '../lib/tools/new-on-koinos/src/new-on-koinos.js';
import { keepInAddress } from '../assets/url-state.js';

const $ = (id) => document.getElementById(id);
const ui = { counts: $('counts'), status: $('status'), feed: $('feed'), warnings: $('warnings'), old: $('old') };
const ICONS = { token: '🪙', contract: '📜', pool: '💧', upgrade: '🔄' };
const KIND_WORDS = { token: 'New token', contract: 'New contract', pool: 'New pool share', upgrade: 'Upgrade' };
const state = { file: null, kind: 'all', hours: 168 };

function el(tag, props = {}, ...kids) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'text') node.textContent = v;
    else node.setAttribute(k, v === true ? '' : v);
  }
  node.append(...kids.filter((x) => x !== null && x !== undefined));
  return node;
}

const short = (a) => `${a.slice(0, 6)}…${a.slice(-4)}`;
const clock = (t) => new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

const params = new URLSearchParams(location.search);
if (['all', 'token', 'contract', 'upgrade'].includes(params.get('kind'))) state.kind = params.get('kind');
if (['24', '168', '720'].includes(params.get('hours'))) state.hours = Number(params.get('hours'));
if (params.get('warnings') === '1') ui.warnings.checked = true;

function card(x) {
  const again = x.more ? ` · ${x.more + 1} uploads that day` : '';
  const flags = warningsOf(x).map((f) => el('li', { class: 'pill why-warn', text: FLAGS[f] }));
  if (x.grade === 'D' || x.grade === 'F') flags.unshift(el('li', { class: 'pill why-bad', text: `Graded ${x.grade} on its report card` }));
  const maker = x.maker
    ? el('p', { class: 'hint' }, 'Made by ', el('a', { href: `../chain-memory/?address=${encodeURIComponent(x.maker)}`, text: short(x.maker) }),
      x.makerMade > 1 ? ` · has made ${x.makerMade} contracts` : ' · their first contract')
    : null;
  const links = el('div', { class: 'grade-actions' },
    el('a', { class: 'button secondary', href: `../chain-memory/?address=${encodeURIComponent(x.address)}`, text: 'What is it?' }),
    x.kind === 'token' ? el('a', { class: 'button secondary', href: `../token-report-card/?token=${encodeURIComponent(x.address)}`, text: 'Report card' }) : null);
  return el('li', { class: `new-card kind-${x.kind}`, 'data-address': x.address },
    el('div', { class: 'new-head' },
      el('span', { class: 'new-icon', 'aria-hidden': 'true', text: ICONS[x.kind] }),
      el('div', { class: 'grade-name' },
        el('span', { class: 'hint', text: `${KIND_WORDS[x.kind]}${x.kind === 'upgrade' && x.uploads ? ` (upload ${x.uploads})` : ''} · ${x.about ? 'about ' : ''}${clock(x.time)}${again}` }),
        el('strong', { text: x.title }),
        el('code', { class: 'grade-address', text: x.address })),
      x.grade ? el('span', { class: `grade-badge grade-${x.grade}`, text: x.grade, title: `Grade ${x.grade}` }) : null),
    flags.length ? el('ul', { class: 'grade-why' }, ...flags) : null,
    maker,
    x.also ? el('details', { class: 'new-also' }, el('summary', { text: `${x.also.length} more with the very same code, made by the same wallet that day` }),
      el('ul', {}, ...x.also.map((a) => el('li', {}, el('a', { href: `../chain-memory/?address=${encodeURIComponent(a)}` }, el('code', { text: a })))))) : null,
    links);
}

function draw() {
  keepInAddress({ kind: state.kind === 'all' ? '' : state.kind, hours: state.hours === 168 ? '' : state.hours, warnings: ui.warnings.checked });
  for (const b of document.querySelectorAll('[data-hours]')) b.setAttribute('aria-pressed', String(Number(b.dataset.hours) === state.hours));
  for (const b of document.querySelectorAll('[data-kind]')) b.setAttribute('aria-pressed', String(b.dataset.kind === state.kind));
  // The tiles count what the list below shows, one per card.
  const c = countKinds(foldUpgrades(pickItems(state.file, { hours: state.hours, warnings: ui.warnings.checked })));
  ui.counts.replaceChildren(...[
    [c.token, 'new tokens', 'info'], [c.contract, 'new contracts', 'info'], [c.upgrade, 'upgrades', 'info'], ...(c.pool ? [[c.pool, c.pool === 1 ? 'new pool share' : 'new pool shares', 'info']] : []), [c.warnings, 'with warning signs', c.warnings ? 'warn' : 'good'],
  ].map(([n, label, tone]) => el('div', { class: `stat stat-${tone}` }, el('span', { class: 'stat-value', text: n.toLocaleString('en-US') }), el('span', { class: 'stat-label', text: label }))));
  const items = pickItems(state.file, { kind: state.kind, hours: state.hours, warnings: ui.warnings.checked });
  const groups = byDay(foldUpgrades(items), Date.now());
  ui.feed.replaceChildren(...groups.map((g) => el('section', { class: 'new-day' }, el('h3', { text: g.day }), el('ol', { class: 'new-list' }, ...g.items.map(card)))));
  const asOf = `${new Date(state.file.asOf).toLocaleString()}, ${ageWords(state.file.asOf)}`;
  // An old list says so first, so nobody takes "last week" for this week.
  ui.old.hidden = !isOld(state.file.asOf);
  ui.old.textContent = `This list is from ${ageWords(state.file.asOf)}, so anything newer is missing. "Last day", "week" and "month" count back from ${new Date(state.file.asOf).toLocaleDateString()}.`;
  ui.status.textContent = items.length
    ? `${foldUpgrades(items).length} shown · up to block ${state.file.scannedTo.toLocaleString('en-US')} (${asOf}).`
    : `Nothing ${ui.warnings.checked ? 'risky ' : ''}new here in this time. Try a longer time or "Everything". Up to block ${state.file.scannedTo.toLocaleString('en-US')} (${asOf}).`;
  ui.status.className = 'result';
}

async function load() {
  try {
    const res = await fetch('new.json', { cache: 'no-cache' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const file = await res.json();
    if (validateNewList(file).length) throw new Error('the list is damaged');
    state.file = file;
    draw();
  } catch {
    ui.status.textContent = 'The list did not load. Reload the page to try again.';
    ui.status.className = 'result bad';
  }
}

for (const b of document.querySelectorAll('[data-hours]')) b.addEventListener('click', () => { state.hours = Number(b.dataset.hours); if (state.file) draw(); });
for (const b of document.querySelectorAll('[data-kind]')) b.addEventListener('click', () => { state.kind = b.dataset.kind; if (state.file) draw(); });
ui.warnings.addEventListener('change', () => { if (state.file) draw(); });
load();
