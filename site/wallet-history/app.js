// Wallet history page. READ ONLY: no wallet, no key; nothing is signed or sent. Everything read from
// the chain (symbols, names) is shown with textContent, never as HTML, and only fixed https:// links
// (an explorer, this site's own pages) become clickable.

import { dayLabel } from '../lib/tools/wallet-history/src/days.js';
import { EXPLORERS, LIMITS, loadAbiNames, loadHistory, makeContext, toCsv, MAINNET_CHAIN_ID } from '../lib/tools/wallet-history/src/history.js';
import { loadSiteFiles, readChainId } from '../lib/tools/wallet-scanner/src/scanner.js';
import { addressBytes } from '../lib/tools/upgrade-transparency/src/upgrades.js';
import { resolveInput } from '../lib/tools/address-book/src/address-book.js';
import { plainError } from '../assets/errors.js';
import { showRelated } from '../assets/related.js';
import { keepNodes, report } from '../assets/viewer.js';
import { isMainnetChainId } from '../lib/tools/kit/src/chain-id.js';
import { isSpamItem } from '../lib/tools/portfolio/src/spam.js';

const NODES = {
  mainnet: { url: 'https://api.koinos.io', label: 'Koinos mainnet' },
  local: { url: 'http://127.0.0.1:8280', label: 'Local test chain' },
};
const LEVEL_WORDS = { danger: 'Warning', warning: 'Check this', info: 'Good to know' };
const FILTERS = {
  all: () => true,
  in: (w) => w.moves.some((m) => m.direction === 'in'),
  out: (w) => w.moves.some((m) => m.direction === 'out'),
  swap: (w) => w.tags.includes('swap') || w.tags.includes('burn') || w.tags.includes('liquidity') || w.tags.includes('exchange'),
  approval: (w) => w.tags.includes('approval'),
  failed: (w) => w.failed,
  block: (w) => w.tags.includes('block'),
};

const $ = (id) => document.getElementById(id);
const ui = {
  network: $('network'), customRow: $('custom-row'), customUrl: $('custom-url'), owner: $('owner'), show: $('show'),
  status: $('status'), results: $('results'), filter: $('filter'), items: $('items'), older: $('older'), save: $('save'),
  coverage: $('coverage'), share: $('share'), showSpam: $('show-spam'), spamLine: $('spam-line'),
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

let lists = null;
async function loadLists() {
  if (!lists) {
    const base = new URL('../', location.href).href;
    const [site, abi] = await Promise.all([loadSiteFiles(base), loadAbiNames(base)]);
    lists = { files: site.files, registry: abi.registry, abis: abi.abis, notes: [...site.notes, ...abi.notes] };
  }
  return lists;
}

// What is on screen now.
let state = null;

ui.network.addEventListener('change', () => {
  ui.customRow.hidden = ui.network.value !== 'custom';
});
ui.show.addEventListener('click', () => start());
ui.owner.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') start();
});
ui.older.addEventListener('click', () => more());
ui.filter.addEventListener('change', () => render());
ui.save.addEventListener('click', () => save());

let busy = false;
ui.showSpam.addEventListener('change', () => render());

// One read at a time, from the @name look-up to the last answer, so a history never lands under another address.
async function start() {
  if (busy) return;
  busy = true;
  ui.show.disabled = true;
  try {
    await readWallet();
  } finally {
    busy = false;
    ui.show.disabled = false;
  }
}

async function readWallet() {
  const choice = ui.network.value;
  let url;
  try {
    url = nodeUrl(choice);
  } catch (error) {
    say(error.message, 'bad');
    return;
  }
  let owner = ui.owner.value.trim();
  try {
    if (owner.startsWith('@') && choice === 'mainnet') {
      say('Looking up the @name…');
      const typed = owner;
      owner = (await resolveInput(typed, { url, chainId: MAINNET_CHAIN_ID })).address;
      if (ui.owner.value.trim() !== typed) throw new Error('The wallet box changed while the @name was looked up. Press the button again.');
      ui.owner.value = owner;
    }
  } catch (error) {
    say(plainError(error), 'bad');
    return;
  }
  try {
    await addressBytes(owner);
  } catch {
    say('Type or paste a valid Koinos wallet address (it starts with 1) or an @name. Check for a typo.', 'bad');
    return;
  }
  ui.results.hidden = true;
  try {
    say('Reading the lists…');
    const l = await loadLists();
    say('Connecting to the node…');
    const chainId = await readChainId(url);
    if (choice === 'mainnet' && !isMainnetChainId(chainId)) throw new Error('That node is not on Koinos mainnet.');
    if (choice === 'local' && isMainnetChainId(chainId)) throw new Error('That node is Koinos mainnet, not a local test chain.');
    const ctx = makeContext({ chainId, files: l.files, notes: l.notes, registry: l.registry, abis: l.abis, chain: { url } });
    state = { owner, url, choice, chainId, ctx, items: [], next: null, done: false };
    await readPage();
    updateShare();
    showRelated(document.getElementById('related'), owner, 'wallet-history', choice);
    ui.results.hidden = false;
  } catch (error) {
    say(plainError(error, 'Could not read the history: '), 'bad');
  }
}

async function readPage() {
  say('Reading the history…');
  const page = await loadHistory(state.url, state.owner, state.ctx, { before: state.next });
  state.items.push(...page.items);
  state.next = page.next;
  state.done = page.next === null;
  render();
  const n = state.items.length;
  say(n ? `Showing ${n} entr${n === 1 ? 'y' : 'ies'}${state.done ? ' (all of them)' : ''}. Nothing was signed or sent.` : 'This address has no history on this network.', n ? 'ok' : '');
}

async function more() {
  if (busy || !state || state.done) return;
  busy = true;
  ui.older.disabled = true;
  try {
    await readPage();
  } catch (error) {
    say(plainError(error, 'Could not read more: '), 'bad');
  } finally {
    busy = false;
    ui.older.disabled = state.done;
  }
}

const when = (time) => (time ? new Date(time).toLocaleString() : 'date unknown');

function itemLinks(item) {
  const p = el('p', { class: 'links' });
  if (item.kind === 'tx' && item.id) {
    const explain = new URL('../tx-explainer/', location.href);
    explain.searchParams.set('id', item.id);
    if (state.choice === 'local') explain.searchParams.set('network', 'local');
    p.append(el('a', { href: explain.href, text: 'Explain this transaction' }));
    if (isMainnetChainId(state.chainId)) {
      for (const x of EXPLORERS) p.append(el('a', { href: x.tx(item.id), target: '_blank', rel: 'noopener noreferrer', text: `Open in ${x.name}` }));
    }
  }
  return p.childNodes.length ? p : null;
}

function render() {
  if (!state) return;
  const keep = FILTERS[ui.filter.value] ?? FILTERS.all;
  ui.items.replaceChildren();
  let shown = 0;
  // Spam token filter (item 141): junk airdrops are hidden unless the box is ticked.
  const spamOpts = { reports: state.ctx.knowledge.reports };
  let junk = 0;
  let lastDay = '';
  for (const item of state.items) {
    const w = item.words;
    if (!w || !keep(w)) continue;
    if (isSpamItem(w, spamOpts)) {
      junk += 1;
      if (!ui.showSpam.checked) continue;
    }
    shown += 1;
    // Upgrade pass: a heading for each day (Today, Yesterday, or the date).
    const day = dayLabel(item.time);
    if (day && day !== lastDay) {
      ui.items.append(el('li', { class: 'day-head', text: day }));
      lastDay = day;
    }
    const li = el('li', { class: `finding level-${w.level}` });
    const head = el('p', {}, el('span', { class: 'hint', text: when(item.time) }));
    if (w.level !== 'ok') head.append(' ', el('span', { class: `pill pill-${w.level}`, text: LEVEL_WORDS[w.level] }));
    li.append(head, el('p', {}, el('strong', { text: w.title })));
    for (const line of w.lines) li.append(el('p', { text: line }));
    if (w.mana) li.append(el('p', { class: 'hint', text: `Mana used: ${w.mana}` }));
    // A block has no transaction link. append(null) would print the word "null" under the line.
    li.append(...keepNodes(itemLinks(item)));
    ui.items.append(li);
  }
  ui.spamLine.hidden = !junk;
  ui.spamLine.textContent = `🧹 ${junk} entr${junk === 1 ? 'y' : 'ies'} with only junk tokens sent to this wallet ${ui.showSpam.checked ? 'shown' : 'hidden'}.`;
  if (!shown) ui.items.append(el('li', { class: 'finding', text: state.items.length ? 'Nothing of this kind in what has been read so far. Click Show older to read further back.' : 'No history.' }));
  summarize();
  ui.older.hidden = state.done;
  ui.older.disabled = state.done;
  const noDates = state.items.length > 0 && state.items.every((i) => i.kind !== 'tx' || !i.time);
  ui.coverage.textContent = `Read ${state.items.length} entr${state.items.length === 1 ? 'y' : 'ies'} (${LIMITS.pageSize} per page)${state.done ? ', the whole history' : ''}. Node: ${state.choice === 'custom' ? 'your node' : NODES[state.choice].label}.${noDates ? ' This node does not keep transaction dates, so they are not shown.' : ''}`;
}

// Big numbers and what they mean, for what has been read so far.
function summarize() {
  const box = document.getElementById('summary');
  if (!box) return;
  const words = state.items.map((i) => i.words).filter(Boolean);
  const count = (f) => words.filter((w) => (FILTERS[f] ?? (() => false))(w)).length;
  const incoming = count('in');
  const outgoing = count('out');
  const approvals = count('approval');
  const failed = count('failed');
  const warnings = words.filter((w) => w.level === 'danger' || w.level === 'warning').length;
  const newest = state.items.find((i) => i.time)?.time;
  const items = [
    { value: state.items.length, label: `entr${state.items.length === 1 ? 'y' : 'ies'} read${state.done ? ' (all)' : ''}`, tone: 'info' },
    { value: incoming, label: 'money in', tone: incoming ? 'good' : 'info' },
    { value: outgoing, label: 'money out', tone: 'info' },
  ];
  if (warnings) items.push({ value: warnings, label: 'to look at (in red or orange)', tone: 'bad' });
  let says = state.items.length ? `Newest first${newest ? `: the last thing happened ${new Date(newest).toLocaleString()}` : ''}. Pick "Show only" to see one kind.` : 'This address has no history on this network.';
  if (approvals) says += ` ${approvals} entr${approvals === 1 ? 'y gives or cancels' : 'ies give or cancel'} spending rights: check them on Approvals.`;
  if (failed) says += ` ${failed} transaction${failed === 1 ? '' : 's'} failed (fees may still have been used).`;
  const enc = encodeURIComponent(state.owner) + (state.choice === 'local' ? '&network=local' : '');
  report(box, {
    items, says, mood: warnings ? 'warn' : 'info',
    next: [
      approvals ? { label: '✋ Check approvals', href: `../allowances/?address=${enc}`, primary: true } : null,
      { label: '🛡️ Safety scan', href: `../wallet-scanner/?address=${enc}`, primary: !approvals },
      { label: 'Save as spreadsheet', onClick: () => save() },
    ],
  });
}

function updateShare() {
  const link = new URL(location.href);
  link.search = '';
  link.searchParams.set('address', state.owner);
  if (state.choice === 'local') link.searchParams.set('network', 'local');
  ui.share.href = link.href;
}

function save() {
  if (!state?.items.length) return;
  const keep = FILTERS[ui.filter.value] ?? FILTERS.all;
  const blob = new Blob([toCsv(state.items.filter((i) => i.words && keep(i.words)))], { type: 'text/csv' });
  const a = el('a', { href: URL.createObjectURL(blob), download: `koinos-history-${state.owner}.csv` });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
}

// An address in the link (?address=1...) is filled in and read right away (public data only).
const params = new URLSearchParams(location.search);
const fromLink = params.get('address');
if (fromLink && /^1[1-9A-HJ-NP-Za-km-z]{25,34}$/.test(fromLink)) ui.owner.value = fromLink;
if (params.get('network') === 'local') {
  ui.network.value = 'local';
  ui.network.closest('details')?.setAttribute('open', ''); // never hide a non-mainnet choice under Advanced
}
if (ui.owner.value && ui.owner.value === fromLink && ui.network.value === 'mainnet') start();
