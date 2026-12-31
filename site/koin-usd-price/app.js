// KOIN price in US dollars page. READ ONLY: no wallet, no key; nothing is signed or sent. Everything read
// from the chain is shown with textContent, never as HTML.

import { MAINNET, MAINNET_CHAIN_ID, describeSources, formatCount, formatDollars, formatStable, formatUsd, readChainId, readKoinUsd, testPools } from '../lib/tools/koin-usd-price/src/price.js';
import { checkAddress } from '../lib/tools/liquidity-positions/src/positions.js';
import { toKoin, toUsd } from '../lib/tools/koin-usd-price/src/convert.js';
import { BRIDGE_STORY, DOLLARS_OK, NO_DOLLARS_WHY, STABLE_WORDS } from '../lib/tools/koin-usd-price/src/dollars.js';
import { plainError } from '../assets/errors.js';
import { backupFetch } from '../lib/tools/kit/src/node-backup.js';
import { isMainnetChainId } from '../lib/tools/kit/src/chain-id.js';

const nodeOptions = { fetchFn: backupFetch() }; // a second public node when the first is down or busy
const NODES = {
  mainnet: { url: 'https://api.koinos.io', label: 'Koinos mainnet' },
  local: { url: 'http://127.0.0.1:8280', label: 'Local test chain' },
};

const $ = (id) => document.getElementById(id);
const ui = {
  network: $('network'), customRow: $('custom-row'), customUrl: $('custom-url'), poolsRow: $('pools-row'),
  koin: $('koin-token'), afp: $('afp-contract'), stables: $('stables'), pairs: $('koindx-pairs'),
  show: $('show'), status: $('status'), results: $('results'), summary: $('summary'), sources: $('sources'), notes: $('notes'),
  koinAmount: $('koin-amount'), usdAmount: $('usd-amount'),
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

async function addressList(text, what) {
  const list = [];
  for (const a of text.split(/[\s,;]+/).filter(Boolean).slice(0, 10)) {
    list.push(await checkAddress(a).catch(() => { throw new Error(`"${a.slice(0, 40)}" is not a ${what} address.`); }));
  }
  return list;
}

async function testSetup() {
  const koin = await checkAddress(ui.koin.value).catch(() => { throw new Error('Paste the address of your test KOIN token (under Advanced).'); });
  const afp = ui.afp.value.trim() ? await checkAddress(ui.afp.value).catch(() => { throw new Error('The pool contract is not an address.'); }) : null;
  const stables = await addressList(ui.stables.value, 'stablecoin token');
  const pairs = await addressList(ui.pairs.value, 'pair contract');
  const pools = testPools({ afp, stables, pairs });
  if (!pools.length) throw new Error('Paste a pool contract with its stablecoins, or a pair contract (under Advanced).');
  return { koin, pools };
}

function showRows() {
  ui.customRow.hidden = ui.network.value !== 'custom';
  ui.poolsRow.hidden = ui.network.value === 'mainnet';
}
ui.network.addEventListener('change', showRows);
ui.show.addEventListener('click', () => show());

let busy = false;
async function show() {
  if (busy) return;
  const choice = ui.network.value;
  let url;
  let setup = { koin: MAINNET.koin, pools: MAINNET.pools };
  try {
    url = nodeUrl(choice);
    if (choice !== 'mainnet') setup = await testSetup();
  } catch (error) {
    say(error.message, 'bad');
    return;
  }
  busy = true;
  ui.show.disabled = true;
  try {
    say('Reading the pools…');
    const chainId = await readChainId(url, nodeOptions);
    if (choice === 'mainnet' && !isMainnetChainId(chainId)) throw new Error('That node is not on Koinos mainnet.');
    if (choice === 'local' && isMainnetChainId(chainId)) throw new Error('That node is Koinos mainnet, not a local test chain.');
    // A test chain's coins are play money, so there one counts as $1 whatever happens to the real ones.
    const r = await readKoinUsd({ url, ...setup, ...nodeOptions, dollarsOk: DOLLARS_OK || !isMainnetChainId(chainId) });
    render(r, choice, !DOLLARS_OK && isMainnetChainId(chainId));
    say(`Read ${new Date().toLocaleString()}. Nothing was signed or sent.`, 'ok');
  } catch (error) {
    ui.results.hidden = true;
    ui.summary.className = 'price-now';
    ui.summary.replaceChildren(el('p', { class: 'price-label', text: 'The price' }), el('p', { class: 'price-big', text: '?' }));
    say(plainError(error, 'Could not read the price: '), 'bad');
  } finally {
    busy = false;
    ui.show.disabled = false;
  }
}

// The two boxes: whichever was typed in last sets the other one.
let price = null;
let lastTyped = 'koin';
function convert(from) {
  lastTyped = from;
  if (from === 'koin') ui.usdAmount.value = toUsd(ui.koinAmount.value, price);
  else ui.koinAmount.value = toKoin(ui.usdAmount.value, price);
}
ui.koinAmount.addEventListener('input', () => convert('koin'));
ui.usdAmount.addEventListener('input', () => convert('usd'));

// off: the pools answer in vUSDT and vUSDC, which can't be counted as dollars now (dollars.js).
function render(r, choice, off) {
  const used = r.sources.filter((s) => s.used).length;
  const noDollars = off && r.price !== null;
  ui.summary.className = `price-now ${r.price === null ? 'danger' : r.thin || noDollars ? 'unsure' : 'good'}`;
  price = r.price;
  ui.koinAmount.closest('.convert').hidden = $('convert-note').hidden = price === null;
  document.querySelector('label[for="usd-amount"]').textContent = noDollars ? STABLE_WORDS : 'US dollars';
  convert(lastTyped);
  ui.summary.replaceChildren(...(noDollars ? [
    el('p', { class: 'price-big', text: 'No dollar price right now' }),
    el('p', {}, 'In the pools, 1 KOIN trades for about ', el('strong', { text: `${formatStable(r.price)} ${STABLE_WORDS}` }), '.'),
    el('p', {}, `${NO_DOLLARS_WHY} `, el('a', { href: BRIDGE_STORY, text: 'See what happened' }), '.'),
    r.thin ? el('p', { class: 'hint', text: 'Thin: little money is in these pools, so one small swap can move the price.' }) : null,
  ] : [
    r.price === null ? null : el('p', { class: 'price-label', text: '1 KOIN is worth' }),
    el('p', { class: 'price-big', text: r.price === null ? 'No price right now' : formatUsd(r.price) }),
    el('p', { text: r.price === null
      ? 'No pool had enough money in it to give a fair price.'
      : `From ${used} pool${used === 1 ? '' : 's'}, with ${formatDollars(r.weight)} counted.` }),
    r.price !== null && r.thin ? el('p', { class: 'hint', text: 'Thin: little money is in these pools, so one small swap can move the price.' }) : null,
  ]).filter(Boolean));
  ui.sources.replaceChildren(...describeSources(r).map((s) => el('div', { class: 'card' },
    el('h3', { text: s.label }),
    el('p', { text: s.text }),
    el('p', {}, el('span', { class: `pill ${s.used ? 'pill-ok' : 'pill-warning'}`, text: s.used ? 'Counted' : 'Left out' })))));
  ui.notes.replaceChildren(
    el('li', { text: off ? `Prices are in the pool's own coin, vUSDT or vUSDC. ${used} pool${used === 1 ? '' : 's'} counted, with about ${formatCount(r.weight)} in all.` : 'vUSDT and vUSDC are counted as one dollar each.' }),
    el('li', { text: `Node: ${choice === 'custom' ? 'your node' : NODES[choice].label}.` }),
  );
  ui.results.hidden = false;
}

// Mainnet reads by itself on open; a test chain waits for its pasted contracts and a click.
if (new URLSearchParams(location.search).get('network') === 'local') {
  ui.network.value = 'local';
  ui.network.closest('details')?.setAttribute('open', ''); // never hide a non-mainnet choice under Advanced
}
showRows();
if (ui.network.value === 'mainnet') show();
