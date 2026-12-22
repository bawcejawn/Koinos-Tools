// Contract finder page. READ ONLY: searches this site's own files (the chain memory, the known contracts
// list and the verified token list). No node, no wallet, nothing signed or sent. Every text from the chain
// (token names and symbols) is shown with textContent, never as HTML.

import { auditFamilies, knownLabels } from '../lib/tools/chain-memory/src/summary.js';
import { validateAudit } from '../lib/tools/contract-audit/src/lookup.js';
import { FILTERS, blurb, buildRows, find, matchedFunctions } from '../lib/tools/contract-finder/src/find.js';
import { plainError } from '../assets/errors.js';

const DATA = '../lib/chain-memory/mainnet/';
const PAGE = 30;
const $ = (id) => document.getElementById(id);
const ui = { q: $('q'), filters: $('filters'), count: $('count'), results: $('results'), more: $('more') };
const n = (x) => Number(x).toLocaleString('en-US');

function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (key === 'class') node.className = value;
    else if (key === 'text') node.textContent = value;
    else node.setAttribute(key, value);
  }
  for (const child of children) if (child !== null && child !== undefined) node.append(child);
  return node;
}

let rows = null;
let filter = 'all';
let shown = PAGE;

function badge(text, tone) {
  return el('span', { class: `pill ${tone}`, text });
}

function card(r) {
  const title = r.label ?? (r.isToken ? `${r.tokenName} (${r.symbol})` : r.family ? `${r.family.confidence === 'likely' ? 'Likely ' : ''}${r.family.name}` : 'Unnamed contract');
  const badges = el('p', { class: 'meta' });
  if (r.verified) badges.append(badge('✓ Verified token', 'pill-ok'), ' ');
  else if (r.known) badges.append(badge('✓ Known contract', 'pill-ok'), ' ');
  else if (r.listed) badges.append(badge('On our token list, not verified', ''), ' ');
  if (r.sameName > 0) badges.append(badge(`⚠ ${r.sameName} other${r.sameName === 1 ? '' : 's'} named ${r.symbol}`, 'pill-warning'), ' ');
  if (r.upgrades > 0) badges.append(badge(`Upgraded ${r.upgrades === 1 ? 'once' : `${n(r.upgrades)} times`}`, 'pill-warning'), ' ');
  for (const fn of matchedFunctions(r, ui.q.value)) badges.append(badge(`Answers ${fn}`, 'pill-fn'), ' ');
  if (r.familySize > 1) badges.append(badge(`Same code as ${n(r.familySize - 1)} other${r.familySize === 2 ? '' : 's'}`, ''), ' ');
  const href = `../chain-memory/?address=${encodeURIComponent(r.address)}`;
  const actions = el('p', { class: 'finder-actions' }, el('a', { href, text: 'Its whole past' }));
  if (r.isToken && !r.isPair) actions.append(' · ', el('a', { href: `../token-report-card/?token=${encodeURIComponent(r.address)}`, text: 'Token report card' }));
  actions.append(' · ', el('a', { href: `../contract-playground/?address=${encodeURIComponent(r.address)}`, text: 'Try it in the playground' }));
  return el('li', { class: `finder-hit${r.verified || r.known ? ' is-known' : ''}${r.sameName > 0 && !r.verified ? ' is-lookalike' : ''}` },
    el('h3', {}, el('a', { href, text: title })),
    el('p', { class: 'addr', text: r.address }),
    el('p', { class: 'hint', text: `${blurb(r)} First uploaded at block ${n(r.firstHeight)}.` }),
    badges,
    actions);
}

function render() {
  if (!rows) return;
  const query = ui.q.value;
  const { results, total } = find(rows, query, { filter, limit: shown });
  ui.count.textContent = total === 0
    ? 'Nothing matches. Try fewer words, or another filter.'
    : `${n(total)} ${total === 1 ? 'contract matches' : 'contracts match'}${query.trim() ? '' : ` (all of Koinos)`}.`;
  ui.results.replaceChildren(...results.map(card));
  ui.more.hidden = results.length >= total;
  const url = new URL(location.href);
  if (query.trim()) url.searchParams.set('q', query.trim().slice(0, 80)); else url.searchParams.delete('q');
  if (filter !== 'all') url.searchParams.set('filter', filter); else url.searchParams.delete('filter');
  history.replaceState(null, '', url);
}

function setFilter(id) {
  filter = FILTERS[id] ? id : 'all';
  for (const b of ui.filters.querySelectorAll('button')) b.setAttribute('aria-pressed', String(b.dataset.filter === filter));
  $('filter-now').textContent = FILTERS[filter].label.toLowerCase();
  shown = PAGE;
  render();
}

ui.filters.replaceChildren(...Object.entries(FILTERS).map(([id, f]) => {
  const b = el('button', { type: 'button', class: 'chip', 'data-filter': id, 'aria-pressed': String(id === 'all'), text: f.label });
  b.addEventListener('click', () => setFilter(id));
  return b;
}));
ui.q.addEventListener('input', () => { shown = PAGE; render(); });
ui.more.addEventListener('click', () => { shown += PAGE; render(); });
for (const b of document.querySelectorAll('[data-try]')) {
  b.addEventListener('click', () => { ui.q.value = b.dataset.try; shown = PAGE; render(); ui.q.focus(); });
}

// A phone shows the first result, not two rows of buttons; a wide screen has room for both.
$('filter-fold').open = matchMedia('(min-width: 700px)').matches;

const params = new URLSearchParams(location.search);
ui.q.value = (params.get('q') ?? '').slice(0, 80);
if (FILTERS[params.get('filter')]) filter = params.get('filter');

async function getJson(url) {
  const res = await fetch(url, { cache: 'no-cache' });
  if (!res.ok) throw new Error(`could not read ${url} (HTTP ${res.status})`);
  return res.json();
}

try {
  const [index, known, tokenList, auditFile] = await Promise.all([
    getJson(`${DATA}contract-index.json`),
    getJson('../known-contracts/mainnet.json').catch(() => null),
    getJson('../token-list/mainnet.json').catch(() => null),
    getJson('../known-contracts/code-audit.json').catch(() => null),
  ]);
  // Family names and every function each code answers (items 58, 59); left out when missing or damaged.
  const audit = auditFile && auditFile.chainId === index?.chainId && !validateAudit(auditFile).length ? auditFile : null;
  if (index?.standard !== 'koinos-contract-index/1' || !Array.isArray(index.contracts)) throw new Error('The chain memory file is damaged.');
  rows = buildRows(index, knownLabels({ known, tokenList, audit }), auditFamilies(audit));
  setFilter(filter);
} catch (e) {
  ui.count.textContent = plainError(e, 'Could not read the chain memory: ');
}
