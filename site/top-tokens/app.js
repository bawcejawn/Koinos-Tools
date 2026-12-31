// Top tokens this week: the ticker board page. READ ONLY: it never signs or sends anything and never sees a key.
// Everything from the chain, the published files or the person is shown as text (textContent), never as HTML.
// Pool reads are the pool depth board's (tools/pool-depth/src/depth.js); dollars are the KOIN price page's.

import { candidates, readChainId, readDepth, short } from '../lib/tools/pool-depth/src/depth.js';
import { readKoinUsd } from '../lib/tools/koin-usd-price/src/price.js';
import { DOLLARS_OK, NO_DOLLARS_WHY } from '../lib/tools/koin-usd-price/src/dollars.js';
import { isMainnetChainId } from '../lib/tools/kit/src/chain-id.js';
import {
  RULES, STAR_KEY, boardRows, decimalsOf, filterRows, formatChange, formatPrice, formatUsdPrice, movers, parseSnapshots, readStars, sortRows, starredFirst, tokenLinks,
  snapshotsStale, weekNote, weekReadyAt, withWeek, writeStars,
} from '../lib/tools/top-tokens/src/top-tokens.js';
import { plainError } from '../assets/errors.js';
import { afpSwap } from '../assets/viewer.js';
import { keepInAddress } from '../assets/url-state.js';

const phone = matchMedia('(max-width: 960px)');
const NODES = ['https://api.koinos.io', 'https://api.koinosblocks.com'];
const VENUE = { afp: 'A Few Pools', koindx: 'KoinDX' };
const SORT_KEYS = ['symbol', 'price', 'usd', 'depth', 'week', 'pools'];

const $ = (id) => document.getElementById(id);
const ui = {
  search: $('search'), refresh: $('refresh'), status: $('status'), weekNote: $('week-note'), board: $('board'), rows: $('rows'),
  movers: $('movers'), up: $('movers-up'), down: $('movers-down'),
};

const params = new URLSearchParams(location.search);
const state = {
  rows: [],
  noWeek: false, // no price from a week ago saved: the This week column is left out, and the note says why
  key: SORT_KEYS.includes(params.get('sort')) && (DOLLARS_OK || params.get('sort') !== 'usd') ? params.get('sort') : 'depth',
  dir: params.get('dir') === 'asc' ? 'asc' : 'desc',
  busy: false,
};
if (params.get('q')) ui.search.value = params.get('q').slice(0, 40);

// Starred tokens (upgrade pass): kept in this browser only, token addresses only, always at the top of the board.
function loadStars() {
  try {
    return readStars(localStorage.getItem(STAR_KEY));
  } catch {
    return new Set();
  }
}
state.stars = loadStars();
function toggleStar(token) {
  if (state.stars.has(token)) state.stars.delete(token);
  else state.stars.add(token);
  try {
    localStorage.setItem(STAR_KEY, writeStars(state.stars));
  } catch {
    say('This browser would not keep your stars; they last until you close the page.', 'warn');
  }
  draw();
}

function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === null || value === false) continue;
    if (key === 'class') node.className = value;
    else if (key === 'text') node.textContent = value;
    else node.setAttribute(key, value);
  }
  for (const child of children) if (child !== null && child !== undefined && child !== false) node.append(child);
  return node;
}
const outLink = (href, text) => el('a', { href, target: '_blank', rel: 'noopener noreferrer', text });

function say(text, kind = '') {
  ui.status.textContent = text;
  ui.status.className = kind ? `result ${kind}` : 'result';
}

async function getJson(path) {
  const res = await fetch(path, { cache: 'no-cache' });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

/** The first node that answers as Koinos mainnet. */
async function mainnetNode() {
  let last = null;
  for (const url of NODES) {
    try {
      if (isMainnetChainId(await readChainId(url))) return url;
      last = new Error('That node is not on Koinos mainnet.');
    } catch (e) {
      last = e;
    }
  }
  throw last ?? new Error('Could not reach a Koinos node.');
}

function changeCell(row) {
  const kind = !Number.isFinite(row.week) ? '' : row.week > 0 ? ' up' : row.week < 0 ? ' down' : '';
  return el('td', { class: `num change${kind}`, text: formatChange(row.week) });
}

function starButton(row) {
  const on = state.stars.has(row.token);
  const b = el('button', { type: 'button', class: `star${on ? ' on' : ''}`, 'aria-pressed': String(on), 'aria-label': `${on ? 'Unstar' : 'Star'} ${row.symbol || row.token}`, text: on ? '★' : '☆' });
  b.addEventListener('click', () => toggleStar(row.token));
  return b;
}

function rowOf(row) {
  const links = tokenLinks(row);
  const usd = formatUsdPrice(row.usd);
  return el('tr', {},
    el('th', { scope: 'row' },
      starButton(row),
      el('a', { href: links.card, text: row.symbol || short(row.token), title: row.token }),
      row.thin ? ' ' : null,
      row.thin ? el('span', { class: 'pill pill-warning', title: `Under ${RULES.thinKoin.toLocaleString('en-US')} KOIN in its biggest pool: one trade can move the price a lot.`, text: 'thin' }) : null,
      el('div', { class: 'ticker-links' }, outLink(afpSwap('KOIN', row.symbol), 'Swap'), ' · ', outLink(links.chart, 'Chart')),
      phone.matches ? el('small', { class: 'hint ticker-links', text: `${Math.round(row.depth).toLocaleString('en-US')} KOIN`, title: "KOIN in this token's pools" }) : null),
    el('td', { class: 'num' }, formatPrice(row.price), phone.matches && DOLLARS_OK ? el('br') : null, phone.matches && DOLLARS_OK ? el('small', { class: 'hint', text: usd }) : null),
    phone.matches || !DOLLARS_OK ? null : el('td', { class: 'num', text: usd }),
    state.noWeek ? null : changeCell(row),
    phone.matches ? null : el('td', { class: 'num', text: Math.round(row.depth).toLocaleString('en-US') }),
    phone.matches ? null : el('td', { text: row.venues.map((v) => VENUE[v] ?? v).join(', ') }));
}

function moverItem(row) {
  return el('li', {}, el('a', { href: tokenLinks(row).card, text: row.symbol || short(row.token) }), ' ',
    el('span', { class: row.week > 0 ? 'change up' : 'change down', text: formatChange(row.week) }));
}

function draw() {
  keepInAddress({ q: ui.search.value, sort: state.key === 'depth' ? '' : state.key, dir: state.dir === 'desc' ? '' : state.dir });
  for (const b of ui.board.querySelectorAll('button[data-sort]')) {
    const on = b.dataset.sort === state.key;
    b.closest('th').setAttribute('aria-sort', on ? (state.dir === 'asc' ? 'ascending' : 'descending') : 'none');
    b.textContent = b.textContent.replace(/ [▲▼]$/, '') + (on ? (state.dir === 'asc' ? ' ▲' : ' ▼') : '');
  }
  // Phones: dollars sit under the price and the pool's size under the name (Swap and Chart always do), so the board fits as it is.
  ui.board.querySelector('[data-sort="depth"]').closest('th').hidden = phone.matches;
  ui.board.querySelector('[data-sort="usd"]').closest('th').hidden = phone.matches || !DOLLARS_OK;
  ui.board.querySelector('[data-sort="pools"]').closest('th').hidden = phone.matches;
  ui.board.querySelector('[data-sort="week"]').closest('th').hidden = state.noWeek;
  const shown = starredFirst(sortRows(filterRows(state.rows, ui.search.value), state.key, state.dir), state.stars);
  ui.rows.replaceChildren(...(shown.length ? shown.map(rowOf) : [el('tr', {}, el('td', { colspan: '6', class: 'hint', text: 'No token matches that search.' }))]));
  ui.board.hidden = false;
}

function drawMovers() {
  const none = () => {
    const li = el('li', { class: 'hint', text: 'None' });
    li.style.listStyle = 'none'; // not "1. None"
    return li;
  };
  const m = movers(state.rows);
  ui.up.replaceChildren(...(m.up.length ? m.up.map(moverItem) : [none()]));
  ui.down.replaceChildren(...(m.down.length ? m.down.map(moverItem) : [none()]));
  ui.movers.hidden = !m.up.length && !m.down.length;
  // A thin token can beat everything in the lists on one small trade: say why it is not there.
  const most = m.up[0]?.week ?? 0;
  const jumpy = ui.movers.hidden ? [] : state.rows.filter((r) => r.thin && r.week > most && r.week >= 0.1).map((r) => r.symbol || short(r.token));
  $('movers-note').hidden = !jumpy.length;
  $('movers-note').textContent = `${jumpy.slice(0, 3).join(', ')}${jumpy.length > 3 ? ` and ${jumpy.length - 3} more` : ''} rose${m.up.length ? ' more' : ''}, but ${jumpy.length === 1 ? 'its pool is' : 'their pools are'} so small that one trade can do that, so ${jumpy.length === 1 ? 'it is' : 'they are'} left out here.`;
}

async function load() {
  if (state.busy) return;
  state.busy = true;
  ui.refresh.disabled = true;
  try {
    say('Reading the pools from the chain…');
    const [list, snaps, url] = await Promise.all([
      getJson('../token-list/mainnet.json'),
      getJson('snapshots.json').then(parseSnapshots).catch(() => parseSnapshots(null)),
      mainnetNode(),
    ]);
    const c = candidates(list);
    const [{ pools, problems }, usd] = await Promise.all([
      readDepth({ url, afpTokens: c.afpTokens, koindxPairs: c.koindxPairs, onProgress: ({ done, total }) => say(`Reading the pools… ${done} of ${total}`) }),
      DOLLARS_OK ? readKoinUsd({ url }).catch(() => ({ dollars: null })) : { dollars: null },
    ]);
    if (!pools.length) throw new Error('No pool could be read. Try Refresh in a minute.');
    const now = Date.now();
    const { since, rows } = withWeek(boardRows(pools, { symbols: c.symbols, decimals: decimalsOf(list), koinUsd: usd.dollars }), snaps, now);
    state.rows = rows;
    const stale = snapshotsStale(snaps, now);
    state.noWeek = !since;
    // Until a price from a week ago is saved, the page can only say what each token is worth now.
    $('ask').textContent = since ? 'What is going up, and what is going down?' : 'What is each token worth?';
    draw();
    drawMovers();
    ui.weekNote.textContent = weekNote({ since, readyAt: weekReadyAt(snaps, now), saved: snaps.snapshots.length > 0, stale });
    ui.weekNote.className = since ? 'hint' : 'notice';
    const left = problems.length ? ` ${problems.length} pool${problems.length === 1 ? '' : 's'} could not be read and ${problems.length === 1 ? 'is' : 'are'} left out.` : '';
    say(`${rows.length} tokens, read ${new Date(now).toLocaleTimeString()}${usd.dollars || !DOLLARS_OK ? '' : ' (dollar prices did not load)'}.${left} Nothing was signed or sent.`, 'ok');
  } catch (e) {
    say(plainError(e, 'Could not read the board: '), 'bad');
  } finally {
    state.busy = false;
    ui.refresh.disabled = false;
  }
}

ui.board.addEventListener('click', (e) => {
  const b = e.target.closest('button[data-sort]');
  if (!b) return;
  const key = b.dataset.sort;
  state.dir = state.key === key ? (state.dir === 'asc' ? 'desc' : 'asc') : key === 'symbol' ? 'asc' : 'desc';
  state.key = key;
  draw();
});
ui.search.addEventListener('input', () => { if (state.rows.length) draw(); });
if (!DOLLARS_OK) {
  $('no-dollars-why').textContent = NO_DOLLARS_WHY;
  $('no-dollars').hidden = false;
}
ui.refresh.addEventListener('click', load);
phone.addEventListener('change', () => { if (state.rows.length) draw(); });
load();
