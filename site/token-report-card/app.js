// Token report card page. READ ONLY: no wallet, no key; nothing is signed or sent. Everything read from
// the chain (names, symbols) is shown with textContent, never as HTML.

import { MAINNET, checkTokenAddress, loadSiteFiles, reportCard } from '../lib/tools/token-report-card/src/report.js';
import { plainError } from '../assets/errors.js';

const NODES = {
  mainnet: { url: 'https://api.koinos.io', label: 'Koinos mainnet' },
  local: { url: 'http://127.0.0.1:8280', label: 'Local test chain' },
};
const EXPLORER = (address) => `https://koinosscan.com/address/${encodeURIComponent(address)}`;
const KIND_WORDS = { pool: 'A pool', lock: 'A token lock', self: 'The token itself', contract: 'A contract', wallet: 'A wallet' };
const LEVEL_WORDS = { good: 'Good', ok: 'Fine', info: 'Note', unknown: 'Not checked', warn: 'Careful', bad: 'Risk' };

const $ = (id) => document.getElementById(id);
const ui = {
  network: $('network'), customRow: $('custom-row'), customUrl: $('custom-url'), venuesRow: $('venues-row'), afp: $('afp-contract'),
  token: $('token'), grade: $('grade'), status: $('status'), results: $('results'), head: $('head'), reasons: $('reasons'),
  holders: $('holder-rows'), notes: $('notes'), share: $('share'), swap: $('swap'), swapRow: $('swap-row'), where: $('where'),
};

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

function say(text, kind = '') {
  ui.status.replaceChildren(el('span', { class: kind, text }));
}

function nodeUrl(choice) {
  if (choice !== 'custom') return NODES[choice].url;
  let url;
  try {
    url = new URL(ui.customUrl.value.trim());
  } catch {
    throw new Error('The node address must be a full web address, like https://api.example.com');
  }
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) throw new Error('The node address must start with https:// or http:// and hold no user name or password.');
  return url.href;
}

// On a test chain the mainnet pools don't exist: use the pasted test pool contract, if any.
async function venuesFor(choice) {
  if (choice === 'mainnet') return MAINNET;
  const afp = ui.afp.value.trim();
  const contract = afp ? await checkTokenAddress(afp).catch(() => { throw new Error('The pool contract under Advanced is not a valid address.'); }) : null;
  return { ...MAINNET, afp: { ...MAINNET.afp, contract: contract ?? MAINNET.afp.contract, bases: contract ? MAINNET.afp.bases : [] }, koindx: { pairs: [], bases: [] } };
}

function showRows() {
  ui.customRow.hidden = ui.network.value !== 'custom';
  ui.venuesRow.hidden = ui.network.value === 'mainnet';
  ui.where.className = `where ${ui.network.value === 'mainnet' ? 'good' : 'unsure'}`;
  ui.where.replaceChildren(ui.network.value === 'mainnet'
    ? el('span', {}, 'Grades tokens on ', el('strong', { text: 'Koinos mainnet' }), ', from the public chain and this site\'s open lists.')
    : el('span', { text: 'Grades tokens on a test chain. The mainnet token list and pools are not used there.' }));
}
ui.network.addEventListener('change', showRows);
ui.grade.addEventListener('click', () => run());
ui.token.addEventListener('keydown', (e) => { if (e.key === 'Enter') run(); });

let busy = false;
let lists = null;
async function run() {
  if (busy) return;
  const choice = ui.network.value;
  let token;
  let url;
  let venues;
  try {
    token = await checkTokenAddress(ui.token.value);
    url = nodeUrl(choice);
    venues = await venuesFor(choice);
  } catch (error) {
    say(error.message, 'bad');
    return;
  }
  busy = true;
  ui.grade.disabled = true;
  ui.results.hidden = true;
  try {
    say('Reading this site\'s token list and records…');
    lists ??= await loadSiteFiles(new URL('../', location.href).href);
    const card = await reportCard({
      url, token, venues, network: choice === 'mainnet' ? 'mainnet' : 'test', files: lists.files, notes: lists.notes,
      onProgress: (text) => say(text),
    });
    render(card, choice);
    say(`Done: ${new Date().toLocaleString()}. Nothing was signed or sent.`, 'ok');
  } catch (error) {
    say(plainError(error, 'Could not grade this token: '), 'bad');
  } finally {
    busy = false;
    ui.grade.disabled = false;
  }
}

const short = (a) => `${a.slice(0, 6)}…${a.slice(-4)}`;
const pct = (x) => `${(x * 100).toFixed(x < 0.01 ? 2 : 1)}%`;

function render(card, choice) {
  const onMainnet = choice === 'mainnet';
  const g = card.grade;
  const name = card.info ? `${card.info.name || 'Unnamed token'} (${card.info.symbol || '?'})` : 'Not a token';
  ui.head.className = `report-head answer ${g.letter <= 'B' ? 'good' : g.letter === 'C' ? 'unsure' : 'danger'}`;
  ui.head.replaceChildren(
    el('div', { class: `grade-letter grade-${g.letter}`, 'aria-label': `Grade ${g.letter}`, text: g.letter }),
    el('div', { class: 'who' },
      el('p', {}, el('strong', { text: name })),
      el('p', { text: g.words }),
      el('p', { class: 'hint', text: `Score ${g.score} of 100 · ${card.token}` })),
  );

  ui.reasons.replaceChildren(...card.reasons.map((r) => {
    const li = el('li', { class: `finding level-${r.level}` },
      el('strong', { text: `${LEVEL_WORDS[r.level] ?? ''}: ${r.title}` }),
      r.detail ? el('p', { text: r.detail }) : null);
    if (r.action === 'token-holders') li.append(el('p', {}, el('a', { href: `../token-holders/?token=${encodeURIComponent(card.token)}`, text: 'Read every holder on the Token holders page' })));
    return li;
  }));

  ui.holders.replaceChildren(...(card.holders ?? []).map((h) => el('tr', {},
    el('td', {}, onMainnet ? el('a', { href: EXPLORER(h.address), target: '_blank', rel: 'noopener noreferrer', text: short(h.address) }) : el('span', { text: short(h.address) })),
    el('td', { text: KIND_WORDS[h.kind] ?? 'A wallet' }),
    el('td', { text: pct(h.share) }))));

  ui.notes.replaceChildren(...card.notes.map((t) => el('li', { text: t })));
  ui.notes.append(el('li', { text: `Node: ${choice === 'custom' ? 'your node' : NODES[choice].label}.` }));

  ui.swapRow.hidden = !card.swap; // no buy button for an F or a test chain
  if (card.swap) ui.swap.href = card.swap;

  const link = new URL(location.href);
  link.search = '';
  link.searchParams.set('token', card.token);
  if (choice === 'local') link.searchParams.set('network', 'local');
  ui.share.href = link.href;
  const q = encodeURIComponent(card.token);
  $('more-holders').href = `../token-holders/?token=${q}`;
  ui.results.hidden = false;
}

// A link with ?token=1... fills it in and grades it (read only, so it is safe to start at once).
const params = new URLSearchParams(location.search);
if (params.get('network') === 'local') {
  ui.network.value = 'local';
  ui.network.closest('details')?.setAttribute('open', ''); // never hide a non-mainnet choice under Advanced
}
showRows();
const fromLink = params.get('token') ?? '';
if (/^1[1-9A-HJ-NP-Za-km-z]{25,34}$/.test(fromLink)) {
  ui.token.value = fromLink;
  run();
}
