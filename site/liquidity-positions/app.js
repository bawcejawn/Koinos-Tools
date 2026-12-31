// Liquidity positions page. READ ONLY: no wallet, no key; nothing is signed or sent. Everything read
// from the chain (symbols) is shown with textContent, never as HTML.

import { MAINNET, MAINNET_CHAIN_ID, checkAddress, readChainId, readPositions } from '../lib/tools/liquidity-positions/src/positions.js';
import { resolveInput } from '../lib/tools/address-book/src/address-book.js';
import { plainError } from '../assets/errors.js';
import { showRelated } from '../assets/related.js';
import { actions, afpSwap, afpUrl, report } from '../assets/viewer.js';
import { isMainnetChainId } from '../lib/tools/kit/src/chain-id.js';

const NODES = {
  mainnet: { url: 'https://api.koinos.io', label: 'Koinos mainnet' },
  local: { url: 'http://127.0.0.1:8280', label: 'Local test chain' },
};
const EXPLORER = (address) => `https://koinosscan.com/address/${encodeURIComponent(address)}`;

const $ = (id) => document.getElementById(id);
const ui = {
  network: $('network'), customRow: $('custom-row'), customUrl: $('custom-url'), venuesRow: $('venues-row'),
  afp: $('afp-contract'), pairs: $('koindx-pairs'), owner: $('owner'), show: $('show'), status: $('status'),
  results: $('results'), summary: $('summary'), positions: $('positions'), notes: $('notes'), share: $('share'),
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

async function testVenues() {
  const afp = await checkAddress(ui.afp.value).catch(() => { throw new Error('Paste the address of your test pool contract (under Advanced).'); });
  const pairs = [];
  for (const p of ui.pairs.value.split(/[\s,;]+/).filter(Boolean).slice(0, 20)) {
    pairs.push(await checkAddress(p).catch(() => { throw new Error(`"${p.slice(0, 40)}" is not a pair contract address.`); }));
  }
  return { afp: { contract: afp, pairs: [] }, koindx: { pairs } };
}

function showRows() {
  ui.customRow.hidden = ui.network.value !== 'custom';
  ui.venuesRow.hidden = ui.network.value === 'mainnet';
}
ui.network.addEventListener('change', showRows);
ui.show.addEventListener('click', () => show());

let busy = false;
// One read at a time, from the @name look-up to the last answer, so results never land under another address.
async function show() {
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
  let owner;
  let url;
  let venues = MAINNET;
  try {
    url = nodeUrl(choice);
    if (choice === 'mainnet' && ui.owner.value.trim().startsWith('@')) {
      say('Looking up the @name…');
      const typed = ui.owner.value;
      const { address } = await resolveInput(typed, { url, chainId: MAINNET_CHAIN_ID });
      if (ui.owner.value !== typed) throw new Error('The wallet box changed while the @name was looked up. Press the button again.');
      ui.owner.value = address;
    }
    owner = await checkAddress(ui.owner.value);
    if (choice !== 'mainnet') venues = await testVenues();
  } catch (error) {
    say(error.message, 'bad');
    return;
  }
  ui.results.hidden = true;
  try {
    say('Connecting to the node…');
    const chainId = await readChainId(url);
    if (choice === 'mainnet' && !isMainnetChainId(chainId)) throw new Error('That node is not on Koinos mainnet.');
    if (choice === 'local' && isMainnetChainId(chainId)) throw new Error('That node is Koinos mainnet, not a local test chain.');
    const v = await readPositions({
      url, owner, venues,
      onProgress: (s) => say(s.step === 'history' ? 'Reading this wallet\'s history…' : `Checking ${s.total} pools…`),
    });
    render(v, choice, isMainnetChainId(chainId));
    say(`Done: ${new Date().toLocaleString()}. Nothing was signed or sent.`, 'ok');
  } catch (error) {
    say(plainError(error, 'Could not read the positions: '), 'bad');
  }
}

const short = (a) => `${a.slice(0, 5)}…${a.slice(-4)}`;
const PILL = { good: ['pill-ok', 'Beat holding'], bad: ['pill-warning', 'Behind holding'], none: ['', 'Not compared'] };

function render(v, choice, onMainnet) {
  const ahead = v.positions.filter((p) => p.words.verdict === 'good').length;
  const behind = v.positions.filter((p) => p.words.verdict === 'bad').length;
  const n = v.positions.length;
  const items = [
    { value: n, label: `pool share${n === 1 ? '' : 's'}`, tone: 'info' },
    { value: ahead, label: 'doing better than just holding', tone: ahead ? 'good' : 'info' },
    { value: behind, label: 'doing worse than just holding', tone: behind ? 'warn' : 'info' },
  ];
  let says = 'This wallet has no pool shares. Adding tokens to a pool gets you a share of its swap fees.';
  let mood = 'info';
  if (n) {
    const many = n > 1;
    const compared = ahead + behind;
    says = !compared
      ? `${many ? 'These are your pool shares' : 'This is your pool share'}. ${many ? 'They' : 'It'} could not be compared with just holding the tokens (the history is too old or missing).`
      : `This compares ${many ? 'each pool share' : 'your pool share'} with just holding its two tokens. ${!behind
        ? `${many ? `${ahead === n ? 'All of them are' : `${ahead} of ${n} ${ahead === 1 ? 'is' : 'are'}`}` : 'It is'} ahead: your share of swap fees is paying off.`
        : `${many ? `${behind === n ? 'All of them are' : `${behind} of ${n} ${behind === 1 ? 'is' : 'are'}`}` : 'It is'} worth less than holding right now, which happens when the two prices move apart. You can keep ${behind === 1 ? 'it' : 'them'} for the share of swap fees, or take ${behind === 1 ? 'it' : 'them'} out.`}`;
    mood = !behind && ahead ? 'good' : 'info';
  }
  report(ui.summary, {
    items, says, mood,
    next: [
      { label: n ? 'Add or take out liquidity on A Few Pools' : 'Add liquidity on A Few Pools', href: afpUrl('pools.html'), primary: true },
      { label: 'Swap on A Few Pools', href: afpSwap('KOIN', 'VHP') },
    ],
  });
  ui.summary.className = `answer report ${behind ? 'unsure' : 'good'}`;
  ui.summary.append(el('p', { class: 'hint', text: v.history.available ? `Read ${v.history.scanned} history entries${v.history.complete ? ' (all of them)' : ''}.` : 'This node keeps no history.' }));

  ui.positions.replaceChildren();
  for (const p of v.positions) {
    const [cls, label] = PILL[p.words.verdict];
    const where = onMainnet
      ? el('a', { href: EXPLORER(p.contract), target: '_blank', rel: 'noopener noreferrer', text: short(p.contract) })
      : el('span', { text: short(p.contract) });
    ui.positions.append(el('div', { class: 'card' },
      el('h3', { text: p.words.title }),
      el('p', { class: 'hint' }, 'Pool contract ', where),
      el('ul', {}, ...p.words.lines.map((t) => el('li', { text: t }))),
      el('p', {}, el('span', { class: `pill ${cls}`, text: label })),
      actions([p.venue === 'afp'
        ? { label: 'Add more or take out on A Few Pools', href: afpUrl('pools.html'), primary: true }
        : { label: 'Move it to A Few Pools', href: afpUrl('pools.html'), primary: true },
      { label: `Swap ${p.symbols[0]?.symbol ?? ''} on A Few Pools`.replace('  ', ' '), href: afpSwap(p.symbols[0]?.symbol, p.symbols[1]?.symbol) }])));
  }

  ui.notes.replaceChildren(...v.notes.map((t) => el('li', { text: t })));
  ui.notes.append(el('li', { text: `Node: ${choice === 'custom' ? 'your node' : NODES[choice].label}.` }));

  const link = new URL(location.href);
  link.search = '';
  link.searchParams.set('address', v.owner);
  if (choice === 'local') link.searchParams.set('network', 'local');
  ui.share.href = link.href;
  showRelated(document.getElementById('related'), v.owner, 'liquidity-positions', choice);
  ui.results.hidden = false;
}

// The address in a link (?address=1...) is filled in and read right away (public data only).
const params = new URLSearchParams(location.search);
const fromLink = params.get('address') ?? '';
if (/^1[1-9A-HJ-NP-Za-km-z]{25,34}$/.test(fromLink)) ui.owner.value = fromLink;
if (params.get('network') === 'local') {
  ui.network.value = 'local';
  ui.network.closest('details')?.setAttribute('open', ''); // never hide a non-mainnet choice under Advanced
}
showRows();
if (ui.owner.value === fromLink && fromLink && ui.network.value === 'mainnet') show();
